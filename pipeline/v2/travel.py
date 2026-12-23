"""The one travel time calculation, used by the test and by the baked app data."""

import math


def speed_kmh(area_km2, slope, x):
    """Speed of a flood's rise through one river segment."""
    a, b, c = x
    return math.exp(a) * area_km2 ** b * slope ** c


def path_hours(segments, x):
    """Time along segments of (comid, km, drainage area km2, slope)."""
    return sum(km / speed_kmh(area, slope, x) for _, km, area, slope in segments)
