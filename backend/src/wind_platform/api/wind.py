"""Thin local API adapter. The calculation modules have no FastAPI dependency."""

import csv
from datetime import UTC, datetime
from io import StringIO
from typing import Annotated
from urllib.parse import quote
from zipfile import BadZipFile

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from wind_platform.core.calculations import CalculationError, extreme_gumbel
from wind_platform.core.ingestion import (
    RULES,
    ParseOptions,
    dataset_summary,
    parse_arrays,
    preview,
)
from wind_platform.core.standards import ENGINE_VERSION, registry
from wind_platform.services.analysis import (
    AnalysisOptions,
    CorrelationOptions,
    LongTermOptions,
    reference_monthly_rose,
    run_analysis,
    run_correlation,
    run_long_term,
)
from wind_platform.services.comparison import ComparisonOptions, compare_towers
from wind_platform.services.rose_periods import rose_periods
from wind_platform.services.feasibility_extreme import FeasibilityExtreme, compare_extremes
from wind_platform.services.concurrent import (
    ConcurrentOptions,
    ConcurrentWindow,
    compare_concurrent,
)
from wind_platform.services.measured_direction import run_measured_direction
from wind_platform.services.merging import MergeDatasetsOptions, merge_datasets
from wind_platform.services.processing import ProcessingOptions, process
from wind_platform.services.review import ReviewOptions, review

router = APIRouter(tags=["wind-resource"])
MAX_FILE_BYTES = 32 * 1024 * 1024


def store(request):
    return request.app.state.wind_store


@router.get("/standards")
def standards_registry():
    return registry()


@router.get("/channel-rules")
def channel_rules():
    return RULES


@router.post("/files")
async def upload(
    request: Request,
    file: Annotated[UploadFile, File()],
    stage: Annotated[str, Form()],
    tower_id: Annotated[str, Form()],
):
    if stage not in {"raw", "qc", "result", "reference"}:
        raise HTTPException(422, "数据阶段无效。")
    content = await file.read(MAX_FILE_BYTES + 1)
    await file.close()
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, "首版单文件限制32MB，请按连续时段拆分。")
    result = await run_in_threadpool(preview, content)
    local = store(request)
    sha = await run_in_threadpool(local.original, content)
    saved = local.put(
        "files",
        {
            "sha256": sha,
            "filename": (file.filename or "data.txt")[:240],
            "line_count": result["line_count"],
            "stage": stage,
            "tower_id": tower_id[:120],
            "created_at": datetime.now(UTC).isoformat(),
        },
    )
    return {**saved, **result}


class PreviewOptions(BaseModel):
    header_line: int = Field(ge=1)
    delimiter: str


@router.get("/files/{id_}/download")
def download_file(id_: str, request: Request):
    local = store(request)
    meta = local.get("files", id_)
    name = quote(meta["filename"], safe="")
    return Response(
        local.read_original(meta["sha256"]),
        media_type="application/octet-stream",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{name}"},
    )


@router.post("/files/{id_}/preview")
def file_preview(id_: str, config: PreviewOptions, request: Request):
    local = store(request)
    meta = local.get("files", id_)
    digest = meta["sha256"]
    total_lines = meta.get("line_count")
    if total_lines is None:
        content = local.read_original(digest)
    else:
        content = local.read_original_lines_head(digest, min_lines=config.header_line + 310)
        # Legacy line endings or an unusually large preamble may exceed the streaming cap.
        if content.count(b"\n") < min(config.header_line + 300, total_lines - 1):
            content = local.read_original(digest)
    return {
        **meta,
        **preview(content, config.header_line, config.delimiter, total_lines=total_lines),
    }


@router.post("/files/{id_}/parse")
def parse_file(id_: str, config: ParseOptions, request: Request):
    local = store(request)
    meta = local.get("files", id_)
    # Check the original hash even on cache hits. Rebind metadata to this upload.
    content = local.read_original(meta["sha256"])
    key = (meta["sha256"], ENGINE_VERSION, config.model_dump_json())
    cached = local.cached_import(key)
    data = None
    if cached:
        try:
            prior, epochs, columns = local.get_dataset_arrays(cached)
            if (
                prior["sha256"] == meta["sha256"]
                and prior["options"] == config.model_dump()
                and prior["engine_version"] == ENGINE_VERSION
                and len(epochs) == prior["row_count"]
                and all(len(v) == len(epochs) for v in columns.values())
            ):
                if prior["file_id"] == id_:
                    return prior
                data = prior
        except (OSError, ValueError, KeyError, BadZipFile, CalculationError, EOFError):
            # Missing/invalid cache entries are rebuilt from the verified original.
            pass
    if data is None:
        data, epochs, columns = parse_arrays(content, config)
    saved = local.put_dataset_arrays(
        {
            **data,
            "file_id": id_,
            "sha256": meta["sha256"],
            "filename": meta["filename"],
            "stage": meta["stage"],
            "tower_id": meta["tower_id"],
            "engine_version": ENGINE_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
        },
        epochs,
        columns,
    )
    local.remember_import(key, saved["id"])
    return saved


@router.post("/datasets/merge")
def merge_dataset(config: MergeDatasetsOptions, request: Request):
    return merge_datasets(store(request), config)


@router.get("/datasets/{id_}")
def get_dataset(id_: str, request: Request):
    return store(request).get_dataset_meta(id_)


