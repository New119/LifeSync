from datetime import date


def month_bounds(month: str) -> tuple[date, date | None]:
    """Bounds for a validated YYYY-MM; None means the upper representable date limit."""
    year, number = int(month[:4]), int(month[5:])
    start = date(year, number, 1)
    if (year, number) == (9999, 12):
        return start, None
    end = date(year + 1, 1, 1) if number == 12 else date(year, number + 1, 1)
    return start, end
