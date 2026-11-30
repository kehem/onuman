"""Report document builder.

Turns the report-form selection (base items / properties / floors / wastage /
material) plus the collected project quantities into the document the
workbook writer renders.  The structure is the one used by the "Final
report" reference sheet:

    Part A  Site preparation, Excavation cost with labour
    Part B  Construction Materials          (RCC + Brick, materials summary)
    Part C  Finish Materials                (WGG, tiles, doors, paint ...)
    Part D  Electrical Works                (labour, PWD schedule)
    Part E  Sanitary and Plumbing Works

Rows are described with the same small row language the onuman desktop
preview already renders (``k`` = part / item / sub / m / mat / t / rate /
cost ...), so the workbook, the on-screen preview and the JSON endpoint all
describe one single document.
"""

from __future__ import annotations

import re
from typing import Any, Dict, Iterable, List, Optional

from report_engine.collect import (
    MM2_PER_SFT,
    RCC_TYPE,
    as_float,
    collect_project,
    item_area_sft,
    item_volume,
    item_weights,
    to_sft,
    register_roles,
)

# ---------------------------------------------------------------------------
# canonical form vocabulary (kept in sync with
# src/renderer/src/pages/Reports/Types/ReportFormTypes.ts)
# ---------------------------------------------------------------------------
BASE_ITEMS = [
    "Pile", "Share Wall", "Footing", "Sand Filling", "Short Column",
    "Grade Beam", "Ground Slab", "Water Reservior", "Cable", "Fiver",
    "Pin", "SWG",
]
PROPERTIES = [
    "Long Column", "Floor Beam", "Lintel Beam", "Main Slab", "Sun Shade Slab",
    "False Slab", "Brick", "Plaster Paint", "WGG", "Tiles", "Electric",
    "Plumbing", "CBL", "Sall Shade",
]

# item -> (part, role labels tried, rcc type)
ITEM_CATEGORY = {
    "pile": ("exterior", "pile", "pile"),
    "share_wall": ("finish", "share_wall", "pile"),
    "footing": ("exterior", "footing", "footing"),
    "sand_filling": ("exterior", "sand_filling", None),
    "short_column": ("exterior", "short_column", "column"),
    "grade_beam": ("exterior", "grade_beam", "beam"),
    "ground_slab": ("exterior", "ground_slab", "slab"),
    "water_reservior": ("finish", "water_reservior", None),
    "cable": ("interior", "cable", None),
    "fiver": ("interior", "fiver", None),
    "pin": ("interior", "pin", None),
    "swg": ("interior", "swg", None),
    "long_column": ("exterior", "long_column", "column"),
    "floor_beam": ("exterior", "floor_beam", "beam"),
    "lintel_beam": ("exterior", "lintel_beam", "beam"),
    "main_slab": ("exterior", "main_slab", "slab"),
    "sun_shade_slab": ("exterior", "sun_shade_slab", "slab"),
    "false_slab": ("exterior", "false_slab", "slab"),
    "brick": ("exterior", "brick", None),
    "plaster_paint": ("finish", "plaster_paint", None),
    "wgg": ("finish", "wgg", None),
    "tiles": ("finish", "tiles", None),
    "electric": ("interior", "electric", None),
    "plumbing": ("interior", "plumbing", None),
    "cbl": ("interior", "cbl", None),
    "sall_shade": ("interior", "sall_shade", None),
}

# display names used for sheet parts
PART_LABELS = {
    "part_a": "Part A : Site preparation ,Excavation cost with labour",
    "part_b": "Part B : Construction Materials ",
    "part_c": "Part C : Finish Materials ",
    "part_d": "Part - D : Electrical Works with labour chage according to PWD schedule",
    "part_e": "Part - E : Sanitary and Plumbing Works",
}

PART_TOTAL_LABELS = {
    "part_a": "Total Amount for Site preparation ,Excavation Works =",
    "part_b": "Total Amount for Civil Materials =",
    "part_c": "Total Amount for finish Materials =",
    "part_d": "Total Amount for Electrical Materials",
    "part_e": "Total Amount for Sanitary and Plumbing Materials",
}

# finishing trades are quoted with labour & materials (rate per unit)
FINISH_RATE_ITEMS = ("brick", "tiles", "plaster_paint", "wgg", "door")

