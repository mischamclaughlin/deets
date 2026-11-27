"""Validated pixel coverage and integer rectangle scaling for area fills."""

def validate_area_fill(value):
    from designer_model import DEVICES
    limit = max(DEVICES.values())
    invalid = "Choose valid native-pixel coverage for the area fill."
    if not isinstance(value, dict) or set(value) != {"width", "height", "rectangles"}:
        raise ValueError(invalid)
    width, height, rectangles = (value[key] for key in ("width", "height", "rectangles"))
    if (type(width) is not int or not 1 <= width <= limit
            or type(height) is not int or not 1 <= height <= limit
            or not isinstance(rectangles, list) or not 1 <= len(rectangles) <= 2 * limit):
        raise ValueError(invalid)
    for run in rectangles:
        if not isinstance(run, list) or len(run) != 4 or any(type(coordinate) is not int for coordinate in run):
            raise ValueError(invalid)
        x, y, span, rows = run
        if x < 0 or y < 0 or span < 1 or rows < 1 or x + span > width or y + rows > height:
            raise ValueError(invalid)
    return value


def area_fill_rectangles(element):
    width, height = element["width"], element["height"]
    mask = element.get("areaFill")
    if mask is None:
        return [(0, 0, width, height)]

    def scale(edge, original, target):
        # First destination pixel whose centre maps on or after the source edge.
        return (2 * edge * target + original - 1) // (2 * original)

    rectangles = []
    for x, y, span, rows in mask["rectangles"]:
        left, right = (scale(edge, mask["width"], width) for edge in (x, x + span))
        top, bottom = (scale(edge, mask["height"], height) for edge in (y, y + rows))
        if left < right and top < bottom:
            rectangles.append((left, top, right - left, bottom - top))
    return rectangles
