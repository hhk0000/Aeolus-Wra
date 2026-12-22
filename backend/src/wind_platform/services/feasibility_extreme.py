"""Read-only feasibility chapter 2.12 comparison at the requested heights."""

from math import sqrt
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from wind_platform.core.calculations import CalculationError, extreme_gumbel
from wind_platform.services.assessment_extreme import STANDARD_DENSITY, reference_wind_class

Height = Annotated[float, Field(gt=0, le=1000)]
Speed = Annotated[float, Field(gt=0, le=150)]


class StationFit(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False, extra="forbid")
    years: list[Annotated[int, Field(ge=1800, le=9999)]] = Field(min_length=10, max_length=200)
    maxima: list[Speed] = Field(min_length=10, max_length=200)
    confirmed: bool
    interpolate: bool = False
    slope: float = Field(gt=0, le=100)
    intercept: float = Field(ge=-150, le=150)
    target_height: Height


class FeasibilityExtreme(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False, extra="forbid")
    heights: list[Height] = Field(min_length=1, max_length=50)
    shear: float = Field(ge=-1, le=1)
    density: float = Field(gt=0, le=3)
    gust: float | None = Field(default=None, ge=1, le=5)
    pressure: float | None = Field(default=None, gt=0, le=20)
    station: StationFit | None = None


def compare_extremes(config: FeasibilityExtreme):
    fit = config.station
    station = None
    bases = {}
    if fit:
        if (
            not fit.confirmed
            or len(fit.years) != len(fit.maxima)
            or any(b != a + 1 for a, b in zip(fit.years, fit.years[1:], strict=False))
        ):
            raise CalculationError("请确认独立、同质、连续升序的逐年最大10分钟平均风速，每年一值。")
        station = extreme_gumbel(fit.maxima, 50, fit.interpolate)
        transferred = fit.slope * station["speed"] + fit.intercept
        if transferred <= 0:
            raise CalculationError("大风相关换算结果非正，请核查回归系数。")
        bases["极值Ⅰ型"] = (transferred, fit.target_height)
    if config.pressure is not None:
        # kN/m² -> Pa. Use the supplied site density, not an implicit standard density.
        bases["风压法"] = (sqrt(2000 * config.pressure / config.density), 10)
    if not bases:
        raise CalculationError("请至少选择一种估算方法。")
    rows = []
    for height in dict.fromkeys(config.heights):
        estimates = {
            name: value * (height / base) ** config.shear for name, (value, base) in bases.items()
        }
        method = max(estimates, key=estimates.get)
        maximum = estimates[method]
        standard = maximum * sqrt(config.density / STANDARD_DENSITY)
        rows.append(
            {
                "height": height,
                "methods": estimates,
                "method": method,
                "maximum": maximum,
                "gust": maximum * config.gust if config.gust is not None else None,
                "standard": standard,
                "wind_class": reference_wind_class(standard),
            }
        )
    return {"station": station, "bases": bases, "rows": rows}
