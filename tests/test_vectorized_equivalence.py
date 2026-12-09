"""Check optimized calculations against the scalar binning rules."""

import numpy as np
import pytest
from wind_platform.core import calculations as calc
from wind_platform.core.ingestion import normalize_record, split_headers, split_line


@pytest.mark.parametrize("sectors", [16, 12, 36])
def test_sector_boundaries(sectors):
    angles = [0, 360, 348.75, 11.249, 11.25, 22.5, 180, 359.9999]
    np.testing.assert_equal(
        calc.sector_indices(angles, sectors),
        [calc.sector_index(a, sectors) for a in angles],
    )
    for invalid in (-0.01, 360.01, np.nan):
        with pytest.raises(calc.CalculationError):
            calc.sector_indices([0, invalid], sectors)
    with pytest.raises(calc.CalculationError):
        calc.sector_indices([], 0)


def test_long_series_matches_scalar_bins():
    rng = np.random.default_rng(2718)
    source = rng.integers(0, 70, 50_000) / 2
    angles = rng.uniform(0, 360, len(source))
    angles[::101] = 360
    source[::97] = np.nan
    angles[::89] = np.nan
    speed = [v if np.isfinite(v) else None for v in source]
    direction = [a if np.isfinite(a) else None for a in angles]
    assert calc.numbers(source) is source
    expected_speed = source[np.isfinite(source)]
    energy = sum(expected_speed**3)
    rows = calc.frequencies(speed)
    for row in rows:
        binned = np.asarray(
            [v for v in expected_speed if calc.speed_bin(v) == row["bin"]]
        )
        assert row["count"] == len(binned)
        assert row["frequency"] == pytest.approx(
            len(binned) / len(expected_speed) * 100, rel=0, abs=1e-12
        )
        assert row["energy_frequency"] == pytest.approx(
            sum(binned**3) / energy * 100, rel=0, abs=1e-12
        )
    valid = np.isfinite(source) & np.isfinite(angles)
    v, d = source[valid], angles[valid]
    bins = np.array([calc.sector_index(a) for a in d])
    rose = calc.rose(speed, direction)
    assert rose["paired_count"] == len(v)
    assert rose["unpaired_count"] == len(source) - len(v)
    assert rose["calm_frequency"] == pytest.approx(
        (v < 0.5).mean() * 100, rel=0, abs=1e-12
    )
    for row in rose["rows"]:
        mask = (v >= 0.5) & (bins == row["sector"])
        assert row["count"] == mask.sum()
        assert row["energy_frequency"] == pytest.approx(
            np.sum(v[mask] ** 3) / np.sum(v**3) * 100, rel=0, abs=1e-12
        )

    sd = rng.uniform(0.1, 3, len(source))
    ti = calc.turbulence(speed, sd)
    for row in ti["rows"]:
        mask = (source > 0) & (np.floor(source + 0.5) == row["bin"])
        expected = sd[mask] / source[mask]
        assert row["count"] == len(expected)
        if len(expected) > 1:
            assert row["std"] == pytest.approx(expected.std(ddof=1), rel=0, abs=1e-12)

    ref = source + rng.normal(0, 0.1, len(source))
    offsets = calc.conditional_sector_offsets(speed, ref, direction, 12, 11)
    for row in offsets:
        values, references = v[bins == row["sector"]], ref[valid][bins == row["sector"]]
        groups = np.floor(values / 0.1 + 0.5)
        expected = sorted(
            (references[groups == group].mean(), values[groups == group].mean())
            for group in set(groups)
        )
        np.testing.assert_allclose(row["curve"], expected, rtol=0, atol=1e-12)
        x, y = np.array(expected).T
        assert row["delta"] == pytest.approx(
            np.interp(12, x, y) - np.interp(11, x, y), rel=0, abs=1e-12
        )


def test_csv_fast_path_preserves_quoting_and_empty_tail_rules():
    assert split_line('"WS, 80m",5.2', "comma") == ["WS, 80m", "5.2"]
    assert split_line('WS,"5.2"', "comma") == split_line("WS,5.2", "comma")
    assert split_line("", "comma") == []
    headers, tail = split_headers("Date,WS,,", "comma")
    assert normalize_record(split_line("today,5,,", "comma"), len(headers), tail) == [
        "today",
        "5",
    ]
    assert normalize_record(
        split_line("today,5,,extra", "comma"), len(headers), tail
    ) == ["today", "5", "", "extra"]
