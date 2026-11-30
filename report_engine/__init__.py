"""Onuman final-report engine.

Generates the "Approximate Cost Estimation Report" workbook from the
normalised project quantities exposed by the Django backend.

    from report_engine import build_report, render_workbook

    document = build_report(request.data, project, company_name=company)
    workbook = render_workbook(document)
    response = HttpResponse(
        content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    workbook.save(response)
    response["Content-Disposition"] = 'attachment; filename="final-report.xlsx"'
    return response
"""

from report_engine.collect import (
    RCC_TYPE,
    collect_project,
    register_role,
    register_roles,
)
from report_engine.document import build_report, compute_report_data, compute_mix
from report_engine.workbook import render_workbook, workbook_bytes

__all__ = [
    "RCC_TYPE",
    "build_report",
    "collect_project",
    "compute_mix",
    "compute_report_data",
    "register_role",
    "register_roles",
    "render_workbook",
    "workbook_bytes",
]
