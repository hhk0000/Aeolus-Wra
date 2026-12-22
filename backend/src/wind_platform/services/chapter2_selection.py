"""Select original chapter blocks. No statistics, prose or Word formatting."""

from dataclasses import dataclass


@dataclass(frozen=True)
class ChapterSelection:
    scenario: str
    blocks: tuple[str, ...]
    comparison: tuple[str, ...]
    analysis: tuple[str, ...]


def select_blocks(*, collected=(), representatives=(), virtual=(), reference, correction):
    collected, representatives, virtual = map(tuple, (collected, representatives, virtual))
    for ids in (collected, representatives, virtual):
        if len(set(ids)) != len(ids) or any(not item for item in ids):
            raise ValueError("资料标识为空或重复")
    if reference not in ("station", "reanalysis"):
        raise ValueError("请选定长期参考依据")
    if correction not in ("ready", "pending", "inapplicable"):
        raise ValueError("无效订正状态")
    if not set(representatives) <= set(collected) or set(virtual) & set(collected):
        raise ValueError("测风塔角色冲突")
    if collected and not representatives:
        raise ValueError("请确认代表测风塔")
    if not collected and not virtual:
        raise ValueError("缺少主体资料")
    if collected and correction == "inapplicable":
        raise ValueError("实测场景须保留订正结构")
    station = reference == "station"
    mode = min(2, len(representatives)) if collected else 3
    blocks = ["2", "2.1", "2.2", "2.2.3" if collected else "2.2.4", "2.3" if station else "2.4"]
    if collected:
        blocks += ["2.6" if len(collected) > 1 else "2.5", "2.5.3" if mode == 1 else "2.6.3"]
    else:
        blocks.append("2.7")
    if correction != "inapplicable":
        blocks += ["2.8", "2.8.1" if station else "2.8.2"]
    blocks += [f"2.{8 + mode}", "2.12", "2.13", "2.14"]
    return ChapterSelection(
        ("A" if station else "B") + str(mode),
        tuple(blocks),
        collected or virtual,
        representatives or virtual,
    )
