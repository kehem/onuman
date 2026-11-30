# Final report engine

Portable generator for the **"Approximate Cost Estimation Report"** workbook that
matches the reference *Final report* spreadsheet row for row (title block,
16-column header, Part A / B / C / D / E bands, live `ROUND` / `SUM` formulas).

The package is plain Python + `openpyxl`; it imports nothing from Django at
module load, so it can be unit-tested and reused outside the backend.

## Generate a workbook

```python
from report_engine import build_report, render_workbook, workbook_bytes

document = build_report(
    request.data,                     # the report form payload (see below)
    project_row,                      # dict of project header fields
    company_name="Openhouse Architects & Engineers",
)
workbook = render_workbook(document)  # openpyxl.Workbook
raw = workbook_bytes(document)        # bytes, for HttpResponse / file writes
```

`build_report` accepts an optional `collected=` mapping. When it is omitted the
engine calls `collect_project(project_id, floors)` which reads the Django models
through the role registry. Pass `collected` from fixtures in tests.

## Payload contract

```jsonc
{
  "projectId": 1,
  "items": ["Materials", "Reinforcement", "Casting"],
  "baseItems": ["exterior:Pile", "exterior:Footing", "finish:Tiles"],
  "properties": ["exterior:Long Column", "exterior:Main Slab", "exterior:Brick"],
  "floors": [0, 1],
  "wastage": 5,
  "material": "stone"          // stone | brick | readymix
}
```

* `baseItems` decide **which parts** appear (exterior / finish / interior).
* `properties` refine the concrete elements of Part B; their order follows the
  reference sheet, not the payload.
* `floors` drives the per-floor sub headings (`Ground Floor`, `1st Floor`, ...).

## Project row fields the engine reads

| Field | Used for |
| --- | --- |
| `projectName`, `clientName`, `projectAddress`, `buildingType` | title block |
| `buildingArea` | Part A site preparation (ft²) |
| `material_rates` (`cement`/`sand`/`brick`/`rod`) | material and rod rates |
| `material_cost` | fallback rate map (also accepts model rows) |
| `earthwork_rate`, `earthwork_deep_rate`, `sand_filling_rate` | Part A rates |
| `brick_work_rate`, `wgg_rate`, `tiles_rate`, `door_rate`, ... | Part C rates |

Rates resolve `material_rates` → flat `<name>_rate` → `material_cost` → the
reference defaults (Cement 570, Sand 70, Brick 16, Rod 121).

## Structure produced

| Band | Content |
| --- | --- |
| Part A | earthwork (SQM), deep excavation (CUM), sand filling (CUM) |
| Part B item 1 | RCC elements with materials per element, then one `Total Materials` block (Total Cement / Sand / Brick + rates + one `Total Cost`) |
| Part B item 2 | reinforcement bars / stirrups per element, `Total` → `Rod @ rate` → `Total Cost` |
| Part B item 3 | brick work per floor, `Total` → rate → `Total Cost`; closes with `Total Amount for Civil Materials =` |
| Part C | windows, tiles, paint, doors, closing total |
| Part D | electrical works, closing total |
| Part E | sanitary and plumbing works, closing total |

## Quantity conventions

* Concrete element volumes and reinforcement weights come from the collector.
* Areas are entered either in ft² or in the mm² units some models store. The
  engine normalises with `to_sft()`: values above 1000 are treated as mm².
* Dimensions are written as Excel formulas (`=ROUND(C15*E15*G15*I15,2)`) so the
  workbook stays live; the on-screen preview evaluates the same expressions.

## Django integration

`backend/report/views_final_report.py` is a drop-in replacement for the
unfinished `final_report_excel` view. Mount it in `report/urls.py`:

```python
path("report/final_report/excel", views_final_report.final_report_excel),
path("report/final_report/data", views_final_report.final_report_data),
```

## Tests

```bash
.venv/bin/python -m venv .venv                    # once
.venv/bin/pip install openpyxl
node --test tests/final-report-engine.test.mjs    # engine contract
node --test tests/*.test.cjs                      # preview + workbook display
```
