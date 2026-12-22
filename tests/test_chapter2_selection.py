import pytest
from wind_platform.services.chapter2_selection import select_blocks


@pytest.mark.parametrize("reference,prefix", [("station", "A"), ("reanalysis", "B")])
@pytest.mark.parametrize(
    "n,m,mode,parts",
    [
        (1, 1, 1, ["2.5", "2.5.3"]),
        (3, 1, 1, ["2.6", "2.5.3"]),
        (3, 2, 2, ["2.6", "2.6.3"]),
        (0, 0, 3, ["2.7"]),
    ],
)
def test_route(reference, prefix, n, m, mode, parts):
    towers = ("x", "y", "z")[:n]
    points = ("v1", "v2")
    plan = select_blocks(
        collected=towers,
        representatives=towers[:m],
        virtual=points,
        reference=reference,
        correction="ready",
    )
    assert plan.scenario == prefix + str(mode)
    assert plan.comparison == (towers or points)
    assert plan.analysis == (towers[:m] or points)
    assert plan.blocks == (
        "2",
        "2.1",
        "2.2",
        "2.2.3" if n else "2.2.4",
        "2.3" if prefix == "A" else "2.4",
        *parts,
        "2.8",
        "2.8.1" if prefix == "A" else "2.8.2",
        f"2.{8 + mode}",
        "2.12",
        "2.13",
        "2.14",
    )


@pytest.mark.parametrize(
    "kwargs",
    [
        {},
        {"collected": ["x"], "virtual": ["v"]},
        {"collected": ["x"], "representatives": ["y"]},
        {"virtual": ["v", "v"]},
    ],
)
def test_invalid(kwargs):
    with pytest.raises(ValueError):
        select_blocks(reference="station", correction="pending", **kwargs)


def test_virtual_correction():
    for state in ("pending", "inapplicable"):
        plan = select_blocks(virtual=["v"], reference="reanalysis", correction=state)
        assert ("2.8.2" in plan.blocks) == (state == "pending")
