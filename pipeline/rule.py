"""Flood travel speed rules for Upstream.

Committed before the model was first run. See METHOD.md. No value in this file
was fitted to the July 2025 flood, and none may be changed to improve the fit.
Pure functions and constants only: nothing here reads data.
"""

from statistics import median

FT_TO_M = 0.3048

# Kinematic wave celerity of a wide channel under Manning's equation is 5/3 of
# the water velocity (Chow, Maidment and Mays, Applied Hydrology, 1988, ch. 9).
CELERITY_RATIO = 5.0 / 3.0

# Manning roughness. Chow (1959) class "natural streams, main channels, clean,
# straight, full, no rifts or deep pools, but more stones and weeds": normal
# value 0.035, as reproduced in the HEC-RAS 6.6 reference manual, Table 3-1.
MANNING_N = 0.035

# Floor for NHDPlusV2 channel slope (m/m).
MIN_SLOPE = 0.0005

# Bankfull depth (m) = DEPTH_A * drainage_area_km2 ** DEPTH_B, Great Plains
# physiographic province (contains the Edwards Plateau). Bieger et al. (2015),
# JAWRA 51(3):842-858, doi:10.1111/jawr.12282, Supplement 1.
# The paper reports n = 76 sites and R2 = 0.25 for this equation (Table 5).
DEPTH_A = 0.32
DEPTH_B = 0.150


def valid_velocity(v_fps):
    return v_fps is not None and v_fps > 0


def valid_slope(slope):
    # NHDPlusV2 marks missing slope with -9998. Zero is a real value (floored).
    return slope is not None and slope >= 0


def valid_area(da_km2):
    return da_km2 is not None and da_km2 > 0


def bankfull_depth_m(da_km2):
    return DEPTH_A * da_km2 ** DEPTH_B


def rule_speed_ms(da_km2, slope):
    """Headline rule: Manning velocity at bankfull depth, times 5/3 (m/s).

    Depth stands in for hydraulic radius (wide channel).
    """
    depth = bankfull_depth_m(da_km2)
    s = max(slope, MIN_SLOPE)
    velocity = depth ** (2.0 / 3.0) * s ** 0.5 / MANNING_N
    return CELERITY_RATIO * velocity


def baseline_speed_ms(v0001e_fps):
    """Baseline: NHDPlusV2 mean annual velocity (ft/s) times 5/3 (m/s)."""
    return CELERITY_RATIO * v0001e_fps * FT_TO_M


def fill_missing(values, upstream, downstream, is_valid):
    """Fill missing reach values from the nearest valid neighbours.

    values: dict comid -> value. upstream / downstream: dict comid -> comid of
    the main path reach above / below (absent at the ends of the network).
    A missing value becomes the median of the nearest valid value upstream and
    the nearest valid value downstream. If the reach has neither, it gets the
    median of all valid values.

    Returns (filled dict, set of comids that were filled).
    """
    good = {c: v for c, v in values.items() if is_valid(v)}
    fallback = median(good.values())

    def nearest(comid, links):
        seen = {comid}
        current = links.get(comid)
        while current is not None and current not in seen:
            if current in good:
                return good[current]
            seen.add(current)
            current = links.get(current)
        return None

    out = dict(good)
    filled = set()
    for comid in values:
        if comid in good:
            continue
        found = [v for v in (nearest(comid, upstream), nearest(comid, downstream))
                 if v is not None]
        out[comid] = median(found) if found else fallback
        filled.add(comid)
    return out, filled
