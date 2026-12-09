"""Resolve declared IANA zones and explicit fixed UTC offsets."""

import re
from datetime import timedelta, timezone, tzinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from wind_platform.core.calculations import CalculationError

EXPLICIT_OFFSET = re.compile(r"UTC([+-])(\d{2}):(\d{2})")


def resolve_timezone(name: str) -> tzinfo:
    if match := EXPLICIT_OFFSET.fullmatch(name):
        sign, hours, minutes = match.groups()
        if int(hours) < 24 and int(minutes) < 60:
            offset = timedelta(hours=int(hours), minutes=int(minutes))
            return timezone(-offset if sign == "-" else offset, name)
        raise CalculationError(f"时区 {name} 的固定UTC偏移无效。")
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise CalculationError(f"时区 {name} 无效；请选择有效的时区或 UTC±HH:MM。") from exc