# descriptions copied from the estimator's standard wording
DESCRIPTIONS = {
    "pile": (
        "Bored cast in-situ R.C.C. pile of 1:1.25:2.5 (Fc = 32 MPa) concrete with "
        "minimum cement content as per mix design, including boring/drilling with "
        "rotary or percussion method, placing reinforcement cage, casting, curing "
        "and cutting the pile head to the required level etc. all complete and "
        "accepted by the Engineer-in-charge."
    ),
    "pile_spec": "PWD SoR 2022 (Revised) Item # 04.1",
    "footing": (
        "Reinforced cement concrete works in footing / pile cap / grade beam with "
        "1:1.25:2.5 mix (Fc = 32 MPa, minimum fcr = 40.5 MPa), 20 mm down well "
        "graded stone chips, coarse sand of F.M. 2.2 and Type-G admixture, "
        "including shuttering, placing, vibrating, finishing and curing etc. all "
        "complete and accepted by the Engineer-in-charge."
    ),
    "footing_spec": "PWD SoR 2022 (Revised) Item # 07.4",
    "rcc": (
        "RCC WORKS: 1:1.25:2.5 (measured on gross concrete section) "
        "(Fc = 32 MPa, minimum fcr = 40.5 MPa in nominal mix 1:1.25:2.5) with "
        "Stone Chips and Admixture (Type-G) (100% Sand of F.M. 2.2)"
    ),
    "rcc_spec": "PWD SoR 2022 (Revised)Item # 07.4",
    "plinth_rcc": (
        "Reinforced cement concrete works with minimum cement content relates to "
        "mix ratio 1:1.25:2.5 having maximum water cement ratio = 0.40 and minimum "
        "fcr = 40.5 MPa satisfying a specified compressive strength fc = 32 MPa at "
        "28 days on standard cylinders as per standard practice of Code ACI/BNBC, "
        "Cement conforming to BDS EN-197-1-CEM-I, 52.5N, and adding approved high "
        "range water reducing admixture of complying specific type (generally be "
        "Type-G) under ASTM-C 494, best quality coarse sand [Sylhet sand or coarse "
        "sand of equivalent F.M. 2.2), 20 mm down well graded crushed stone chips "
        "conforming to ASTM C-33, including conducting necessary tests, screening "
        "sand through proper sieves, making and placing shutter in position and "
        "maintaining true to plumb, making shutter water-tight properly, placing "
        "reinforcement in position; mixing with standard mixer machine with hopper "
        "and fed by standard measuring boxes, casting in forms, compacting by "
        "vibrator machine and curing at least for 28 days, removing "
        "centering-shuttering after specified time approved; including cost of "
        "water, electricity, other charges etc. all complete, approved and "
        "accepted by the Engineer-in-charge. (Doses of admixture to be fixed in "
        "consultation with design office)\n(Rate is excluding laboratory test "
        "fees, the cost of reinforcement and its fabrication, placing, binding etc. "
        "and the cost of shuttering & centering)."
    ),
    "reinforcement": (
        "Supplying, fabrication and fixing to detail as per design : ribbed or "
        "deformed bar reinforcement (excluding laboratory test fees) for Reinforced "
        "concrete, produced and marked in accordance with BDS ISO 6935-2:2016 "
        "including straightening and cleaning rust, if any, bending and binding in "
        "position with supply of G.I. wires, conducting necessary laboratory tests "
        "etc. (excluding splices or laps) complete in all respect and accepted by "
        "the Engineer-in-charge."
    ),
    "reinforcement_spec": "PWD SoR 2022 (Revised)Item # 08.1",
    "brick": (
        "Brick work in cement mortar (1:6) with best quality first class bricks "
        "including soaking the bricks in water, curing, scaffolding, raking out "
        "joints etc. all complete and accepted by the Engineer-in-charge."
    ),
    "brick_spec": "PWD SoR 2022 (Revised) Item # 06.1",
    "tiles": (
        "Supplying and fixing best quality glazed ceramic / vitrified tiles of "
        "approved colour and shade over 12 mm thick cement mortar (1:4) including "
        "grouting the joints with white cement and matching pigment, curing, "
        "cleaning etc. all complete and accepted by the Engineer-in-charge."
    ),
    "plaster_paint": (
        "Interior standard acrylic emulsion paint (plastic or matt finish) of "
        "approved brand over a coat of primer and two coats of wall putty, "
        "including sand papering, scaffolding, cleaning etc. all complete and "
        "accepted by the Engineer-in-charge."
    ),
    "wgg": (
        "Supplying and fixing aluminium sliding / fixed windows with anodised "
        "aluminium section, 5 mm thick clear glass, aluminium grill, fittings, "
        "sealant, scaffolding etc. all complete and accepted by the Engineer-in-charge."
    ),
    "door": (
        "40 mm thick Wood Plastic Composite (WPC) door shutter with door frame "
        "section 150 mm x 62 mm, hinges, round lock, handles and all fittings, "
        "carried to site and fixed in position complete as per drawing and "
        "accepted by the Engineer-in-charge."
    ),
    "site_prep": "Part A : Site preparation ,Excavation cost with labour",
    "earthwork": (
        "Earth work in excavation in all kinds of soil for foundation trenches "
        "including layout, providing center lines, local bench-mark pillars, "
        "levelling, ramming and preparing the base, fixing bamboo spikes and "
        "marking layout with chalk powder, providing necessary tools and plants, "
        "protecting and maintaining the trench dry etc., stacking, cleaning the "
        "excavated earth at a safe distance out of the area enclosed by the layout "
        "etc. all complete and accepted by the Engineer-in-charge, subject to "
        "submit method statement of carrying out excavation work to the "
        "Engineer-in-charge for approval."
    ),
    "sand_filling": (
        "Sand filling in foundation trenches and plinth with sand having minimum "
        "F.M. 0.5 in 150 mm layers including leveling, watering and compaction to "
        "achieve minimum dry density of 95% with optimum moisture content (Modified "
        "proctor test) by ramming each layer up to finished level as per design "
        "supplied by the design office only, all complete and accepted by the "
        "Engineer-in-charge."
    ),
}

DEFAULT_RATES = {
    "earthwork": 19.0,
    "sand_filling": 168.0,
    "pile": 2400.0,
    "footing": 7600.0,
    "short_column": 7600.0,
    "grade_beam": 7600.0,
    "long_column": 7600.0,
    "floor_beam": 7600.0,
    "lintel_beam": 7600.0,
    "main_slab": 7600.0,
    "false_slab": 7600.0,
    "ground_slab": 7600.0,
    "sun_shade_slab": 7600.0,
    "brick": 620.0,
    "tiles": 85.0,
    "plaster_paint": 450.0,
    "wgg": 450.0,
    "door": 17698.0,
    "electric": 80.0,
    "plumbing": 564.0,
    "rod": 121.0,
}

CURRENCY = "Tk"
DEFAULT_TITLE = "Approximate Cost Estimation Report "
DEFAULT_COMPANY = "Openhouse Architects & Engineers"


