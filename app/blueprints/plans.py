from __future__ import annotations

from datetime import date, datetime

from flask import Blueprint, abort, redirect, render_template, request, url_for
from flask_login import current_user
from sqlalchemy import or_
from sqlalchemy.orm import selectinload

from ..extensions import db
from ..models import Moment, Plan, PlanEntry, PlanTask
from ..permissions import admin_required
from ..services.i18n import get_current_language
from .main import attach_cross_post_plans, build_sidebar_context, queue_feed_media_previews

plans_bp = Blueprint("plans", __name__)

PLAN_STATUS_ORDER = ("active", "completed", "shelved")
PLAN_STATUS_SET = set(PLAN_STATUS_ORDER)


def normalize_plan_status(raw_value: str | None) -> str:
    value = (raw_value or "").strip().lower()
    return value if value in PLAN_STATUS_SET else "active"


def plan_status_label(status: str) -> str:
    is_chinese = get_current_language() == "zh"
    mapping = {
        "active": "进行中" if is_chinese else "Active",
        "completed": "已完成" if is_chinese else "Completed",
        "shelved": "已搁置" if is_chinese else "Shelved",
    }
    return mapping.get(status, status)


def get_plan_or_404(plan_id: int) -> Plan:
    return (
        Plan.query.options(
            selectinload(Plan.owner),
            selectinload(Plan.tasks),
            selectinload(Plan.entries).selectinload(PlanEntry.owner),
            selectinload(Plan.moments).selectinload(Moment.attachments),
            selectinload(Plan.moments).selectinload(Moment.category),
            selectinload(Plan.moments).selectinload(Moment.categories),
            selectinload(Plan.moments).selectinload(Moment.author),
        )
        .filter(Plan.id == plan_id)
        .first_or_404()
    )


def build_plan_groups(plans: list[Plan]) -> list[dict[str, object]]:
    groups: list[dict[str, object]] = []
    for status in PLAN_STATUS_ORDER:
        bucket = [plan for plan in plans if plan.status == status]
        groups.append(
            {
                "status": status,
                "label": plan_status_label(status),
                "plans": bucket,
            }
        )
    return groups


def build_plan_counts(plans: list[Plan]) -> dict[str, int]:
    return {
        "total": len(plans),
        "active": sum(1 for plan in plans if plan.status == "active"),
        "completed": sum(1 for plan in plans if plan.status == "completed"),
        "shelved": sum(1 for plan in plans if plan.status == "shelved"),
    }


def plan_query(search_query: str):
    query = Plan.query.options(
        selectinload(Plan.owner),
        selectinload(Plan.tasks),
        selectinload(Plan.entries),
    )
    if search_query:
        pattern = f"%{search_query}%"
        query = query.filter(
            or_(
                Plan.title.ilike(pattern),
                Plan.description.ilike(pattern),
                Plan.tasks.any(PlanTask.content.ilike(pattern)),
                Plan.entries.any(PlanEntry.content.ilike(pattern)),
            )
        )
    return query.order_by(Plan.updated_at.desc(), Plan.created_at.desc())


def plan_timeline_items(plan: Plan) -> list[dict[str, object]]:
    items: list[dict[str, object]] = []
    for entry in plan.entries:
        items.append(
            {
                "kind": "entry",
                "id": entry.id,
                "created_at": entry.created_at,
                "entry": entry,
            }
        )

    for moment in plan.moments:
        items.append(
            {
                "kind": "moment",
                "id": moment.id,
                "created_at": moment.created_at,
                "moment": moment,
            }
        )

    items.sort(
        key=lambda item: (item["created_at"], item["kind"] == "moment", item["id"]),
        reverse=True,
    )
    return items


@plans_bp.route("/plans")
def index():
    search_query = (request.args.get("q") or "").strip()
    plans = plan_query(search_query).all()
    title = "计划" if get_current_language() == "zh" else "Plans"
    context = build_sidebar_context(
        active_nav="plans",
        search_query=search_query,
        search_action="plans.index",
    )
    return render_template(
        "plans.html",
        title=title,
        plans=plans,
        plan_groups=build_plan_groups(plans),
        plan_counts=build_plan_counts(plans),
        plan_status_label=plan_status_label,
        result_count=len(plans),
        **context,
    )


@plans_bp.route("/plans", methods=["POST"])
@admin_required
def create_plan():
    title = (request.form.get("title") or "").strip()
    if not title:
        return redirect(url_for("plans.index"))

    due_date = request.form.get("due_date", type=lambda value: value)
    parsed_due_date = None
    if due_date:
        try:
            parsed_due_date = date.fromisoformat(due_date)
        except ValueError:
            parsed_due_date = None

    plan = Plan(
        title=title,
        description=(request.form.get("description") or "").strip() or None,
        due_date=parsed_due_date,
        status="active",
        owner_id=current_user.id,
    )
    db.session.add(plan)
    db.session.commit()
    return redirect(url_for("plans.detail", plan_id=plan.id))


@plans_bp.route("/plans/<int:plan_id>")
def detail(plan_id: int):
    plan = get_plan_or_404(plan_id)
    queue_feed_media_previews(plan.moments)
    if current_user.is_authenticated and current_user.is_admin:
        attach_cross_post_plans(plan.moments)
    context = build_sidebar_context(active_nav="plans", search_action="plans.index")
    return render_template(
        "plan_detail.html",
        title=plan.title,
        plan=plan,
        timeline_items=plan_timeline_items(plan),
        plan_status_label=plan_status_label,
        **context,
    )


@plans_bp.route("/plans/<int:plan_id>/edit", methods=["POST"])
@admin_required
def update_plan(plan_id: int):
    plan = get_plan_or_404(plan_id)
    title = (request.form.get("title") or "").strip()
    if title:
        plan.title = title
    plan.description = (request.form.get("description") or "").strip() or None
    due_date = (request.form.get("due_date") or "").strip()
    if due_date:
        try:
            plan.due_date = date.fromisoformat(due_date)
        except ValueError:
            plan.due_date = None
    else:
        plan.due_date = None
    status = normalize_plan_status(request.form.get("status"))
    plan.status = status
    plan.completed_at = datetime.utcnow() if status == "completed" else None
    db.session.commit()
    return redirect(url_for("plans.detail", plan_id=plan.id))


@plans_bp.route("/plans/<int:plan_id>/tasks", methods=["POST"])
@admin_required
def create_plan_task(plan_id: int):
    plan = get_plan_or_404(plan_id)
    content = (request.form.get("content") or "").strip()
    if not content:
        return redirect(url_for("plans.detail", plan_id=plan.id))

    next_position = len(plan.tasks)
    task = PlanTask(
        plan_id=plan.id,
        content=content,
        position=next_position,
    )
    db.session.add(task)
    db.session.commit()
    return redirect(url_for("plans.detail", plan_id=plan.id))


@plans_bp.route("/plans/<int:plan_id>/entries", methods=["POST"])
@admin_required
def create_plan_entry(plan_id: int):
    plan = get_plan_or_404(plan_id)
    content = (request.form.get("content") or "").strip()
    if not content:
        return redirect(url_for("plans.detail", plan_id=plan.id))

    entry = PlanEntry(
        plan_id=plan.id,
        owner_id=current_user.id,
        entry_type="note",
        content=content,
    )
    db.session.add(entry)
    db.session.commit()
    return redirect(url_for("plans.detail", plan_id=plan.id))
