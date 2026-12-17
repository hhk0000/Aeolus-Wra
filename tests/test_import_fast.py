from datetime import datetime, timedelta

import numpy as np
import pytest
from fastapi.testclient import TestClient
from wind_platform.api import wind
from wind_platform.core.ingestion import (
    CalculationError,
    ParseOptions,
    parse_arrays,
    parse_dataset,
)
from wind_platform.main import create_app


def sample(n=1250):
    start = datetime(2024, 2, 28)
    rows = ["Date/Time,Speed 80m,Temperature,Pressure,"]
    for i in range(n):
        t = start + timedelta(minutes=10 * i)
        rows.append(f"{t:%Y/%m/%d %H:%M},{'-0' if i % 3 else 'NaN'},288.15,99.2,")
    return "\n".join(rows).encode()


def options(**kw):
    return ParseOptions(
        delimiter="comma",
        timezone="Etc/GMT-8",
        channels=[
            {"index": 1, "quantity": "speed", "height": 80, "unit": "m/s"},
            {"index": 2, "quantity": "temperature", "height": 10, "unit": "K"},
            {"index": 3, "quantity": "pressure", "height": 8, "unit": "kPa"},
        ],
        **kw,
    )


@pytest.mark.parametrize("position", ["start", "end"])
def test_array_import_matches_reference_across_blocks(position):
    content = sample(8200)
    cfg = options(timestamp_position=position)
    data = parse_dataset(content, cfg)
    meta, epoch, cols = parse_arrays(content, cfg)
    assert meta["end_exclusive"] == data["end_exclusive"]
    assert list(epoch) == [
        datetime.fromisoformat(s).timestamp() for s in data["timestamps"]
    ]
    for ch in data["channels"]:
        assert (
            cols[ch["id"]].tobytes() == np.asarray(ch["values"], dtype=float).tobytes()
        )


@pytest.mark.parametrize(
    "old,new",
    [
        (b"00:10", b"00:00"),
        (b"00:10", b"00:11"),
        (b"02/28", b"02/31"),
        (b"288.15", b"BAD"),
        (b"99.2", b"inf"),
        (b"99.2,", b"99.2,x"),
    ],
)
def test_bad_records_preserve_exact_error(old, new):
    content = sample().replace(old, new, 1)
    with pytest.raises(CalculationError) as ref:
        parse_dataset(content, options())
    with pytest.raises(CalculationError) as fast:
        parse_arrays(content, options())
    assert str(fast.value) == str(ref.value)


def test_cache_preserves_lineage_and_invalidates_on_settings_and_content(
    tmp_path, monkeypatch
):
    called = []

    def count(*args):
        called.append(1)
        return parse_arrays(*args)

    monkeypatch.setattr(wind, "parse_arrays", count)
    with TestClient(create_app(tmp_path)) as client:

        def upload(tower, content):
            return client.post(
                "/api/v1/files",
                data={"stage": "qc", "tower_id": tower},
                files={"file": ("test.csv", content)},
            ).json()["id"]

        def parse(file, **kw):
            r = client.post(
                f"/api/v1/files/{file}/parse", json=options(**kw).model_dump()
            )
            assert r.status_code == 200, r.text
            return r.json()

        a = upload("A", sample())
        b = upload("B", sample())
        first = parse(a)
        assert parse(a)["id"] == first["id"]
        other = parse(b)
        assert (
            other["file_id"] == b
            and other["tower_id"] == "B"
            and other["id"] != first["id"]
        )
        assert len(called) == 1
        assert parse(b, timestamp_position="end")["start"] != other["start"]
        assert parse(upload("B", sample(1300)))["row_count"] == 1300
        assert len(called) == 3
