"""Compatibility exports for existing wind-analysis callers."""

from wind_platform.services.correlation import (
    CorrelationOptions as CorrelationOptions,
)
from wind_platform.services.correlation import (
    channel_series as channel_series,
)
from wind_platform.services.correlation import (
    correlation_data as correlation_data,
)
from wind_platform.services.correlation import (
    math_ceil as math_ceil,
)
from wind_platform.services.correlation import (
    run_correlation as run_correlation,
)
from wind_platform.services.long_term import (
    LongTermOptions as LongTermOptions,
)
from wind_platform.services.long_term import (
    monthly_reference_rows as monthly_reference_rows,
)
from wind_platform.services.long_term import (
    reference_monthly_rose as reference_monthly_rose,
)
from wind_platform.services.long_term import (
    run_long_term as run_long_term,
)
from wind_platform.services.timeseries import (
    aggregate as aggregate,
)
from wind_platform.services.timeseries import (
    boundary as boundary,
)
from wind_platform.services.timeseries import (
    channel as channel,
)
from wind_platform.services.timeseries import (
    expected_count as expected_count,
)
from wind_platform.services.timeseries import (
    group_statistics as group_statistics,
)
from wind_platform.services.timeseries import (
    period as period,
)
from wind_platform.services.timeseries import (
    selected_channel as selected_channel,
)
from wind_platform.services.timeseries import (
    shift_year as shift_year,
)
from wind_platform.services.timeseries import (
    speed_channels as speed_channels,
)
from wind_platform.services.timeseries import (
    times as times,
)
from wind_platform.services.timeseries import (
    values as values,
)
from wind_platform.services.wind_analysis import (
    RESULT_WIND_OUTPUTS as RESULT_WIND_OUTPUTS,
)
from wind_platform.services.wind_analysis import (
    AnalysisOptions as AnalysisOptions,
)
from wind_platform.services.wind_analysis import (
    _hourly_completeness as _hourly_completeness,
)
from wind_platform.services.wind_analysis import (
    run_analysis as run_analysis,
)
