import pytest
from fastapi.testclient import TestClient
from wind_platform.main import create_app


def test_feasibility_comparison_is_independent(tmp_path):
    url = "/api/v1/feasibility/extremes"
    pressure = dict(pressure=0.40, heights=[10, 90], density=1.225, shear=0.14)
    station = dict(
        years=list(range(2000, 2010)),
        maxima=list(range(10, 20)),
        confirmed=True,
        slope=1.153,
        intercept=2.65,
        target_height=80,
    )
    with TestClient(create_app(tmp_path)) as client:
        before = client.post(url, json=pressure).json()
        assert before["rows"][0]["maximum"] == pytest.approx((800 / 1.225) ** 0.5)
        assert before["rows"][1]["maximum"] == pytest.approx(34.8, abs=0.1)
        assert before["rows"][1]["gust"] is None
        both = client.post(url, json=dict(pressure, station=station, gust=1.4)).json()
        for row in both["rows"]:
            expected = (both["station"]["speed"] * 1.153 + 2.65) * (row["height"] / 80) ** 0.14
            assert row["methods"]["极值Ⅰ型"] == pytest.approx(expected)
            assert row["gust"] == pytest.approx(max(row["methods"].values()) * 1.4)
        for invalid in (dict(station, confirmed=False), dict(station, years=[2000] * 10)):
            assert client.post(url, json=dict(pressure, station=invalid)).status_code == 422
        assert client.post(url, json=pressure).json() == before