# ---------------------------------------------------------------------------
# small row constructors
# ---------------------------------------------------------------------------
def _num(value: Any) -> Optional[float]:
    value = as_float(value, 0.0)
    return round(value, 2)


def part(key: str, label: Optional[str] = None) -> Dict[str, Any]:
    return {"k": "part", "label": label or PART_LABELS[key], "part": key}


def item(sl: Any, desc: Optional[str] = None, notes: Optional[str] = None) -> Dict[str, Any]:
    return {"k": "item", "sl": sl, "desc": desc or "", "notes": notes or ""}


def sub(label: str, notes: Optional[str] = None) -> Dict[str, Any]:
    return {"k": "sub", "label": label, "notes": notes or ""}


def measure(label: str, no=None, l=None, w=None, h=None, qty=None,
            unit: Optional[str] = None, indent: int = 0,
            bold: bool = False, notes: Optional[str] = None) -> Dict[str, Any]:
    return {
        "k": "m", "label": label, "no": no, "l": l, "w": w, "h": h,
        "qty": qty, "unit": unit or "", "indent": indent, "bold": bold,
        "notes": notes or "",
    }


def total(unit: str = "", glyph: str = "=") -> Dict[str, Any]:
    return {"k": "t", "unit": unit, "glyph": glyph}


def rate(label: str = "", rate_value=None, unit: str = "", per: bool = True,
         notes: Optional[str] = None) -> Dict[str, Any]:
    return {
        "k": "rate", "label": label, "rate": rate_value, "unit": unit,
        "per": per, "notes": notes or "",
    }


def cost(label: str = "Total Cost", notes: Optional[str] = None) -> Dict[str, Any]:
    return {"k": "cost", "label": label, "notes": notes or ""}


def part_total(label: str) -> Dict[str, Any]:
    return {"k": "part_total", "label": label}


def material_row(label: str, qty=None, unit: str = "", notes: Optional[str] = None) -> Dict[str, Any]:
    return {"k": "mat", "label": label, "qty": qty, "unit": unit, "notes": notes or ""}


def materials_line(label: str = "Total Materials ", notes: Optional[str] = None) -> Dict[str, Any]:
    return {"k": "mats", "label": label, "notes": notes or ""}


def material_total(label: str, qty=None, unit: str = "") -> Dict[str, Any]:
    return {"k": "mat_total", "label": label, "qty": qty, "unit": unit}


def md(text: str, indent: int = 0) -> Dict[str, Any]:
    """Stand-alone description line (sub-description of the running item)."""
    return {"k": "md", "label": text, "indent": indent}


def note(label: str) -> Dict[str, Any]:
    return {"k": "note", "label": label}


def blank() -> Dict[str, Any]:
    return {"k": "blank"}


# ---------------------------------------------------------------------------
# selection normalisation
# ---------------------------------------------------------------------------
def normalize_item(value: Any) -> Optional[str]:
    """'exterior:Grade Beam' -> 'grade_beam', 'Sall Shade' -> 'sall_shade'."""
    if not isinstance(value, str):
        return None
    text = value.split(":")[-1].strip().lower()
    text = text.replace("reservior", "reservior")  # the form's own spelling
    slug = re.sub(r"[^a-z0-9]+", "_", text).strip("_")
    if slug in ITEM_CATEGORY:
        return slug
    # tolerate the alternate spellings used by older payloads
    aliases = {
        "share_wall": "share_wall", "shear_wall": "share_wall",
        "water_reservoir": "water_reservior", "water_reservior": "water_reservior",
        "fiber": "fiver", "plaster_paint": "plaster_paint",
        "sal_shade": "sall_shade", "sun_shade": "sun_shade_slab",
        "ground_slab": "ground_slab", "roof_slab": "main_slab",
        "lintel": "lintel_beam", "grade_beam": "grade_beam",
    }
    return aliases.get(slug)


def _selection(payload: Dict[str, Any]) -> Dict[str, Any]:
    items = payload.get("items") or []
    base_items = payload.get("baseItems") or []
    properties = payload.get("properties") or []
    floors = payload.get("floors") or []

    base_names = [n for n in map(normalize_item, base_items) if n]
    property_names = [n for n in map(normalize_item, properties) if n]

    # parts depend on the selected base items only (the properties refine
    # the selected operations instead of adding new ones)
    parts = sorted({ITEM_CATEGORY[name][0] for name in base_names})

    # concrete elements of the report, in the order of the reference sheet
    concrete = [
        name for name in ITEM_CATEGORY
        if name in property_names and ITEM_CATEGORY[name][2]
    ]
    for item_name in base_names:
        if ITEM_CATEGORY[item_name][2] and item_name not in concrete:
            concrete.append(item_name)

    return {
        "items": [n for n in map(normalize_item, items) if n],
        "base_items": base_names,
        "properties": property_names,
        "floors": [_floor_no(floor) for floor in floors],
        "parts": parts or ["exterior", "finish"],
        "concrete": concrete,
        "wastage": as_float(payload.get("wastage"), 5.0),
        "material": (payload.get("material") or "stone").strip().lower(),
    }


def _floor_no(value: Any) -> Any:
    try:
        number = float(value)
        return int(number) if number.is_integer() else number
    except (TypeError, ValueError):
        return value


