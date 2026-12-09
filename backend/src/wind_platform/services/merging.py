"""Lossless stitching of standardized time series from a single mast."""

from datetime import UTC, datetime
from typing import Literal

import numpy as np
from pydantic import BaseModel, Field

from wind_platform.core.calculations import CalculationError
from wind_platform.core.standards import ENGINE_VERSION
from wind_platform.services.store import LocalStore

CHANNEL_FIELDS = ("quantity", "statistic", "height", "unit", "arm")


class MergeDatasetsOptions(BaseModel):
    dataset_ids: list[str] = Field(min_length=2, max_length=120)
    overlap_policy: Literal["error", "identical-only"] = "identical-only"


def _schema(channels):
    return [tuple(channel[field] for field in CHANNEL_FIELDS) for channel in channels]


def _stamp(epoch):
    return datetime.fromtimestamp(int(epoch), UTC).isoformat()


def merge_datasets(store: LocalStore, config: MergeDatasetsOptions) -> dict:
    ids = config.dataset_ids
    first = store.get_dataset_meta(ids[0])
    channels = first["channels"]
    schema = _schema(channels)
    stage, tower = first["stage"], first.get("tower_id")
    if not tower:
        raise CalculationError("拼接数据必须明确归属同一测风塔。")
    options = first["options"]
    interval = options["interval_minutes"]
    step = interval * 60
    axes = []
    blocks = [[] for _ in channels]
    for id_ in ids:
        meta, epochs, columns = store.get_dataset_arrays(id_)
        if meta.get("tower_id") != tower:
            raise CalculationError("只能拼接同一测风塔的数据。")
        if meta["stage"] != stage:
            raise CalculationError("拼接资料的数据阶段必须一致。")
        if meta["options"]["interval_minutes"] != interval:
            raise CalculationError("拼接数据的采样步长必须一致。")
        if meta["options"]["timezone"] != options["timezone"]:
            raise CalculationError("拼接数据的时区必须一致。")
        if _schema(meta["channels"]) != schema:
            raise CalculationError("拼接数据的通道及顺序必须完全一致。")
        if not len(epochs):
            raise CalculationError("不能拼接空数据集。")
        axes.append(epochs)
        for block, channel in zip(blocks, meta["channels"], strict=True):
            values = columns[channel["id"]]
            if len(values) != len(epochs) or np.isinf(values).any():
                raise CalculationError("拼接数据的通道记录数或数值无效。")
            block.append(values)

    combined = np.concatenate(axes)
    order = np.argsort(combined, kind="stable")
    axis = combined[order]
    if ((axis - axis[0]) % step).any():
        raise CalculationError("拼接数据的时间戳未对齐同一采样步长网格。")
    repeated = np.flatnonzero(axis[1:] == axis[:-1])
    if len(repeated) and config.overlap_policy == "error":
        raise CalculationError(f"拼接数据在 {_stamp(axis[repeated[0]])} 有重叠时刻。")
    keep = np.ones(len(axis), dtype=bool)
    keep[repeated + 1] = False
    conflict = len(axis)
    merged_columns = {}
    for channel, block in zip(channels, blocks, strict=True):
        values = np.concatenate(block)[order]
        left, right = values[repeated], values[repeated + 1]
        different = repeated[(left != right) & ~(np.isnan(left) & np.isnan(right))]
        if len(different):
            conflict = min(conflict, int(different[0]))
        merged_columns[channel["id"]] = values[keep]
    if conflict < len(axis):
        raise CalculationError(f"拼接数据在 {_stamp(axis[conflict])} 的重叠记录数值冲突。")

    axis = axis[keep]
    return store.put_dataset_arrays(
        {
            "stage": stage,
            "tower_id": tower,
            "filename": f"merged_{first['filename']}"[:240],
            "options": options,
            "row_count": len(axis),
            "start": _stamp(axis[0]),
            "end_exclusive": _stamp(axis[-1] + step),
            "channels": channels,
            "derived_from": ids,
            "transformation": {
                "operation": "merge",
                "config": config.model_dump(),
                "duplicates_removed": len(repeated),
            },
            "engine_version": ENGINE_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
        },
        axis,
        merged_columns,
    )
