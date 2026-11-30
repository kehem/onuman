"""Data collection layer for the final-report engine.

Every Django model is reached through :func:`register_role`, so the portable
engine below never imports Django itself.  The project models are only known
through *roles*:

==================  =============================================  =============
role                Django model                                   fields used
==================  =============================================  =============
pile                ``pile.models.pile``                           name, diameter, width,
                                                                   length, height, quantity,
                                                                   area, volume
pile_reinforcement  ``pile.models.pile_reinforcement``             pile, rod_qty, rod_diameter,
                                                                   support, weight, length_original
pile_stirrup        ``pile.models.pile_strirrup``                  pile, diameter, weight,
                                                                   total_ring
footing             ``footing.models.footing``                     ...
footing_reinforcement                                             ...
footing_strirrup                                                  ...
beam                ``beam.models.beam``                           beam_type, floor
beam_reinforcement                                                ...
beam_strirrup                                                     ...
column              ``column.models.column``                      column_type, floor
column_reinforcement                                              ...
column_strirrup                                                   ...
slab                ``slab.models.slab``                           type ('Main', 'False',
                                                                   'Ground', 'Sun Shade')
slab_reinforcement                                                ...
crankbar                                                          ...
topbar                                                            ...
window              ``wgg.models.window``                          name, floor, total_area
door                ``door.models.door``                           floor, total_area
bpp                 ``bpp.models.bpp``                             floor, area / volume
==================  =============================================  =============
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, Iterable, List, Optional

MM2_PER_SFT = 1 / 92903.04  # 1 ft² = 92903.04 mm²

# project "type" values used by the existing rcc_calculate API
RCC_TYPE = {
    "pile": "pile",
    "footing": "footing",
    "grade_beam": "beam",
    "floor_beam": "beam",
    "lintel_beam": "beam",
    "long_column": "column",
    "short_column": "column",
    "main_slab": "slab",
    "false_slab": "slab",
    "ground_slab": "slab",
    "sun_shade_slab": "slab",
}


# ---------------------------------------------------------------------------
# role registry
# ---------------------------------------------------------------------------
@dataclass
class Role:
    model: Any
    fields: Dict[str, str] = field(default_factory=dict)

    def field(self, name: str, default: str = "") -> str:
        return self.fields.get(name, default or name)


_ROLES: Dict[str, Role] = {}


def register_role(role: str, model: Any, **fields: str) -> None:
    """Register a Django model under a portable role name."""
    _ROLES[role] = Role(model=model, fields=dict(fields))


def register_roles(models: Optional[Dict[str, Any]] = None) -> None:
    """Register the onuman project models under their default role names.

    ``models`` maps role -> model for callers whose models live elsewhere
    (it is not needed with the standard onuman backend).
    """
    if models:
        for role, model in models.items():
            register_role(role, model)

    try:  # pragma: no cover - only importable inside the Django backend
        from beam.models import beam, beam_reinforcement, beam_strirrup
        from bpp.models import bpp
        from column.models import column, column_reinforcement, column_strirrup
        from door.models import door
        from footing.models import footing, footing_reinforcement, footing_strirrup
        from pile.models import pile, pile_reinforcement, pile_strirrup
        from slab.models import crankbar, slab, slab_reinforcement, topbar
        from wgg.models import window
    except Exception:  # Django not installed / app not configured
        return

    if "pile" not in _ROLES:
        register_role(
            "pile", pile,
            label="name", no="quantity", l="length", w="width", h="height",
            area="area", volume="volume",
        )
    if "pile_reinforcement" not in _ROLES:
        register_role(
            "pile_reinforcement", pile_reinforcement,
            parent="pile", no="rod_qty", diameter="rod_diameter",
            support="support", weight="weight", length="length_original",
        )
    if "pile_stirrup" not in _ROLES:
        register_role(
            "pile_stirrup", pile_strirrup,
            parent="pile", diameter="diameter", weight="weight",
            no="total_ring",
        )
    if "footing" not in _ROLES:
        register_role(
            "footing", footing,
            label="name", no="quantity", l="length", w="width", h="height",
            area="area", volume="volume",
        )
    if "footing_reinforcement" not in _ROLES:
        register_role(
            "footing_reinforcement", footing_reinforcement,
            parent="footing", horizontal_no="horizontal_rod_qty",
            horizontal_diameter="horizontal_diameter",
            horizontal_weight="horizontal_weight",
            vertical_no="vertical_rod_qty",
            vertical_diameter="vertical_diameter",
            vertical_weight="vertical_weight",
        )
    if "footing_strirrup" not in _ROLES:
        register_role(
            "footing_strirrup", footing_strirrup,
            parent="footing", diameter="diameter", weight="weight",
        )
    if "beam" not in _ROLES:
        register_role(
            "beam", beam,
            label="name", no="quantity", l="length", w="width", h="height",
            area="area", volume="volume", kind="beam_type", floor="floor",
        )
    if "beam_reinforcement" not in _ROLES:
        register_role(
            "beam_reinforcement", beam_reinforcement,
            parent="beam", no="rod_qty", diameter="rod_diameter",
            support="support", weight="weight", length="length_original",
        )
    if "beam_strirrup" not in _ROLES:
        register_role(
            "beam_strirrup", beam_strirrup,
            parent="beam", diameter="diameter", weight="weight",
            no="total_ring",
        )
    if "column" not in _ROLES:
        register_role(
            "column", column,
            label="name", no="quantity", l="length", w="width", h="height",
            area="area", volume="volume", kind="column_type", floor="floor",
        )
    if "column_reinforcement" not in _ROLES:
        register_role(
            "column_reinforcement", column_reinforcement,
            parent="column", no="rod_qty", diameter="rod_diameter",
            support="support", weight="weight", length="length_original",
        )
    if "column_strirrup" not in _ROLES:
        register_role(
            "column_strirrup", column_strirrup,
            parent="column", diameter="diameter", weight="weight",
            no="total_ring",
        )
    if "slab" not in _ROLES:
        register_role(
            "slab", slab,
            label="name", no="quantity", l="length", w="width", h="height",
            area="area", volume="volume", kind="type", floor="floor",
        )
    if "slab_reinforcement" not in _ROLES:
        register_role(
            "slab_reinforcement", slab_reinforcement,
            parent="slab",
            horizontal_diameter="horizontal_diameter",
            horizontal_weight="horizontal_weight",
            vertical_diameter="vertical_diameter",
            vertical_weight="vertical_weight",
            length="length_original",
        )
    if "crankbar" not in _ROLES:
        register_role(
            "crankbar", crankbar,
            parent="slab", diameter="diameter", weight="total_weight",
            length="length_original",
        )
    if "topbar" not in _ROLES:
        register_role(
            "topbar", topbar,
            parent="slab", diameter="diameter", weight="total_weight",
            length="length_original",
        )
    if "window" not in _ROLES:
        register_role(
            "window", window,
            label="name", no="quantity", l="length", w="width", h="height",
            area="total_area", floor="floor",
        )
    if "door" not in _ROLES:
        register_role(
            "door", door,
            label="name", no="quantity", l="length", w="width", h="height",
            area="total_area", floor="floor",
        )
    _register_optional_finish_models()

    if "bpp" not in _ROLES:
        register_role(
            "bpp", bpp,
            label="name", no="quantity", l="length", w="width", h="height",
            area="area", volume="volume", floor="floor",
        )


_OPTIONAL_APPS = (
    # role, module, model, {attribute: field}
    ("brick", "brick.models", "brick",
     {"label": "name", "no": "quantity", "l": "length", "w": "width",
      "h": "height", "area": "area", "floor": "floor"}),
    ("tiles", "tiles.models", "tiles",
     {"label": "name", "no": "quantity", "l": "length", "w": "width",
      "h": "height", "area": "area", "floor": "floor"}),
    ("plaster_paint", "plaster_paint.models", "plaster_paint",
     {"label": "name", "no": "quantity", "l": "length", "w": "width",
      "h": "height", "area": "area", "floor": "floor"}),
    ("electric", "electric.models", "electric",
     {"label": "name", "no": "quantity", "area": "area", "volume": "volume",
      "floor": "floor"}),
    ("plumbing", "plumbing.models", "plumbing",
     {"label": "name", "no": "quantity", "area": "area", "volume": "volume",
      "floor": "floor"}),
    ("share_wall", "share_wall.models", "share_wall",
     {"label": "name", "no": "quantity", "area": "area", "volume": "volume"}),
    ("sand_filling", "sand_filling.models", "sand_filling",
     {"label": "name", "no": "quantity", "l": "length", "w": "width",
      "h": "height", "area": "area", "volume": "volume", "floor": "floor"}),
)


def _register_optional_finish_models() -> None:
    """Register the finish/interior apps when they exist in the backend."""
    import importlib

    for role, module_name, model_name, fields in _OPTIONAL_APPS:
        if role in _ROLES:
            continue
        try:
            module = importlib.import_module(module_name)
            model = getattr(module, model_name)
        except Exception:
            continue
        register_role(role, model, **fields)


# ---------------------------------------------------------------------------
# value helpers
# ---------------------------------------------------------------------------
def _get(obj: Any, name: str, default: Any = None) -> Any:
    """Read an attribute or dict key; returns ``default`` when blank."""
    if not name:
        return default
    value = obj.get(name) if isinstance(obj, dict) else getattr(obj, name, None)
    return default if value in (None, "") else value


def as_float(value: Any, default: float = 0.0) -> float:
    if value in (None, ""):
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _clean(value: Any) -> Any:
    """Convert Decimal / numpy style numbers to JSON friendly values."""
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, str)):
        return value
    try:
        number = float(value)
    except (TypeError, ValueError):
        return str(value)
    return int(number) if number.is_integer() else number


def _round(value: float, places: int = 2) -> float:
    return round(as_float(value) + 0.0, places)


# ---------------------------------------------------------------------------
# reinforcement / stirrup helpers
# ---------------------------------------------------------------------------
def _members(role: str, items: Iterable[Any]) -> List[Any]:
    """Return the parent instance of every member row."""
    model = _ROLES[role].model
    parent = _ROLES[role].field("parent")
    keys: List[Any] = []
    for item in items:
        raw = _get(item, parent)
        keys.append(getattr(raw, "pk", raw))
    if not keys:
        return []
    return list(model.objects.filter(pk__in=keys))


def _blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _bar_rows(items: Iterable[Any], *, diameter: str, weight: str,
              no: str = "", length: str = "", support: bool = False,
              extra_filters: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    """Group reinforcement rows by bar diameter (one display row per size)."""
    buckets: Dict[float, Dict[str, Any]] = {}
    for item in items:
        if support and _get(item, "support") is True:
            continue
        if extra_filters:
            matched = True
            raw = _get(item, "parent")
            for key, wanted in extra_filters.items():
                if _get(item, key) != wanted and _get(raw, key) != wanted:
                    matched = False
                    break
            if not matched:
                continue
        dia = _round(as_float(_get(item, diameter)), 2)
        if dia <= 0:
            continue
        bucket = buckets.setdefault(dia, {"no": 0.0, "weight": 0.0, "length": 0.0})
        bucket["no"] += as_float(_get(item, no)) if no else 0.0
        bucket["weight"] += as_float(_get(item, weight))
        bucket["length"] += as_float(_get(item, length)) if length else 0.0

    rows = []
    for dia in sorted(buckets):
        bucket = buckets[dia]
        rows.append({
            "kind": "reinforcement",
            "diameter": dia,
            "no": _round(bucket["no"], 2) if bucket["no"] else None,
            "length": _round(bucket["length"], 2) if bucket["length"] else None,
            "weight": _round(bucket["weight"], 2),
        })
    return rows


def _stirrup_rows(items: Iterable[Any], role: str, extra_filters=None) -> List[Dict[str, Any]]:
    role_def = _ROLES[role]
    buckets: Dict[float, Dict[str, Any]] = {}
    for item in items:
        if extra_filters:
            matched = True
            raw = _get(item, "parent")
            for key, wanted in extra_filters.items():
                if _get(item, key) != wanted and _get(raw, key) != wanted:
                    matched = False
                    break
            if not matched:
                continue
        dia = _round(as_float(_get(item, role_def.field("diameter"))), 2)
        if dia <= 0:
            continue
        bucket = buckets.setdefault(dia, {"no": 0.0, "weight": 0.0})
        bucket["no"] += as_float(_get(item, role_def.field("no")))
        bucket["weight"] += as_float(_get(item, role_def.field("weight")))
    rows = []
    for dia in sorted(buckets):
        bucket = buckets[dia]
        rows.append({
            "kind": "stirrup",
            "diameter": dia,
            "no": _round(bucket["no"], 2) if bucket["no"] else None,
            "weight": _round(bucket["weight"], 2),
        })
    return rows


def _reinforcement_block(reinforcements: List[Any], stirrups: List[Any],
                         reinforcement_role: str, stirrup_role: str,
                         extra_filters: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    rules = _ROLES[reinforcement_role]
    return {
        "bars": _bar_rows(
            reinforcements,
            diameter=rules.field("diameter"),
            weight=rules.field("weight"),
            no=rules.field("no"),
            length=rules.field("length"),
            support=True,
            extra_filters=extra_filters,
        ),
        "stirrups": _stirrup_rows(stirrups, stirrup_role, extra_filters),
    }


def _diameter_weights(block: Dict[str, Any]) -> Dict[float, float]:
    """kg per bar diameter (bars + stirrups) - mirrors database_query()."""
    weights: Dict[float, float] = {}
    for row in block["bars"] + block["stirrups"]:
        dia = float(row["diameter"])
        weights[dia] = weights.get(dia, 0.0) + as_float(row["weight"])
    return weights


# ---------------------------------------------------------------------------
# project collections
# ---------------------------------------------------------------------------
def _query(role: str, project_id: Any, **filters: Any) -> List[Any]:
    model = _ROLES[role].model
    lookup = {key: value for key, value in filters.items() if value not in (None, "")}
    return list(model.objects.filter(projectId=project_id, **lookup))


def _block(items: List[Any], item_role: str, reinforcement_role: str,
           stirrup_role: str, extra_filters=None) -> List[Dict[str, Any]]:
    rules = _ROLES[item_role]
    result = []
    for item in items:
        reinforcements = _ROLES[reinforcement_role].model.objects.filter(
            **{_ROLES[reinforcement_role].field("parent"): item}
        )
        stirrups = _ROLES[stirrup_role].model.objects.filter(
            **{_ROLES[stirrup_role].field("parent"): item}
        )
        result.append({
            "label": _clean(_get(item, rules.field("label"))) or "",
            "no": _clean(_get(item, rules.field("no"))),
            "l": _clean(_get(item, rules.field("l"))),
            "w": _clean(_get(item, rules.field("w"))),
            "h": _clean(_get(item, rules.field("h"))),
            "area": _round(as_float(_get(item, rules.field("area"))), 2),
            "volume": _round(as_float(_get(item, rules.field("volume"))), 2),
            "kind": _clean(_get(item, rules.field("kind"))),
            "floor": _clean(_get(item, rules.field("floor"))),
            "reinforcement": _reinforcement_block(
                list(reinforcements), list(stirrups),
                reinforcement_role, stirrup_role, extra_filters,
            ),
        })
    return result


def _slab_block(items: List[Any]) -> List[Dict[str, Any]]:
    """Slabs carry their reinforcement through the slab relation."""
    result = []
    for item in items:
        reinforcement = _ROLES["slab_reinforcement"].model.objects.filter(
            **{_ROLES["slab_reinforcement"].field("parent"): item}
        )
        cranks = _ROLES["crankbar"].model.objects.filter(
            **{_ROLES["crankbar"].field("parent"): item}
        )
        tops = _ROLES["topbar"].model.objects.filter(
            **{_ROLES["topbar"].field("parent"): item}
        )
        rules = _ROLES["slab"]
        result.append({
            "label": _clean(_get(item, rules.field("label"))) or "",
            "no": _clean(_get(item, rules.field("no"))),
            "l": _clean(_get(item, rules.field("l"))),
            "w": _clean(_get(item, rules.field("w"))),
            "h": _clean(_get(item, rules.field("h"))),
            "area": _round(as_float(_get(item, rules.field("area"))), 2),
            "volume": _round(as_float(_get(item, rules.field("volume"))), 2),
            "kind": _clean(_get(item, rules.field("kind"))),
            "floor": _clean(_get(item, rules.field("floor"))),
            "reinforcement": {
                "bars": _bar_rows(
                    list(reinforcement),
                    diameter="horizontal_diameter",
                    weight="horizontal_weight",
                ) + _bar_rows(
                    list(reinforcement),
                    diameter="vertical_diameter",
                    weight="vertical_weight",
                ) + _bar_rows(
                    list(cranks), diameter="diameter", weight="weight",
                ) + _bar_rows(
                    list(tops), diameter="diameter", weight="weight",
                ),
                "stirrups": [],
            },
        })
    return result


_SLAB_TYPES = {
    "main_slab": "Main",
    "false_slab": "False",
    "ground_slab": "Ground",
    "sun_shade_slab": "Sun Shade",
}

_ITEM_ROLES = {
    "pile": ("pile", "pile_reinforcement", "pile_strirrup"),
    "footing": ("footing", "footing_reinforcement", "footing_strirrup"),
    "grade_beam": ("beam", "beam_reinforcement", "beam_strirrup"),
    "floor_beam": ("beam", "beam_reinforcement", "beam_strirrup"),
    "lintel_beam": ("beam", "beam_reinforcement", "beam_strirrup"),
    "long_column": ("column", "column_reinforcement", "column_strirrup"),
    "short_column": ("column", "column_reinforcement", "column_strirrup"),
}

_KIND_FILTER = {
    "grade_beam": {"kind": "grade"},
    "floor_beam": {"kind": "floor"},
    "lintel_beam": {"kind": "lintel"},
    "long_column": {"kind": "long"},
    "short_column": {"kind": "short"},
}

MATERIAL_ITEMS = ("brick", "wgg", "tiles", "electric", "plumbing", "plaster_paint")


def collect_project(project_id: Any, floors: Optional[Iterable[Any]] = None) -> Dict[str, Any]:
    """Collect every project item once, grouped the way the report needs it.

    ``floors`` is the list of floors requested by the report form; grade
    beams, short columns and the foundation works are floor independent.
    """
    register_roles()
    if not _ROLES:
        raise RuntimeError(
            "No project models registered - call register_roles() inside the "
            "Django backend or register_role() with your own models."
        )

    floor_list = [_clean(floor) for floor in (floors or [])]
    data: Dict[str, Any] = {"floors": floor_list, "items": {}}

    for role, keys in _ITEM_ROLES.items():
        item_role, reinforcement_role, stirrup_role = keys
        if item_role not in _ROLES:
            data["items"][role] = []
            continue
        if role in ("grade_beam", "short_column"):
            items = _query(item_role, project_id, **_KIND_FILTER[role])
        elif role in _KIND_FILTER:
            items = []
            for floor in floor_list:
                items.extend(_query(item_role, project_id, floor=floor, **_KIND_FILTER[role]))
        else:
            items = _query(item_role, project_id)
        data["items"][role] = _block(
            items, item_role, reinforcement_role, stirrup_role, _KIND_FILTER.get(role)
        )

    slabs = []
    for role, slab_type in _SLAB_TYPES.items():
        if "slab" not in _ROLES:
            data["items"][role] = []
            continue
        for floor in floor_list:
            slabs.extend(_query("slab", project_id, floor=floor, kind=slab_type))
        data["items"][role] = _slab_block(
            [slab for slab in slabs if _clean(_get(slab, "type")) == slab_type]
        )

    for role in ("window", "door"):
        if role not in _ROLES:
            data["items"][role] = []
            continue
        rows = []
        for floor in floor_list:
            rows.extend(_query(role, project_id, floor=floor))
        data["items"][role] = [
            {
                "label": _clean(_get(row, _ROLES[role].field("label"))) or "",
                "no": _clean(_get(row, _ROLES[role].field("no"))),
                "l": _clean(_get(row, _ROLES[role].field("l"))),
                "w": _clean(_get(row, _ROLES[role].field("w"))),
                "h": _clean(_get(row, _ROLES[role].field("h"))),
                "area": _round(as_float(_get(row, _ROLES[role].field("area"))), 2),
                "volume": 0,
                "kind": "",
                "floor": _clean(_get(row, _ROLES[role].field("floor"))),
                "reinforcement": {"bars": [], "stirrups": []},
            }
            for row in rows
        ]

    for role in ("brick", "tiles", "plaster_paint", "electric", "plumbing",
                 "share_wall", "sand_filling"):
        data["items"].setdefault(role, _simple_block(role, project_id, floor_list))

    bpp_rows = []
    for floor in floor_list:
        bpp_rows.extend(_query("bpp", project_id, floor=floor)) if "bpp" in _ROLES else []
    data["items"]["bpp"] = [
        {
            "label": _clean(_get(row, "name")) or "",
            "no": _clean(_get(row, "quantity")),
            "l": _clean(_get(row, "length")),
            "w": _clean(_get(row, "width")),
            "h": _clean(_get(row, "height")),
            "area": _round(as_float(_get(row, "area")), 2),
            "volume": _round(as_float(_get(row, "volume")), 2),
            "kind": "",
            "floor": _clean(_get(row, "floor")),
            "reinforcement": {"bars": [], "stirrups": []},
        }
        for row in bpp_rows
    ]

    return data


def _simple_block(role: str, project_id: Any, floors: List[Any]) -> List[Dict[str, Any]]:
    if role not in _ROLES:
        return []
    rules = _ROLES[role]
    rows: List[Any] = []
    for floor in floors:
        rows.extend(_query(role, project_id, floor=floor))
    if not rows and rules.field("floor") == "":
        rows = _query(role, project_id)
    return [
        {
            "label": _clean(_get(row, rules.field("label"))) or "",
            "no": _clean(_get(row, rules.field("no"))),
            "l": _clean(_get(row, rules.field("l"))),
            "w": _clean(_get(row, rules.field("w"))),
            "h": _clean(_get(row, rules.field("h"))),
            "area": _round(as_float(_get(row, rules.field("area"))), 2),
            "volume": _round(as_float(_get(row, rules.field("volume"))), 2),
            "kind": "",
            "floor": _clean(_get(row, rules.field("floor"))),
            "reinforcement": {"bars": [], "stirrups": []},
        }
        for row in rows
    ]


# ---------------------------------------------------------------------------
# aggregate helpers (mirror database_query() in the posted excel view)
# ---------------------------------------------------------------------------
def item_volume(items: List[Dict[str, Any]]) -> float:
    return _round(sum(as_float(item["volume"]) for item in items), 2)


def to_sft(value: Any) -> float:
    """mm² -> ft² with a guard for rows already entered in ft²."""
    number = as_float(value)
    if abs(number) > 1000:  # the models store mm², display values are ft²
        return _round(number * MM2_PER_SFT, 2)
    return _round(number, 2)


def item_area_sft(items: List[Dict[str, Any]]) -> float:
    return _round(sum(to_sft(item["area"]) for item in items), 2)


def item_weights(items: List[Dict[str, Any]]) -> Dict[float, float]:
    weights: Dict[float, float] = {}
    for item in items:
        for dia, weight in _diameter_weights(item["reinforcement"]).items():
            weights[dia] = weights.get(dia, 0.0) + weight
    return weights
