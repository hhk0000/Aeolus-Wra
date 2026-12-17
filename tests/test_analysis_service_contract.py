"""Protect public analysis imports and fields consumed by the wind workspace."""

from fastapi.testclient import TestClient
from wind_platform.main import create_app
from wind_platform.services import analysis


def test_facade_exports_domain_implementations():
    from wind_platform.services import correlation, long_term, wind_analysis

    assert analysis.AnalysisOptions is wind_analysis.AnalysisOptions
    assert analysis.run_analysis is wind_analysis.run_analysis
    assert analysis.CorrelationOptions is correlation.CorrelationOptions
    assert analysis.channel_series is correlation.channel_series
    assert analysis.run_correlation is correlation.run_correlation
    assert analysis.LongTermOptions is long_term.LongTermOptions
    assert analysis.run_long_term is long_term.run_long_term
    assert analysis.reference_monthly_rose is long_term.reference_monthly_rose


def test_openapi_exposes_analysis_enums(tmp_path):
    schemas = create_app(tmp_path).openapi()["components"]["schemas"]
    for model, field, choices in (
        (
            "AnalysisOptions",
            "weibull_method",
            {"mle", "least-squares", "moments", "energy"},
        ),
        ("AnalysisOptions", "qc_period", {"all", "analysis", "custom"}),
        ("AnalysisOptions", "density_method", {"measured", "altitude", "manual"}),
        ("AnalysisOptions", "aggregation", {"hourly", "10min"}),
        ("CorrelationOptions", "aggregation", {"hourly", "native"}),
        ("LongTermOptions", "direction_period", {"baseline", "concurrent"}),
        (
            "ProcessingOptions",
            "operation",
            {"representative-c1", "extrapolation", "gap-fill", "tower-shadow"},
        ),
    ):
        assert set(schemas[model]["properties"][field]["enum"]) == choices


def test_analysis_and_run_get_keep_hourly_turbulence_rows(tmp_path):
    app = create_app(tmp_path)
    with TestClient(app) as client:
        uploaded = client.post(
            "/api/v1/files",
            data={"stage": "qc", "tower_id": "mast"},
            files={
                "file": (
                    "qc.csv",
                    b"Date,WS,SD\n2024-01-01 00:00,5,1\n2024-01-01 00:10,4,1\n",
                )
            },
        )
        assert uploaded.status_code == 200, uploaded.text
        parsed = client.post(
            f"/api/v1/files/{uploaded.json()['id']}/parse",
            json={
                "timezone": "UTC",
                "delimiter": "comma",
                "channels": [
                    {
                        "index": 1,
                        "quantity": "speed",
                        "height": 80,
                        "unit": "m/s",
                        "arm": "N",
                    },
                    {
                        "index": 2,
                        "quantity": "speed",
                        "statistic": "sd",
                        "height": 80,
                        "unit": "m/s",
                        "arm": "N",
                    },
                ],
            },
        )
        assert parsed.status_code == 200, parsed.text
        response = client.post("/api/v1/analysis", json={"qc_id": parsed.json()["id"]})
        assert response.status_code == 200, response.text
        run = response.json()
        rows = run["outputs"]["turbulence-hourly"]["rows"]
        assert len(rows) == 1
        assert rows[0]["count"] == 2
        params = {
            "qc_id": parsed.json()["id"],
            "qc_period": "custom",
            "qc_start": "2024-01-01T00:00",
            "qc_end": "2024-01-01T00:10",
            "start": "2024-01-01T00:10",
            "end": "2024-01-01T00:20",
        }
        custom = client.post("/api/v1/analysis", json=params)
        assert custom.status_code == 200, custom.text
        subset = custom.json()["outputs"]["turbulence-hourly"]["rows"]
        assert subset[0]["count"] == 1 and subset[0]["maximum_ti"] == 0.2
        params["qc_end"] = params["qc_start"]
        assert client.post("/api/v1/analysis", json=params).status_code == 422

        restored = client.get(f"/api/v1/runs/{run['id']}")
        assert restored.status_code == 200, restored.text
        assert restored.json()["outputs"]["turbulence-hourly"]["rows"] == rows