# ---------------------------------------------------------------------------
# RCC calculation
# ---------------------------------------------------------------------------
def _rcc(project_id: Any, rcc_type: Optional[str], volume_cft: float,
         material_cost: Any, wastage: float) -> Dict[str, Any]:
    """Call the existing rcc calculation when available, else compute locally."""
    if rcc_type is None or volume_cft <= 0:
        return {}
    try:  # pragma: no cover - the calculation lives in the Django backend
        from report.views import rcc_calculate
        return rcc_calculate(project_id, rcc_type, volume_cft, material_cost, wastage, "exterior") or {}
    except Exception:
        pass
    try:  # pragma: no cover
        from .views import rcc_calculate  # type: ignore
        return rcc_calculate(project_id, rcc_type, volume_cft, material_cost, wastage, "exterior") or {}
    except Exception:
        return compute_mix(volume_cft, _material_price(material_cost, "Cement", 570),
                           _material_price(material_cost, "Sand", 70),
                           _material_price(material_cost, "Brick", 16),
                           _material_price(material_cost, "Stone Chips", 4200))


def _material_price(material_cost: Any, name: str, fallback: float) -> float:
    """Read a project material rate: dict rows or model instances."""
    rows = material_cost
    if hasattr(rows, "all"):
        rows = rows.all()
    elif rows is None:
        return fallback
    for row in rows:
        label = ""
        price = None
        if isinstance(row, dict):
            label = str(row.get("name") or row.get("sub_material__name") or "")
            price = row.get("price")
            if not label and row.get("sub_material"):
                label = str(row["sub_material"])
        else:
            label = str(getattr(row, "name", "") or "")
            price = getattr(row, "price", None)
        if name.lower() in label.lower() and price not in (None, ""):
            return as_float(price, fallback)
    return fallback


def compute_mix(volume_cft: float, cement_rate: float, sand_rate: float,
                brick_rate: float, stone_rate: float,
                cement: float = 1.0, sand: float = 2.0, stone: float = 4.0,
                brick: float = 0.0) -> Dict[str, Any]:
    """Fallback RCC mix (mirrors the numbers shown by RCCCalculation.vue)."""
    if volume_cft <= 0:
        return {}
    total_ratio = (cement + sand + stone + brick) or 1.0
    dry = volume_cft * 1.54
    cement_volume = dry * cement / total_ratio
    sand_volume = dry * sand / total_ratio
    stone_volume = dry * stone / total_ratio
    brick_volume = dry * brick / total_ratio
    cement_bag = cement_volume / 1.226
    brick_pcs = brick_volume * 500
    return {
        "mix_ratio": {"cement": cement, "sand": sand, "stone": stone, "brick": brick},
        "dry_mixture": round(dry, 2),
        "cement_volume": round(cement_volume, 2),
        "sand_volume": round(sand_volume, 2),
        "stone_volume": round(stone_volume, 2),
        "brick_volume": round(brick_volume, 2),
        "cement_bag": round(cement_bag, 2),
        "brick_pcs": round(brick_pcs, 2),
        "cement_price": cement_rate,
        "sand_price": sand_rate,
        "stone_price": stone_rate,
        "brick_price": brick_rate,
        "total_price_stone": round(cement_bag * cement_rate + sand_volume * sand_rate + stone_volume * stone_rate, 2),
        "total_price_brick": round(cement_bag * cement_rate + sand_volume * sand_rate + brick_pcs * brick_rate, 2),
        "ready_mixture_total": round(volume_cft * 0 + 0, 2),
    }


def _brick_pcs(calculation: Dict[str, Any]) -> float:
    """Brick pieces of a brick-aggregate mix (500 pcs per CFT of brick volume).

    The Django mix already returns ``brick_pcs``; the local fallback mix keeps
    a zero brick ratio, in which case the chips volume drives the count.
    """
    explicit = as_float(calculation.get("brick_pcs"))
    if explicit:
        return explicit
    volume = as_float(calculation.get("brick_volume")) or as_float(calculation.get("stone_volume"))
    return round(volume * 500, 2) if volume else 0.0


def _mix_prices(calculation: Dict[str, Any]) -> Dict[str, float]:
    return {
        "cement": as_float(calculation.get("cement_price")),
        "sand": as_float(calculation.get("sand_price")),
        "stone": as_float(calculation.get("stone_price")),
        "brick": as_float(calculation.get("brick_price")),
        "cement_bag": as_float(calculation.get("cement_bag")),
        "sand_volume": as_float(calculation.get("sand_volume")),
        "brick_pcs": as_float(calculation.get("brick_pcs")),
        "total_stone": as_float(calculation.get("total_price_stone")),
        "total_brick": as_float(calculation.get("total_price_brick")),
        "ready_mix": as_float(calculation.get("ready_mixture_total")),
    }


def _concrete_total(calculation: Dict[str, Any], material: str) -> float:
    prices = _mix_prices(calculation)
    if material == "readymix":
        return prices["ready_mix"]
    if material == "brick":
        return prices["total_brick"]
    return prices["total_stone"]


# ---------------------------------------------------------------------------
# concrete item rendering (measurements -> materials -> rate -> cost)
# ---------------------------------------------------------------------------


def _material_section_rows(calc: Dict[str, Any], material: str) -> List[Dict[str, Any]]:
    """Materials block closed by the per-element Total Cost row."""
    prices = _mix_prices(calc)
    if material == "readymix":
        return [material_row("Ready Mix", _num(prices["ready_mix"]), "Taka")]
    rows = [
        material_row("Cement", _num(prices["cement_bag"]), "Bags", "Materials"),
        material_row("Sand", _num(prices["sand_volume"]), "CFT"),
    ]
    if material == "brick":
        rows.append(material_row("Brick", _num(_brick_pcs(calc)), "No's"))
    elif material == "stone":
        stone = calc.get("stone_volume")
        if stone:
            rows.append(material_row("Stone Chips", _num(stone), "CFT"))
    return rows


