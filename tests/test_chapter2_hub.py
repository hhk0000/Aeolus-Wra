"""End-to-end fixture for the five single-mast hub tables. Synthetic wind data only."""

from copy import deepcopy
from io import BytesIO
from pathlib import Path

import numpy as np
import pytest
from docx import Document
from wind_platform.core.calculations import CalculationError
from wind_platform.services.chapter2_frequency import template_frequencies
from wind_platform.services.chapter2_hub import bind_hub
from wind_platform.services.chapter2_hub_word import fill_hub_fragment, fill_hub_tables
from wind_platform.services.chapter2_selection import select_blocks
from wind_platform.services.wind_analysis import AnalysisOptions, run_analysis

TEMPLATE = Path(__file__).parent / "fixtures" / "chapter2_hub.docx"
PLAN = select_blocks(
    collected=("a", "b", "c"),
    representatives=("b",),
    reference="reanalysis",
    correction="ready",
)


class SyntheticStore:
    def get_dataset_arrays(self, id_, channel_ids):
        t = np.arange(365 * 144)
        meta = {
            "id": id_,
            "stage": "result",
            "tower_id": "b",
            "start": "2025-01-01T00:00:00+00:00",
            "end_exclusive": "2026-01-01T00:00:00+00:00",
            "options": {"timezone": "UTC", "interval_minutes": 10},
            "channels": [
                {
                    "name": name,
                    "height": h,
                    "quantity": q,
                    "id": name,
                    "statistic": "mean",
                }
                for name, h, q in [("WS", 120, "speed"), ("WD", 90, "direction")]
            ],
        }
        return (
            meta,
            1735689600 + t * 600,
            {
                "WS": 6
                + 2 * np.sin(t * 2 * np.pi / 144)
                + 1.5 * np.cos(t * 2 * np.pi / len(t)),
                "WD": (t * 13) % 360,
            },
        )

    def put(self, collection, data):
        return data


def simulate():
    return run_analysis(
        SyntheticStore(),
        AnalysisOptions(
            result_id="r",
            direction_channel="WD",
            result_channels=["WS"],
            density_method="manual",
            manual_density=1.225,
            start="2025-01-01",
            end="2026-01-01",
        ),
    )


@pytest.fixture(scope="module")
def snapshot():
    return simulate()


def bind(run):
    return bind_hub(PLAN, run, store=SyntheticStore(), channel="WS", height=120)


def sample(run):
    document = Document(TEMPLATE)
    fill_hub_fragment(document, bind(run), first_number=1)
    return document


def test_sample(snapshot):
    data = bind(snapshot)
    assert not data.missing
    assert len(data.monthly) == 13 and len(data.hourly) == 24
    assert data.monthly[-1][0] == pytest.approx(6)
    assert (
        data.monthly[-1][1]
        == snapshot["outputs"]["monthly"]["summary"]["channels"][0]["power_density"]
    )
    document = sample(snapshot)
    buffer = BytesIO()
    document.save(buffer)
    month, hour, freq, direction, energy = Document(buffer).tables
    assert month.cell(13, 1).text == "6.00"
    assert hour.cell(1, 1).text == f"{data.hourly[0][0]:.2f}"
    assert "120m" in document.paragraphs[3].text
    assert document.paragraphs[4].text.startswith("表2-5 ")
    for row, pair in zip(freq.rows[1:], data.frequency, strict=True):
        assert [c.text for c in row.cells[1:]] == [f"{v:.2f}%" for v in pair]
    for i, table in enumerate((direction, energy)):
        assert table.cell(0, 1).text == "90m"
        for row, pair in zip(table.rows[2:], data.rose, strict=True):
            assert row.cells[1].text == f"{pair[i]:.2f}%"
    assert month.cell(1, 1).paragraphs[0].runs[0].font.name == "Times New Roman"


@pytest.mark.parametrize(
    "field,value", [("tower_id", "a"), ("stage", "qc"), ("id", "wrong")]
)
def test_wrong_source(snapshot, field, value):
    run = deepcopy(snapshot)
    run["sources"]["result"][field] = value
    with pytest.raises(CalculationError):
        bind(run)


def test_old_hourly(snapshot):
    run = deepcopy(snapshot)
    run["config"]["aggregation"] = "hourly"
    with pytest.raises(CalculationError):
        bind(run)


def test_missing_month_and_rose(snapshot):
    run = deepcopy(snapshot)
    run["outputs"]["monthly"]["rows"].pop(0)
    run["outputs"]["annual-rose"]["status"] = "unavailable"
    document = sample(run)
    assert document.tables[0].cell(1, 1).text == ""
    assert document.tables[0].cell(2, 1).text
    assert document.tables[3].cell(0, 1).text == ""
    assert document.tables[4].cell(2, 1).text == ""
    assert "T56/1" in bind(run).missing


def test_layout_guard(snapshot):
    doc = Document(TEMPLATE)
    doc.tables[1].cell(1, 0).text = "1"
    with pytest.raises(CalculationError):
        fill_hub_tables(doc.tables, bind(snapshot))


def test_integer_edges():
    data, extra = template_frequencies([0, 2.5, 2.999, 3, 3.99, 4, 24.99, 25, np.nan])
    assert extra.count == 0
    assert len(data) == 24
    assert [data[i][0] for i in (0, 1, 2, -2, -1)] == [37.5, 25, 12.5, 12.5, 12.5]
    assert sum(row[1] for row in data) == pytest.approx(100)
    assert template_frequencies([0, 0])[0][0] == (100, None)
    with pytest.raises(CalculationError):
        template_frequencies([-1, 2])


def test_wrong_window(snapshot):
    run = deepcopy(snapshot)
    run["config"]["start"] = "2025-02-01"
    with pytest.raises(CalculationError):
        bind(run)


def test_no_rounding_into_25():
    data, extra = template_frequencies([24.9999, 25, 25.0001, 26, 30])
    assert data[-2][0] == 20 and data[-1][0] == 20
    assert extra.count == 3 and extra.frequency == 60
    assert extra.energy_frequency == pytest.approx(
        100
        * (25.0001**3 + 26**3 + 30**3)
        / (24.9999**3 + 25**3 + 25.0001**3 + 26**3 + 30**3)
    )
    assert sum(row[1] for row in data) + extra.energy_frequency == pytest.approx(100)
