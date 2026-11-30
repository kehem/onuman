"""Excel writer for the final report.

Renders the document produced by :mod:`report_engine.document` into an
``openpyxl`` workbook that follows the reference "Final report" sheet:

* 16 columns A:P - Sl No. | Description | No. | | Length | x | Width | x |
  Depth/Height | = | Quantity | Rate | Unit | | Amount | Notes
* form-style title block, Est. No. / Date and Client / Architect block
* every amount is a live Excel formula (``=ROUND(L23*K23,2)``,
  ``=SUM(O15:O23)``) so a saved workbook keeps working when a rate or a
  quantity is edited
* part bands, sub headings, measurement rows, totals, materials blocks,
  rates, cost rows and the closing part totals keep the reference colours.

The writer only depends on ``openpyxl``.
"""

from __future__ import annotations

import datetime as _dt
from io import BytesIO
from typing import Any, Dict, List, Optional

from openpyxl import Workbook
from openpyxl.cell.cell import MergedCell
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side

# ---------------------------------------------------------------------------
# palette - matches the reference workbook (and ReportWorkbookView.vue)
# ---------------------------------------------------------------------------
BAND = "1F3864"
HEAD_FILL = "D9E1F2"
ITEM_FILL = "F2F2F2"
TOTAL_FILL = "FDF3D9"
MATS_FILL = "EDEDED"
COST_FILL = "E2EFDA"
SUMMARY_FILL = "DDEBF7"
SUBTOTAL_FILL = "FFF2CC"
BORDER_COLOR = "B4BCC7"

THIN = Side(style="thin", color=BORDER_COLOR)
DASHED = Side(style="dashed", color="808080")
MEDIUM = Side(style="medium", color=BAND)
DOUBLE = Side(style="double", color="404040")

BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

TITLE_FONT = Font(name="Calibri", size=20, bold=True, color=BAND)
COMPANY_FONT = Font(name="Calibri", size=15, bold=True, color="1F1F1F")
PROJECT_FONT = Font(name="Calibri", size=14, bold=True, color="1F1F1F")
DESC_FONT = Font(name="Calibri", size=12, italic=True, color="1F1F1F")
META_FONT = Font(name="Calibri", size=12, color="1F1F1F")
META_LABEL = Font(name="Calibri", size=12, bold=True, color="1F1F1F")
HEAD_FONT = Font(name="Calibri", size=10.5, bold=True, color="1F1F1F")
BODY_FONT = Font(name="Calibri", size=10.5, color="1F1F1F")
SMALL_FONT = Font(name="Calibri", size=9, color="404040")
BAND_FONT = Font(name="Calibri", size=11.5, bold=True, color="FFFFFF")
BOLD_FONT = Font(name="Calibri", size=10.5, bold=True, color="1F1F1F")
TOTAL_FONT = Font(name="Calibri", size=11, bold=True, color="1F1F1F")
COST_FONT = Font(name="Calibri", size=11, bold=True, color="1F1F1F")
SUBTOTAL_FONT = Font(name="Calibri", size=12, bold=True, color=BAND)

CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)
LEFT_TOP = Alignment(horizontal="left", vertical="top", wrap_text=True)
RIGHT = Alignment(horizontal="right", vertical="center", wrap_text=True)
JUSTIFY = Alignment(horizontal="justify", vertical="top", wrap_text=True)
NOTES_ALIGN = Alignment(horizontal="left", vertical="top", wrap_text=True)

# column widths in Excel character units (A..P)
COLUMNS = [
    ("A", "Sl No .", 6.5),
    ("B", "Description ", 44),
    ("C", "No.", 8),
    ("D", "", 3.2),
    ("E", "Length", 10),
    ("F", "", 3.2),
    ("G", "Width", 10),
    ("H", "", 3.2),
    ("I", "Depth/Height ", 11),
    ("J", "", 4.5),
    ("K", "Quantity ", 13),
    ("L", "Rate", 13),
    ("M", "Unit", 11),
    ("N", "", 4.5),
    ("O", "Amount ", 17),
    ("P", "Notes ", 26),
]

NUM = "#,##0.00"
INT = "#,##0"


def _fill(color: str) -> PatternFill:
    return PatternFill("solid", fgColor=color)