# ---------------------------------------------------------------------------
# reinforcement block
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# part builders
# ---------------------------------------------------------------------------

def floor_label(floor: Any) -> str:
    """0 -> Ground Floor, 1 -> 1st Floor, 2 -> 2nd Floor ..."""
    try:
        number = int(float(floor))
    except (TypeError, ValueError):
        return str(floor)
    if number == 0:
        return "Ground Floor"
    suffix = "th" if 10 <= number % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(number % 10, "th")
    return f"{number}{suffix} Floor"


def _group_by_floor(entries: List[Dict[str, Any]]) -> List[tuple]:
    """[(floor, entries)] preserving the requested floor order."""
    groups: List[tuple] = []
    for entry in entries:
        floor = entry.get("floor")
        for known_floor, bucket in groups:
            if known_floor == floor:
                bucket.append(entry)
                break
        else:
            groups.append((floor, [entry]))
    return groups


def _building_area(project: Dict[str, Any]) -> float:
    """Plinth area in ft² (falls back to the collected slab/beam data)."""
    for key in ("buildingArea", "building_area", "plinthArea", "plinth_area"):
        value = as_float(project.get(key))
        if value:
            return round(value, 2)
    return 0.0


def _part_a(selection: Dict[str, Any], items: Dict[str, Any],
            project: Dict[str, Any]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    area = _building_area(project)
    if not area:
        areas = [to_sft(entry.get("area")) for entry in items.get("ground_slab", [])]
        if areas:
            area = round(sum(areas), 2)
    if not area:
        # last resort: the largest slab / floor plate on the project
        for key in ("main_slab", "false_slab", "ground_slab", "bpp"):
            values = [to_sft(entry.get("area")) for entry in items.get(key, [])]
            if values:
                area = round(max(values), 2)
                break
    if not area:
        return rows

    rows.append(part("part_a"))
    rows.append(item(1, DESCRIPTIONS["earthwork"]))
    rows.append(measure("Building Area", no=1, l=area, w=1,
                        qty=_num(area), unit="SQM", bold=True))
    rows.append(total("SQM"))
    earth_rate = as_float(project.get("earthwork_rate"), DEFAULT_RATES["earthwork"])
    rows.append(rate("", earth_rate, "SQM", True))
    rows.append(cost("Total Cost"))

    rows.append(item(
        2,
        "Earthwork in excavation in foundation trenches up to 1.5 m depth and "
        "maximum 10 m lead",
    ))
    rows.append(measure("Building Area", no=1, l=area, w=1, h=0.71,
                        qty=_num(area * 0.71), unit="CUM"))
    rows.append(total("CUM"))
    rows.append(rate("", as_float(project.get("earthwork_deep_rate"), 168.0), "CUM", True))
    rows.append(cost("Total Cost"))

    rows.append(item(3, DESCRIPTIONS["sand_filling"]))
    sand_rate = as_float(project.get("sand_filling_rate"), DEFAULT_RATES["sand_filling"])
    rows.append(measure("Building Area", no=1, l=area, w=1, h=0.71,
                        qty=_num(area * 0.71), unit="CUM"))
    rows.append(total("CUM"))
    rows.append(rate("", sand_rate, "CUM", True))
    rows.append(cost("Total Cost"))
    rows.append(part_total(PART_TOTAL_LABELS["part_a"]))
    return rows


MATERIAL_UNITS = {"Cement": "Bags", "Sand": "CFT", "Brick": "No's", "Ready Mix": "Taka"}
MATERIAL_RATES = {"Cement": "cement", "Sand": "sand", "Brick": "brick"}


def _material_summary(selection: Dict[str, Any], totals: Dict[str, float],
                      project: Dict[str, Any]) -> List[Dict[str, Any]]:
    """"Total Materials" block: quantities, rates and one Total Cost.

    Mirrors rows 160-166 of the reference sheet - the block closes item 1
    (RCC works) and every material total of item 1 hangs off it.
    """
    if not totals:
        return []
    rows: List[Dict[str, Any]] = [materials_line()]
    for label, value in totals.items():
        rows.append(material_total(f"Total {label}", _num(value), MATERIAL_UNITS.get(label, "")))
    for label in totals:
        if label == "Ready Mix":
            continue
        rate_value = _material_rate(project, label)
        rows.append(rate(label, rate_value, MATERIAL_UNITS.get(label, ""), True))
    rows.append(cost("Total Cost"))
    return rows


def _rod_rate(project: Dict[str, Any], items: Dict[str, Any]) -> float:
    """Rod price per kg: project field, then projectMaterial rate, else default."""
    for candidate in ("rod_rate", "rodRate", "reinforcement_rate"):
        value = as_float(project.get(candidate))
        if value:
            return value
    rates = project.get("material_rates") or {}
    if hasattr(rates, "get"):
        value = as_float(rates.get("rod"))
        if value:
            return value
    return DEFAULT_RATES["rod"]


def _material_rate(project: Dict[str, Any], label: str) -> float:
    """Project rate for a material, falling back to the reference prices.

    Lookup order mirrors the Django view: ``material_rates`` built from the
    projectMaterial rows, then a flat ``<key>_rate`` field, then the
    ``material_cost`` map carried by the project row.
    """
    key = MATERIAL_RATES.get(label, label.lower())
    rates = project.get("material_rates") or {}
    material_cost = project.get("material_cost") or {}
    for candidate in (f"{key}_rate", key, f"{key}Rate"):
        value = as_float(project.get(candidate))
        if value:
            return value
    for source in (rates, material_cost):
        value = as_float(source.get(key)) if hasattr(source, "get") else None
        if value:
            return value
    return float({"Cement": 570, "Sand": 70, "Brick": 16}.get(label, 0))


def _concrete_element(rows: List[Dict[str, Any]], key: str, label: str,
                      items: List[Dict[str, Any]], selection: Dict[str, Any],
                      project: Dict[str, Any], *, unit: str = "CFT") -> None:
    """CFT concrete block: measurements then materials (reference sheet style)."""
    group = items.get(key) or []
    if not group:
        return
    volume = item_volume(group)
    calc = _rcc(project.get("id"), ITEM_CATEGORY[key][2], volume,
                project.get("material_cost"), selection["wastage"])
    for floor, floor_items in _group_by_floor(group):
        heading = label if floor in (None, "") else f"{label.strip()} - {floor_label(floor)}"
        rows.append(sub(heading))
        for entry in floor_items:
            rows.append(measure(
                entry["label"] or heading, no=entry.get("no"), l=entry.get("l"),
                w=entry.get("w"), h=entry.get("h"),
                qty=_num(entry.get("volume")) or None, unit=unit,
            ))
    rows.append(total(unit))
    # materials only - rates and cost are collected in the closing block
    for row in _material_section_rows(calc, selection["material"]):
        rows.append(row)


def _concrete_material_totals(selection: Dict[str, Any], items: Dict[str, Any],
                              project: Dict[str, Any],
                              concrete_keys: List[tuple]) -> Dict[str, float]:
    """Cement / Sand / Brick quantities summed over the concrete elements."""
    totals: Dict[str, float] = {}
    for key, _ in concrete_keys:
        group = items.get(key) or []
        if not group:
            continue
        calc = _rcc(project.get("id"), ITEM_CATEGORY[key][2], item_volume(group),
                    project.get("material_cost"), selection["wastage"])
        prices = _mix_prices(calc)
        if selection["material"] == "readymix":
            totals["Ready Mix"] = totals.get("Ready Mix", 0.0) + prices["ready_mix"]
            continue
        pairs = [("Cement", prices["cement_bag"]), ("Sand", prices["sand_volume"])]
        if selection["material"] == "brick":
            pairs.append(("Brick", _brick_pcs(calc)))
        for label, value in pairs:
            if value:
                totals[label] = totals.get(label, 0.0) + value
    return totals


def _part_b(selection: Dict[str, Any], items: Dict[str, Any],
            project: Dict[str, Any]) -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    concrete_keys = [
        ("pile", "Pile"),
        ("footing", "Footing "),
        ("short_column", "Shot Column -up to 1st floor "),
        ("grade_beam", "Grade beam "),
        ("ground_slab", "Slab on Grade "),
        ("long_column", "Long Column"),
        ("floor_beam", "Floor Beam"),
        ("main_slab", "Slab"),
        ("sun_shade_slab", "Sun Shade Slab"),
        ("lintel_beam", "Lintel"),
        ("false_slab", "false ceiling,"),
    ]
    has_concrete = any(items.get(key) for key, _ in concrete_keys)
    if not has_concrete:
        return rows

    rows.append(part("part_b"))
    rows.append(item(1, DESCRIPTIONS["rcc"], notes=DESCRIPTIONS["rcc_spec"]))
    rows.append(sub(DESCRIPTIONS["plinth_rcc"], "Specification"))
    for key, label in concrete_keys:
        _concrete_element(rows, key, label, items, selection, project)

    # ------------------------------------------------------------------
    # item 1 closes with the materials summary (reference rows 160-166)
    # ------------------------------------------------------------------
    totals = _concrete_material_totals(selection, items, project, concrete_keys)
    if totals:
        rows.extend(_material_summary(selection, totals, project))

    # ------------------------------------------------------------------
    # item 2 - reinforcement (rods)
    # ------------------------------------------------------------------
    sl = 1
    rod_items = {key: items.get(key) or [] for key, _ in concrete_keys
                 if items.get(key) and ITEM_CATEGORY[key][2]}
    if rod_items:
        sl += 1
        rows.append(item(sl, DESCRIPTIONS["reinforcement"], notes=DESCRIPTIONS["reinforcement_spec"]))
        weights: Dict[float, float] = {}
        for key, label in concrete_keys:
            group = items.get(key) or []
            if not group:
                continue
            for floor, floor_items in _group_by_floor(group):
                if not any((entry.get("reinforcement") or {}).get("bars")
                           or (entry.get("reinforcement") or {}).get("stirrups")
                           for entry in floor_items):
                    continue
                heading = label.strip() if floor in (None, "") else f"{label.strip()} - {floor_label(floor)}"
                rows.append(sub(heading))
                for entry in floor_items:
                    block = entry.get("reinforcement") or {}
                    for bar in block.get("bars", []):
                        rows.append(measure(
                            entry["label"] or heading, no=bar.get("no") or "",
                            l=f"{bar['diameter']:g}mm", qty=_num(bar.get("weight")),
                            unit="kg",
                        ))
                    for stirrup in block.get("stirrups", []):
                        rows.append(measure(
                            f"{entry['label'] or heading} Stirrup",
                            no=stirrup.get("no") or "",
                            l=f"{stirrup['diameter']:g}mm",
                            qty=_num(stirrup.get("weight")), unit="kg",
                        ))
                    for diameter, weight in _weights(block).items():
                        weights[diameter] = weights.get(diameter, 0.0) + weight
        if weights:
            rows.append(total("kg"))
            rows.append(rate("Rod", _rod_rate(project, items), "kg", True))
            rows.append(cost("Total Cost"))

    # ------------------------------------------------------------------
    # item 3 - brick work
    # ------------------------------------------------------------------
    brick = items.get("brick") or []
    if brick:
        sl += 1
        rows.append(item(sl, DESCRIPTIONS["brick"], notes=DESCRIPTIONS["brick_spec"]))
        rows.append(sub("Inner Wall"))
        for floor, floor_items in _group_by_floor(brick):
            area = round(sum(to_sft(entry.get("area")) for entry in floor_items), 2)
            rows.append(measure(floor_label(floor) if floor not in (None, "") else "Building",
                                no=1, l=area, qty=area, unit="SFT"))
        rows.append(total("SFT"))
        rows.append(rate("", as_float(project.get("brick_work_rate"), DEFAULT_RATES["brick"]),
                         "SFT", True))
        rows.append(cost("Total Cost"))

    return rows


def _weights(block: Dict[str, Any]) -> Dict[float, float]:
    result: Dict[float, float] = {}
    for row in block.get("bars", []) + block.get("stirrups", []):
        result[float(row["diameter"])] = result.get(float(row["diameter"]), 0.0) + as_float(row.get("weight"))
    return result




def _rate_block(rows: List[Dict[str, Any]], items: List[Dict[str, Any]],
                project: Dict[str, Any], rate_key: str, default_rate: float,
                unit: str = "SFT") -> None:
    if not items:
        return
    for entry in items:
        area = to_sft(entry.get("area")) if entry.get("area") else None
        rows.append(measure(
            entry["label"] or "Work", no=entry.get("no"), l=entry.get("l"),
            w=entry.get("w"), h=entry.get("h"),
            qty=_num(area) if area is not None else None, unit=unit,
        ))
    rows.append(total(unit))
    rows.append(rate("", as_float(project.get(rate_key), default_rate), unit, True))
    rows.append(cost("Total Cost"))


def _part_c(selection: Dict[str, Any], items: Dict[str, Any],
            project: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Finish works: brick, tiles, plaster & paint, WGG, doors."""
    rows: List[Dict[str, Any]] = []
    tiles = items.get("bpp") or []
    paint = items.get("plaster_paint") or []
    wgg = items.get("window") or []
    doors = items.get("door") or []
    if not any((tiles, paint, wgg, doors)):
        return rows

    rows.append(part("part_c"))
    sl = 0

    if wgg:
        sl += 1
        rows.append(item(sl, DESCRIPTIONS["wgg"], notes="Specification"))
        rows.append(sub("Window"))
        _rate_block(rows, wgg, project, "wgg_rate", DEFAULT_RATES["wgg"], "SFT")

    if tiles:
        sl += 1
        rows.append(item(sl, DESCRIPTIONS["tiles"], notes="Specification"))
        rows.append(sub("Floor Tiles"))
        _rate_block(rows, tiles, project, "tiles_rate", DEFAULT_RATES["tiles"], "SFT")

    if paint:
        sl += 1
        rows.append(item(sl, DESCRIPTIONS["plaster_paint"], notes="Specification"))
        rows.append(sub("Inner Wall"))
        _rate_block(rows, paint, project, "paint_rate", DEFAULT_RATES["plaster_paint"], "SFT")

    if doors:
        sl += 1
        rows.append(item(sl, DESCRIPTIONS["door"]))
        for entry in doors:
            rows.append(measure(entry["label"] or "Door", no=entry.get("no"),
                                qty=_num(entry.get("no")), unit="each"))
        rows.append(total("each"))
        rows.append(rate("", as_float(project.get("door_rate"), DEFAULT_RATES["door"]), "each", True))
        rows.append(cost("Total Cost"))

    rows.append(part_total(PART_TOTAL_LABELS["part_c"]))
    return rows
def _part_d(selection: Dict[str, Any], items: Dict[str, Any],
            project: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Electrical works with labour charge (PWD schedule)."""
    rows: List[Dict[str, Any]] = []
    electrical = items.get("electric") or []
    if not electrical:
        return rows
    rows.append(part("part_d"))
    rows.append(item(
        1,
        "CONCEALED WIRING (BYM)\nConcealed conduit wiring with following PVC "
        "insulated and sheathed stranded cable (BYM) & PVC insulated Green / "
        "Yellow bi-coloured ECC wire (BYA) through PVC conduit of reputed "
        "manufacturer complete with 18 SWG GP sheet pull box with 3mm thick "
        "ebonite sheet cover, fixing materials etc. as required including "
        "mending the damages good. All electrical contacts shall be of brass / "
        "copper connected through connector or soldering (no twisting shall be "
        "allowed) and cables shall be manufactured and tested according to IEC "
        "/ BS / VDE standards along with relevant BDS standard as per detailed "
        "specification mentioned in Annexure-l. The work shall be carried out "
        "as per direction & approval of the Engineer In Charge.",
    ))
    rows.append(md("Cables manufactured by Govt. of Bangladesh owned / shared "
                   "company ltd. (Eastern cables) approved by the Engineer In Charge."))
    rows.append(md("1C-2x4.0 sqmm (BYM) cable with 4 sqmm (BYA) ECC wire through "
                   "PVC pipe of minimum inner dia 20 mm having wall thickness of 1.5 mm"))
    for entry in electrical:
        qty = entry.get("volume") or entry.get("area") or entry.get("no")
        rows.append(measure(entry.get("label") or "All floor", qty=_num(qty), unit="meter"))
    rows.append(total("meter"))
    rows.append(rate("", as_float(project.get("electric_rate"), DEFAULT_RATES["electric"]),
                     "", True))
    rows.append(cost("Total Cost"))
    rows.append(part_total(PART_TOTAL_LABELS["part_d"]))
    return rows


def _part_e(selection: Dict[str, Any], items: Dict[str, Any],
            project: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Sanitary and plumbing works."""
    rows: List[Dict[str, Any]] = []
    plumbing = items.get("plumbing") or []
    if not plumbing:
        return rows
    rows.append(part("part_e"))
    rows.append(item(
        1,
        "European type country made best quality glazed porcelain combi closet "
        "(two piece) including plastic seat cover with soft closing",
    ))
    for entry in plumbing:
        rows.append(measure(entry.get("label") or "Building", no=entry.get("no"),
                            qty=_num(entry.get("no")), unit="each"))
    rows.append(total("each"))
    rows.append(rate("", as_float(project.get("plumbing_rate"), DEFAULT_RATES["plumbing"]),
                     "", True))
    rows.append(cost("Total Cost"))
    rows.append(part_total(PART_TOTAL_LABELS["part_e"]))
    return rows


# ---------------------------------------------------------------------------
# document assembly
# ---------------------------------------------------------------------------
def _project_map(project: Any) -> Dict[str, Any]:
    if project is None:
        return {}
    if isinstance(project, dict):
        return dict(project)
    fields = {}
    for field in getattr(project, "_meta").fields:  # type: ignore[union-attr]
        try:
            fields[field.name] = getattr(project, field.name)
        except Exception:
            continue
    return fields


def _header(project: Dict[str, Any]) -> Dict[str, Any]:
    import datetime as _dt

    return {
        "title": _text(project.get("report_title")) or DEFAULT_TITLE,
        "company": (_text(project.get("client_name")) and None)
        or _text(project.get("company_name")) or DEFAULT_COMPANY,
        "project": _text(project.get("project_name")),
        "description": _text(project.get("building_type")) or "Proposed Residential Building",
        "address": _text(project.get("project_address")) or _text(project.get("client_address")),
        "est_no": _text(project.get("est_no")) or f"{_dt.date.today():%y%m%d}",
        "date": _text(project.get("report_date")) or _dt.date.today().strftime("%d/%m/%y"),
        "client": _text(project.get("client_name")),
        "architect": _text(project.get("architect_name")) or "",
        "sheet_title": "Final report",
        "currency": CURRENCY,
    }


def _text(value: Any) -> str:
    return "" if value in (None, "") else str(value).strip()


def build_report(payload: Dict[str, Any], project: Any = None,
                 collected: Optional[Dict[str, Any]] = None,
                 company_name: str = "") -> Dict[str, Any]:
    """Build the complete report document for the given form payload."""
    register_roles()
    project_id = payload.get("projectId") or payload.get("project_id")
    selection = _selection(payload)
    project_map = _project_map(project)
    project_map.setdefault("id", project_id)
    if company_name:
        project_map.setdefault("company_name", company_name)

    if collected is None:
        collected = collect_project(project_id, selection["floors"])
    items = collected.get("items", {})

    rows: List[Dict[str, Any]] = []
    parts = set(selection["parts"])
    if "exterior" in parts:
        part_a = _part_a(selection, items, project_map)
        rows.extend(part_a)
        part_b = _part_b(selection, items, project_map)
        if part_b:
            rows.extend(part_b)
            rows.append(part_total(PART_TOTAL_LABELS["part_b"]))
    if "finish" in parts:
        rows.extend(_part_c(selection, items, project_map))
    if "interior" in parts:
        rows.extend(_part_d(selection, items, project_map))
        rows.extend(_part_e(selection, items, project_map))

    document = {
        **_header(project_map),
        "currency": CURRENCY,
        "rows": rows,
        "summary": [],
        "selection": selection,
        "meta": {
            "projectId": project_id,
            "floors": selection["floors"],
            "wastage": selection["wastage"],
            "material": selection["material"],
            "baseItems": payload.get("baseItems") or [],
            "items": payload.get("items") or [],
            "properties": payload.get("properties") or [],
        },
    }
    return document


# ---------------------------------------------------------------------------
# "report exists" endpoint support
# ---------------------------------------------------------------------------
def compute_report_data(payload: Dict[str, Any], project_id: Any = None,
                        collected: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Dynamic report context used by the report page (POST payload)."""
    selection = _selection(payload)
    project_id = project_id or payload.get("projectId") or payload.get("project_id")
    if collected is None:
        collected = collect_project(project_id, selection["floors"])
    items = collected.get("items", {})

    dynamic_context = {
        key: bool(items.get(key))
        for key in (
            "pile", "footing", "short_column", "grade_beam", "ground_slab",
            "long_column", "floor_beam", "lintel_beam", "main_slab",
            "false_slab", "sun_shade_slab", "brick", "window", "door",
            "bpp", "tiles", "plaster_paint", "electric", "plumbing",
        )
    }

    floor_summaries = []
    for floor_no in selection["floors"]:
        summary = {"floor": floor_no}
        for key, group in items.items():
            if not isinstance(group, list):
                continue
            floor_items = [entry for entry in group if entry.get("floor") in (floor_no, None)]
            if not floor_items:
                continue
            summary[key] = {
                "count": len(floor_items),
                "volume": item_volume(floor_items),
                "area_sft": item_area_sft(floor_items),
                "weight": round(sum(item_weights(floor_items).values()), 2),
            }
        floor_summaries.append(summary)

    filtered_properties = [
        name for name in selection["properties"] if items.get(name)
    ]
    return dynamic_context, floor_summaries, filtered_properties


__all__ = [
    "build_report",
    "compute_report_data",
    "compute_mix",
    "item",
    "part",
    "part_total",
    "rate",
    "cost",
    "measure",
    "sub",
    "material_row",
]
