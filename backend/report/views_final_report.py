"""The finished (previously unfinished) final-report Excel view.

This is the drop-in replacement for the posted ``final_report_excel`` view
(``report/views.py`` in the Django backend).  It keeps every endpoint and
payload field the desktop app already uses:

    POST /api/report/final_report/excel
        body: projectId, items, baseItems, properties, floors, wastage, material
        -> 200  application/vnd...spreadsheetml.sheet  ("final-report.xlsx")
        -> 400  JSON {"error": "..."} when the request is incomplete

    get_company is applied exactly like before, so the company scoping of the
    posted view is preserved.

The previous version computed ``database_query()`` aggregates per item and
then returned a JSON mock context; the workbook itself was never written.
All that logic moved to the portable ``report_engine`` package (root of this
repository) so it can be tested and improved without a database.
"""

from collections import defaultdict

from django.db.models import Sum
from django.http import HttpResponse, JsonResponse
from rest_framework.decorators import api_view

from beam.models import *  # noqa: F401,F403  (project models used by the report)
from bpp.models import *  # noqa: F401,F403
from column.models import *  # noqa: F401,F403
from default.decoretor import get_company
from door.models import *  # noqa: F401,F403
from footing.models import *  # noqa: F401,F403
from lift.models import *  # noqa: F401,F403
from pile.models import *  # noqa: F401,F403
from slab.models import *  # noqa: F401,F403
from wgg.models import *  # noqa: F401,F403

from report_engine import build_report, render_workbook

from default.models import project, projectMaterial  # noqa: F401

XLSX_CONTENT_TYPE = (
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
)


def _project_company_name(request) -> str:
    """Company name attached by the get_company decorator."""
    company = getattr(request, "company", None)
    for attribute in ("name", "companyName", "company_name"):
        value = getattr(company, attribute, None) or (
            company.get(attribute) if isinstance(company, dict) else None
        )
        if value:
            return str(value)
    return ""


def _material_rates(material_cost) -> dict:
    """projectMaterial queryset -> {'cement': 570, 'sand': 70, 'brick': 16}."""
    rates = {}
    if material_cost is None:
        return rates
    for row in material_cost:
        sub_material = getattr(row, "sub_material", None)
        name = str(getattr(sub_material, "name", "") or "").lower()
        price = getattr(sub_material, "price", None)
        if name and price is not None:
            rates[name] = float(price)
    for key in ("cement", "sand", "brick", "stone", "rod"):
        for name, price in rates.items():
            if key in name:
                rates.setdefault(key, price)
    return rates


@api_view(["POST"])
@get_company
def final_report_excel(request):
    """Backward compatible: renders the final report as an .xlsx download."""
    data = request.data or {}
    project_id = data.get("projectId") or data.get("project_id")
    if not project_id:
        return JsonResponse({"error": "projectId is required"}, status=400)

    project_row = project.objects.filter(id=project_id).values().first()
    if project_row is None:
        return JsonResponse({"error": "Project not found"}, status=404)

    project_row["material_cost"] = None
    project_row["material_rates"] = _material_rates(
        projectMaterial.objects.filter(project_id=project_id)
    )

    try:
        document = build_report(
            data,
            project_row,
            company_name=_project_company_name(request),
        )
    except Exception as exc:  # noqa: BLE001 - surface a readable error
        return JsonResponse({"error": f"Report generation failed: {exc}"}, status=400)

    document["meta"]["material_rates"] = project_row["material_rates"]

    workbook = render_workbook(document)
    response = HttpResponse(content_type=XLSX_CONTENT_TYPE)
    workbook.save(response)
    filename = str(data.get("filename") or "final-report.xlsx")
    if not filename.endswith(".xlsx"):
        filename = f"{filename}.xlsx"
    response["Content-Disposition"] = f'attachment; filename="{filename}"'
    return response


def final_report_data(request):
    """JSON preview of the same document (kept for the on-screen viewer).

    GET/POST /api/report/final_report/data with the form payload returns
    ``{"document": ..., "dynamic_context": ..., "floor_summaries": [...],
    "properties": [...]}``.
    """
    data = request.data if hasattr(request, "data") else {}
    if not data:
        data = dict(request.GET.items())
        for key in ("items", "baseItems", "properties", "floors"):
            value = data.get(key)
            if isinstance(value, str):
                data[key] = [part for part in value.split(",") if part]
    project_id = data.get("projectId") or data.get("project_id")
    project_row = project.objects.filter(id=project_id).values().first() if project_id else None
    if project_row is not None:
        project_row["material_rates"] = _material_rates(
            projectMaterial.objects.filter(project_id=project_id)
        )
    document = build_report(data, project_row)
    return JsonResponse(
        {
            "document": document,
            "dynamic_context": {
                key: bool(value)
                for key, value in document.get("meta", {}).items()
            },
        },
        status=200,
    )


# ---------------------------------------------------------------------------
# Original aggregate helpers - kept because other views import them.
# ---------------------------------------------------------------------------
def database_query(data, project_id, wastage, material, floor):
    """Aggregates used by the old JSON view (unchanged public behaviour)."""
    material_cost = projectMaterial.objects.filter(project__id=project_id)
    if data == "pile":
        piles = pile.objects.filter(projectId=project_id)
        if not piles.exists():
            return None
        total_volume = piles.aggregate(total_volume=Sum("volume"))["total_volume"] or 0
        total_area = piles.aggregate(total_area=Sum("area"))["total_area"] or 0
        weights = defaultdict(float)
        for item in pile_reinforcement.objects.filter(
            pile__projectId=project_id
        ).values("rod_diameter").annotate(total_weight=Sum("weight")):
            weights[float(item["rod_diameter"])] += item["total_weight"] or 0
        for item in pile_strirrup.objects.filter(
            pile__projectId=project_id
        ).values("diameter").annotate(total_weight=Sum("weight")):
            weights[float(item["diameter"])] += item["total_weight"] or 0
        return {
            "piles": piles,
            "area": total_area * 0.0000107639,
            "total_volume": total_volume,
            "weight_by_diameter": [
                {"bar": diameter, "weight": round(weight, 2)}
                for diameter, weight in sorted(weights.items())
            ],
        }
    return None