class _SheetWriter:
    """Sequential row writer that keeps the measurement / rate state."""

    def __init__(self, sheet, currency: str = "Tk"):
        self.sheet = sheet
        self.row = 0
        self.currency = currency or "Tk"
        self.money_format = f'"{self.currency}, "#,##0.00'
        # per-item state
        self.qty_rows: List[int] = []
        self.rate_rows: List[int] = []
        self.material_rows: Dict[str, int] = {}
        self.material_list: List[int] = []
        self.total_materials: Dict[str, int] = {}
        self.last_total_row: Optional[int] = None
        # per-part state
        self.cost_rows: List[int] = []
        self.part_rows: Dict[str, int] = {}

    # -- low level ---------------------------------------------------------
    def next(self) -> int:
        self.row += 1
        return self.row

    def setup_columns(self) -> None:
        for letter, _, width in COLUMNS:
            self.sheet.column_dimensions[letter].width = width

    def cell(self, row: int, col: int, value: Any = None, *, font=BODY_FONT,
             align=LEFT, fill_color: Optional[str] = None,
             border: Optional[Border] = BOX, number_format: Optional[str] = None):
        cell = self.sheet.cell(row=row, column=col)
        if value is not None and not isinstance(cell, MergedCell):
            cell.value = value
        cell.font = font
        cell.alignment = align
        if fill_color:
            cell.fill = _fill(fill_color)
        if border:
            cell.border = border
        if number_format:
            cell.number_format = number_format
        return cell

    def paint_row(self, row: int, fill_color: Optional[str] = None,
                  font: Optional[Font] = None, border: Optional[Border] = BOX) -> None:
        for col in range(1, 17):
            cell = self.sheet.cell(row=row, column=col)
            if fill_color:
                cell.fill = _fill(fill_color)
            if font:
                cell.font = font
            if border:
                cell.border = border

    def merge_cells(self, row: int, start_col: int, end_col: int) -> None:
        if end_col > start_col:
            self.sheet.merge_cells(
                start_row=row, end_row=row, start_column=start_col, end_column=end_col
            )

    # -- title block -------------------------------------------------------
    def title_block(self, doc: Dict[str, Any]) -> None:
        sheet = self.sheet
        row = self.next()
        self.merge_cells(row, 1, 16)
        self.cell(row, 1, doc.get("title") or "", font=TITLE_FONT, align=CENTER, border=None)
        sheet.row_dimensions[row].height = 30

        row = self.next()
        self.merge_cells(row, 1, 16)
        self.cell(row, 1, doc.get("company") or "", font=COMPANY_FONT, align=CENTER, border=None)
        sheet.row_dimensions[row].height = 21

        row = self.next()
        self.merge_cells(row, 1, 16)
        self.cell(row, 1, doc.get("project") or "", font=PROJECT_FONT, align=CENTER, border=None)
        sheet.row_dimensions[row].height = 20

        row = self.next()
        self.merge_cells(row, 1, 16)
        description = doc.get("description") or ""
        address = doc.get("address") or ""
        line = "\n".join(part for part in (description, address) if part)
        self.cell(row, 1, line, font=DESC_FONT, align=CENTER, border=None)
        sheet.row_dimensions[row].height = 18 if line and "\n" not in line else (34 if line else 12)

        self.next()
        self.next()

        # Est No. / Date
        row = self.next()
        self.merge_cells(row, 1, 2)
        self.cell(row, 1, f"Est No. - {doc.get('est_no') or ''}", font=META_FONT,
                  align=LEFT, border=None)
        self.merge_cells(row, 13, 14)
        self.cell(row, 13, "Date", font=META_LABEL, align=RIGHT, border=None)
        self.merge_cells(row, 15, 16)
        self.cell(row, 15, doc.get("date") or "", font=META_FONT, align=RIGHT, border=None)

        # Client / Executive Architect
        row = self.next()
        self.merge_cells(row, 1, 2)
        self.cell(row, 1, "Client", font=META_LABEL, align=LEFT, border=None)
        self.merge_cells(row, 3, 8)
        self.cell(row, 3, doc.get("client") or "", font=META_FONT, align=LEFT, border=None)
        self.merge_cells(row, 9, 11)
        self.cell(row, 9, "Excutive Architect", font=META_LABEL, align=LEFT, border=None)
        self.merge_cells(row, 12, 14)
        self.cell(row, 12, doc.get("architect") or "", font=META_FONT, align=RIGHT, border=None)
        sheet.row_dimensions[row].height = 18
        self.next()

        # grid header
        row = self.next()
        for index, (_, label, _) in enumerate(COLUMNS, start=1):
            self.cell(row, index, label, font=HEAD_FONT, align=CENTER, fill_color=HEAD_FILL)
        sheet.row_dimensions[row].height = 30

    # -- row kinds ---------------------------------------------------------
    def part(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.merge_cells(row, 1, 16)
        self.cell(row, 1, row_data.get("label") or "", font=BAND_FONT, align=LEFT,
                  fill_color=BAND)
        self.paint_row(row, border=Border(top=THIN, bottom=THIN, left=THIN, right=THIN))
        self.cell(row, 1, row_data.get("label") or "", font=BAND_FONT, align=LEFT,
                  fill_color=BAND)
        self.sheet.row_dimensions[row].height = 22
        self.part_rows[str(row_data.get("part") or row)] = row
        # a new part restarts the closing total accumulation
        self.cost_rows = []
        self.qty_rows = []
        self.rate_rows = []
        self.material_rows = {}
        self.material_list = []
        self.total_materials = {}
        self.last_total_row = None

    def item(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.cell(row, 1, row_data.get("sl") or "", font=HEAD_FONT, align=CENTER,
                  fill_color=ITEM_FILL)
        self.cell(row, 2, row_data.get("desc") or "", font=HEAD_FONT, align=JUSTIFY,
                  fill_color=ITEM_FILL)
        for col in range(3, 16):
            self.cell(row, col, "", font=HEAD_FONT, fill_color=ITEM_FILL)
        self.cell(row, 16, row_data.get("notes") or "", font=SMALL_FONT,
                  align=LEFT_TOP, fill_color=ITEM_FILL)
        # new item: reset measurement / rate / material state
        self.qty_rows = []
        self.rate_rows = []
        self.material_rows = {}
        self.material_list = []
        self.total_materials = {}
        self.last_total_row = None

    def sub(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.cell(row, 1, "", font=BODY_FONT, align=CENTER, border=Border(left=THIN))
        self.cell(row, 2, row_data.get("label") or "", font=BOLD_FONT, align=LEFT_TOP,
                  border=Border(left=THIN, right=THIN))
        for col in range(3, 16):
            self.cell(row, col, "", font=BODY_FONT, border=Border(right=THIN))
        self.cell(row, 16, row_data.get("notes") or "", font=SMALL_FONT,
                  align=LEFT_TOP, border=Border(right=THIN))

    def measure(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        has_no = _filled(row_data.get("no"))
        has_l = _filled(row_data.get("l"))
        has_w = _filled(row_data.get("w"))
        has_h = _filled(row_data.get("h"))
        weight_font = BOLD_FONT if row_data.get("bold") else BODY_FONT

        label_align = LEFT
        if row_data.get("indent"):
            label_align = Alignment(horizontal="left", vertical="center", wrap_text=True,
                                    indent=2 * int(row_data["indent"]))
        self.cell(row, 1, "", font=BODY_FONT, align=CENTER)
        self.cell(row, 2, row_data.get("label") or "", font=weight_font, align=label_align)
        for col in (3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16):
            self.cell(row, col, "", font=BODY_FONT, align=CENTER)
        if has_no:
            self.cell(row, 3, row_data.get("no"), font=BODY_FONT, align=CENTER)
        if has_l:
            self.cell(row, 5, row_data.get("l"), font=BODY_FONT, align=RIGHT,
                      number_format=NUM if isinstance(row_data.get("l"), (int, float)) else None)
        if has_w:
            self.cell(row, 7, row_data.get("w"), font=BODY_FONT, align=RIGHT,
                      number_format=NUM if isinstance(row_data.get("w"), (int, float)) else None)
        if has_h:
            self.cell(row, 9, row_data.get("h"), font=BODY_FONT, align=RIGHT,
                      number_format=NUM if isinstance(row_data.get("h"), (int, float)) else None)
        if has_no and (has_l or has_w or has_h):
            self.cell(row, 4, "x", font=BODY_FONT, align=CENTER)
        if has_l and has_w:
            self.cell(row, 6, "x", font=BODY_FONT, align=CENTER)
        if has_w and has_h:
            self.cell(row, 8, "x", font=BODY_FONT, align=CENTER)
        self.cell(row, 10, "=", font=BODY_FONT, align=CENTER)

        # quantity - the dimensions present take part in the product so the
        # workbook keeps the reference formulas (=G30*E30*C30 ...).  Rows that
        # only carry a count (tiles, doors, fittings) keep their given quantity.
        dimension_flags = (has_l, has_w, has_h)
        cells = [letter for letter, flag in zip("CEGI", (has_no, has_l, has_w, has_h)) if flag]
        numeric = all(isinstance(row_data.get(key), (int, float))
                      for key, flag in zip(("no", "l", "w", "h"), (has_no, has_l, has_w, has_h))
                      if flag)
        usable = numeric and any(dimension_flags) and (len(cells) > 1 or has_l or has_w or has_h)
        if usable:
            formula = "=ROUND(" + "*".join(f"{letter}{row}" for letter in cells) + ",2)"
            self.cell(row, 11, formula, font=weight_font, align=RIGHT, number_format=NUM)
        elif _filled(row_data.get("qty")):
            self.cell(row, 11, row_data.get("qty"), font=weight_font, align=RIGHT,
                      number_format=NUM)
        else:
            self.cell(row, 11, "", font=weight_font, align=RIGHT, number_format=NUM)
        self.cell(row, 12, row_data.get("unit") or "", font=BODY_FONT, align=RIGHT)
        self.cell(row, 16, row_data.get("notes") or "", font=SMALL_FONT, align=NOTES_ALIGN)
        self.qty_rows.append(row)

    def total(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.cell(row, 1, "", font=TOTAL_FONT, border=Border(left=THIN))
        for col in range(2, 9):
            self.cell(row, col, "", font=TOTAL_FONT, border=Border(top=DOUBLE, bottom=THIN))
        self.cell(row, 9, "Total", font=TOTAL_FONT, align=RIGHT,
                  border=Border(top=DOUBLE, bottom=THIN, left=THIN))
        self.cell(row, 10, "=", font=TOTAL_FONT, align=CENTER,
                  border=Border(top=DOUBLE, bottom=THIN, left=THIN, right=THIN))
        measured = [qty_row for qty_row in self.qty_rows]
        if measured:
            first, last = measured[0], measured[-1]
            formula = (f"=ROUND(K{first},2)" if first == last
                       else f"=ROUND(SUM(K{first}:K{last}),2)")
            self.cell(row, 11, formula, font=TOTAL_FONT, align=RIGHT, number_format=NUM,
                      border=Border(top=DOUBLE, bottom=THIN, left=THIN, right=THIN))
        else:
            self.cell(row, 11, "", font=TOTAL_FONT, border=Border(top=DOUBLE, bottom=THIN))
        self.cell(row, 12, "", font=TOTAL_FONT, border=Border(top=DOUBLE, bottom=THIN))
        self.cell(row, 12, row_data.get("unit") or "", font=TOTAL_FONT, align=RIGHT,
                  border=Border(top=DOUBLE, bottom=THIN))
        self.cell(row, 14, "", font=TOTAL_FONT, border=Border(top=DOUBLE, bottom=THIN))
        self.cell(row, 15, "", font=TOTAL_FONT, border=Border(top=DOUBLE, bottom=THIN))
        self.cell(row, 16, "", font=TOTAL_FONT, border=Border(top=DOUBLE, bottom=THIN, right=THIN))
        for col in range(1, 17):
            self.sheet.cell(row=row, column=col).fill = _fill(TOTAL_FILL)
        self.last_total_row = row
        self.qty_rows = []

    def material(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.cell(row, 1, "", font=BODY_FONT, border=Border(left=THIN))
        self.cell(row, 2, row_data.get("label") or "", font=BODY_FONT, align=LEFT,
                  border=Border(left=THIN, right=THIN))
        for col in range(3, 16):
            self.cell(row, col, "", font=BODY_FONT, border=Border(right=THIN))
        self.cell(row, 11, row_data.get("qty"), font=BODY_FONT, align=RIGHT, number_format=NUM,
                  border=Border(left=THIN, right=THIN))
        self.cell(row, 12, row_data.get("unit") or "", font=BODY_FONT, align=RIGHT,
                  border=Border(left=THIN, right=THIN))
        self.cell(row, 16, row_data.get("notes") or "", font=SMALL_FONT, align=NOTES_ALIGN,
                  border=Border(right=THIN))
        self.material_rows[str(row_data.get("label") or "").strip().lower()] = row
        self.material_list.append(row)

    def mats(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.cell(row, 1, "", font=BOLD_FONT, fill_color=MATS_FILL)
        self.paint_row(row, fill_color=MATS_FILL)
        self.cell(row, 2, row_data.get("label") or "Total Materials ", font=BOLD_FONT,
                  align=LEFT, fill_color=MATS_FILL)
        self.cell(row, 16, row_data.get("notes") or "Total Materials ", font=SMALL_FONT,
                  align=LEFT_TOP, fill_color=MATS_FILL)

    def material_total(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.paint_row(row, fill_color=SUMMARY_FILL)
        self.cell(row, 2, row_data.get("label") or "", font=BOLD_FONT, align=LEFT,
                  fill_color=SUMMARY_FILL)
        self.cell(row, 11, row_data.get("qty"), font=BOLD_FONT, align=RIGHT, number_format=NUM,
                  fill_color=SUMMARY_FILL)
        self.cell(row, 12, row_data.get("unit") or "", font=BOLD_FONT, align=RIGHT,
                  fill_color=SUMMARY_FILL)
        label = str(row_data.get("label") or "").strip().lower()
        self.total_materials[label] = row
        self.material_rows[label] = row

    def rate(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        label = (row_data.get("label") or "").strip()
        self.cell(row, 1, "", font=BODY_FONT)
        self.cell(row, 2, "", font=BODY_FONT)
        self.cell(row, 3, "", font=BODY_FONT)
        for col in range(4, 9):
            self.cell(row, col, "", font=BODY_FONT)
        self.cell(row, 9, label, font=BOLD_FONT, align=RIGHT)
        self.cell(row, 11, "@", font=BOLD_FONT, align=CENTER)
        qty_row = self._quantity_row(label)
        self.cell(row, 12, f"=K{qty_row}" if qty_row else None, font=BODY_FONT, align=RIGHT,
                  number_format=NUM)
        self.cell(row, 13, row_data.get("rate"), font=BODY_FONT, align=RIGHT, number_format=NUM)
        self.cell(row, 14, "per" if row_data.get("per", True) else "", font=BODY_FONT,
                  align=CENTER)
        self.cell(row, 15, f"=ROUND(L{row}*M{row},2)", font=BOLD_FONT, align=RIGHT,
                  number_format=self.money_format)
        self.cell(row, 16, row_data.get("notes") or "", font=SMALL_FONT, align=NOTES_ALIGN)
        self.rate_rows.append(row)

    def cost(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.merge_cells(row, 2, 10)
        self.cell(row, 1, "", font=COST_FONT, fill_color=COST_FILL)
        self.cell(row, 2, row_data.get("label") or "Total Cost", font=COST_FONT, align=LEFT,
                  fill_color=COST_FILL)
        self.paint_row(row, fill_color=COST_FILL)
        self.cell(row, 2, row_data.get("label") or "Total Cost", font=COST_FONT, align=LEFT,
                  fill_color=COST_FILL)
        formula = ""
        if self.rate_rows:
            first, last = self.rate_rows[0], self.rate_rows[-1]
            formula = (f"=SUM(O{first}:O{last})" if last > first else f"=O{first}")
        self.cell(row, 15, formula or None, font=COST_FONT, align=RIGHT,
                  number_format=self.money_format, fill_color=COST_FILL)
        self.cell(row, 16, row_data.get("notes") or "", font=SMALL_FONT, align=NOTES_ALIGN,
                  fill_color=COST_FILL)
        self.cost_rows.append(row)
        # amounts consolidated by this cost row must not be summed twice
        self.rate_rows = []

    def part_total(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.merge_cells(row, 1, 11)
        self.cell(row, 1, row_data.get("label") or "", font=SUBTOTAL_FONT, align=RIGHT,
                  fill_color=SUBTOTAL_FILL)
        self.paint_row(row, fill_color=SUBTOTAL_FILL)
        self.sheet.row_dimensions[row].height = 22
        self.merge_cells(row, 1, 11)
        self.cell(row, 1, row_data.get("label") or "", font=SUBTOTAL_FONT, align=RIGHT,
                  fill_color=SUBTOTAL_FILL)
        formula = ""
        if len(self.cost_rows) == 1:
            formula = f"=O{self.cost_rows[0]}"
        elif self.cost_rows:
            # comma separated SUM keeps the desktop preview evaluator happy
            formula = "=SUM(" + ",".join(f"O{cost_row}" for cost_row in self.cost_rows) + ")"
        self.cell(row, 15, formula or None, font=SUBTOTAL_FONT, align=RIGHT,
                  number_format=self.money_format, fill_color=SUBTOTAL_FILL)
        for col in range(1, 17):
            self.sheet.cell(row=row, column=col).border = Border(
                top=MEDIUM, bottom=MEDIUM, left=THIN, right=THIN)

    def md(self, row_data: Dict[str, Any]) -> None:
        """Sub-description line: text merged over B:N (or A:N for level 1)."""
        row = self.next()
        indent = int(row_data.get("indent") or 0)
        start_col = 2 + indent
        for col in range(1, start_col):
            self.cell(row, col, "", font=BODY_FONT, border=Border(left=THIN))
        self.merge_cells(row, start_col, 14)
        alignment = Alignment(horizontal="left", vertical="center", wrap_text=True)
        self.cell(row, start_col, row_data.get("label") or "", font=BODY_FONT, align=alignment)
        for col in (15, 16):
            self.cell(row, col, "", font=SMALL_FONT, align=LEFT_TOP)
        self.sheet.row_dimensions[row].height = _row_height(row_data.get("label") or "", 100)

    def note(self, row_data: Dict[str, Any]) -> None:
        row = self.next()
        self.merge_cells(row, 1, 16)
        self.cell(row, 1, row_data.get("label") or "", font=BODY_FONT, align=LEFT,
                  border=None)

    def blank(self) -> None:
        self.next()

    # -- helpers -----------------------------------------------------------
    def _quantity_row(self, label: str) -> Optional[int]:
        key = label.strip().lower()
        candidates = [f"total {key}", key] if key else []
        lookups = (self.total_materials, self.material_rows)
        for name in candidates:
            for lookup in lookups:
                if name in lookup:
                    return lookup[name]
        if self.last_total_row:
            return self.last_total_row
        if self.material_list:
            return self.material_list[-1]
        return None


def _filled(value: Any) -> bool:
    return value not in (None, "")


def _row_height(text: str, width: int) -> Optional[float]:
    """Rough height for wrapped description cells."""
    if not text:
        return None
    newlines = text.count("\n")
    lines = max(newlines + 1, len(text) // max(width, 20) + 1)
    if lines <= 1:
        return None
    return min(15 * lines, 260)


def _dimension_value(value: Any) -> Any:
    """Keep numeric dimensions numeric (they feed the N() formulas)."""
    if isinstance(value, (int, float)):
        return value
    return value


# ---------------------------------------------------------------------------
# public API
# ---------------------------------------------------------------------------
def render_workbook(document: Dict[str, Any]) -> Workbook:
    """Render a report document (see report_engine.document) into a workbook."""
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = (document.get("sheet_title") or "Final report")[:31]
    sheet.sheet_view.showGridLines = False
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.sheet_properties.pageSetUpPr.fitToPage = True

    writer = _SheetWriter(sheet, document.get("currency") or "Tk")
    writer.setup_columns()
    writer.title_block(document)

    handlers = {
        "part": writer.part,
        "item": writer.item,
        "sub": writer.sub,
        "m": writer.measure,
        "t": writer.total,
        "mat": writer.material,
        "mats": writer.mats,
        "mat_total": writer.material_total,
        "rate": writer.rate,
        "cost": writer.cost,
        "part_total": writer.part_total,
        "md": writer.md,
        "note": writer.note,
        "blank": writer.blank,
    }
    for row_data in document.get("rows") or []:
        handler = handlers.get(row_data.get("k"))
        if handler:
            handler(row_data)

    workbook.properties.title = document.get("title") or "Approximate Cost Estimation Report"
    workbook.properties.creator = document.get("company") or "Onuman"
    workbook.properties.created = _dt.datetime.now()
    return workbook


def workbook_bytes(document: Dict[str, Any]) -> bytes:
    """Bytes of the rendered .xlsx workbook (for HttpResponse / tests)."""
    workbook = render_workbook(document)
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


__all__ = ["render_workbook", "workbook_bytes", "COLUMNS"]