def csv_response(rows, filename):
    stream = StringIO(newline="")
    if rows:
        keys = list(dict.fromkeys(key for row in rows for key in row if key != "points"))
        writer = csv.DictWriter(stream, fieldnames=keys, extrasaction="ignore")
        writer.writeheader()
        for row in rows:
            # Prevent spreadsheet formula execution in user-controlled text labels.
            safe = {
                key: "'" + value
                if isinstance(value, str) and value[:1] in {"=", "+", "-", "@"}
                else value
                for key, value in row.items()
            }
            writer.writerow(safe)
    return Response(
        "\ufeff" + stream.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/datasets/{id_}/export.csv")
def export_dataset(id_: str, request: Request):
    data = store(request).get("datasets", id_)
    rows = [
        {
            "timestamp_utc_interval_start": stamp,
            **{f"{c['id']} {c['name']} (SI)": c["values"][i] for c in data["channels"]},
        }
        for i, stamp in enumerate(data["timestamps"])
    ]
    return csv_response(rows, f"dataset_{id_}.csv")


@router.post("/analysis")
def analyze(config: AnalysisOptions, request: Request):
    return run_analysis(store(request), config)


@router.post("/correlations")
def correlate(config: CorrelationOptions, request: Request):
    return run_correlation(store(request), config)


@router.post("/tower-comparisons")
def tower_comparison(config: ComparisonOptions, request: Request):
    return compare_towers(store(request), config)


@router.post("/long-term")
def long_term(config: LongTermOptions, request: Request):
    return run_long_term(store(request), config)


@router.post("/processing")
def process_dataset(config: ProcessingOptions, request: Request):
    return dataset_summary(process(store(request), config))


@router.post("/reviews")
def review_dataset(config: ReviewOptions, request: Request):
    return review(store(request), config)


class ExtremeOptions(BaseModel):
    years: list[int] = Field(min_length=10, max_length=200)
    annual_maxima: list[Annotated[float, Field(gt=0, le=150)]] = Field(
        min_length=10, max_length=200
    )
    return_period: float = Field(default=50, gt=1, le=1000)
    interpolate_coefficients: bool = False
    averaging_minutes: int = 10
    homogeneous_annual_maxima_confirmed: bool = False


@router.post("/feasibility/extremes")
def feasibility_extremes(config: FeasibilityExtreme):
    return compare_extremes(config)


@router.post("/extremes")
def extremes(config: ExtremeOptions, request: Request):
    if len(config.years) != len(config.annual_maxima) or any(
        b != a + 1 for a, b in zip(config.years, config.years[1:], strict=False)
    ):
        raise CalculationError("年最大序列必须每年一值、年份连续且升序。")
    if config.averaging_minutes != 10 or not config.homogeneous_annual_maxima_confirmed:
        raise CalculationError("请确认输入为独立、同质、连续年度最大10min平均风速。")
    result = extreme_gumbel(
        config.annual_maxima, config.return_period, config.interpolate_coefficients
    )
    return store(request).put(
        "runs",
        {
            "kind": "extreme",
            "engine_version": ENGINE_VERSION,
            "created_at": datetime.now(UTC).isoformat(),
            "config": config.model_dump(),
            "outputs": {
                "extreme": {
                    "title": "极值I型年最大风速估计",
                    "method": "extreme-gumbel",
                    "status": "ready",
                    "rows": [
                        {"year": y, "maximum_10min": v}
                        for y, v in zip(config.years, config.annual_maxima, strict=True)
                    ],
                    "summary": result,
                }
            },
        },
    )


@router.get("/runs/{id_}")
def get_run(id_: str, request: Request):
    return store(request).get("runs", id_)


@router.post("/concurrent")
def concurrent(config: ConcurrentOptions, request: Request):
    local = store(request)
    comparison = compare_concurrent(local, config)
    return local.put("concurrent", {**comparison, "config": config.model_dump()})


@router.get("/concurrent/{id_}")
def get_concurrent(id_: str, request: Request):
    local = store(request)
    snapshot = local.get("concurrent", id_)
    if "summary" not in snapshot or "monthly_metrics" not in snapshot:
        calculated = compare_concurrent(local, ConcurrentOptions.model_validate(snapshot["config"]))
        snapshot.setdefault("summary", calculated["summary"])
        snapshot.setdefault("monthly_metrics", calculated["monthly_metrics"])
    return snapshot


@router.post("/concurrent/{id_}/window")
def concurrent_window(id_: str, window: ConcurrentWindow, request: Request):
    local = store(request)
    snapshot = local.get("concurrent", id_)
    return compare_concurrent(local, ConcurrentOptions.model_validate(snapshot["config"]), window)


class MeasuredDirectionOptions(BaseModel):
    sectors: int = Field(default=16, ge=1, le=36)


@router.post("/runs/{id_}/measured-direction")
def measured_direction(id_: str, config: MeasuredDirectionOptions, request: Request):
    return run_measured_direction(store(request), id_, config.sectors)


@router.get("/runs/{id_}/rose-periods")
def get_rose_periods(
    id_: str, request: Request, speed: str, direction: str, sectors: int = 16, window: int = 1
):
    return rose_periods(store(request), id_, speed, direction, sectors, window)


@router.get("/runs/{id_}/reference-monthly-rose")
def get_reference_monthly_rose(id_: str, request: Request, window: int):
    return reference_monthly_rose(store(request), id_, window)


@router.get("/runs/{id_}/tables/{output_id}.csv")
def export_table(id_: str, output_id: str, request: Request):
    run = store(request).get("runs", id_)
    output = run.get("outputs", {}).get(output_id)
    if not output or output["status"] != "ready":
        raise CalculationError("没有可导出的该项计算成果。")
    return csv_response(output.get("rows", []), f"{output_id}_{id_}.csv")
