from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Lock

from flask import current_app

from ..extensions import db
from ..models import Attachment
from .image_previews import ensure_attachment_image_preview
from .video_previews import ensure_attachment_video_preview

_preview_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="moments-preview")
_attachment_jobs_lock = Lock()
_attachment_jobs_in_progress: set[int] = set()


def queue_attachment_preview_generation(attachment_ids: list[int] | tuple[int, ...]) -> None:
    normalized_ids = [int(attachment_id) for attachment_id in attachment_ids if attachment_id]
    if not normalized_ids:
        return

    app = current_app._get_current_object()

    if app.config.get("TESTING"):
        _process_attachment_ids_inline(normalized_ids, app.config["UPLOAD_FOLDER"])
        return

    unique_ids = _claim_attachment_job_ids(normalized_ids)
    if not unique_ids:
        return

    _preview_executor.submit(_process_attachment_ids, app, unique_ids)


def _claim_attachment_job_ids(attachment_ids: list[int]) -> list[int]:
    claimed_ids: list[int] = []
    with _attachment_jobs_lock:
        for attachment_id in attachment_ids:
            if attachment_id in _attachment_jobs_in_progress:
                continue
            _attachment_jobs_in_progress.add(attachment_id)
            claimed_ids.append(attachment_id)
    return claimed_ids


def _release_attachment_job_ids(attachment_ids: list[int]) -> None:
    with _attachment_jobs_lock:
        for attachment_id in attachment_ids:
            _attachment_jobs_in_progress.discard(attachment_id)


def _process_attachment_ids(app, attachment_ids: list[int]) -> None:
    try:
        with app.app_context():
            _process_attachment_ids_inline(attachment_ids, app.config["UPLOAD_FOLDER"])
    except Exception:
        app.logger.exception("Attachment preview generation failed for %s", attachment_ids)
        db.session.rollback()
    finally:
        db.session.remove()
        _release_attachment_job_ids(attachment_ids)


def _process_attachment_ids_inline(attachment_ids: list[int], upload_root: str) -> None:
    for attachment_id in attachment_ids:
        attachment = db.session.get(Attachment, attachment_id)
        if attachment is None:
            continue

        ensure_attachment_image_preview(attachment, upload_root)
        ensure_attachment_video_preview(attachment, upload_root)

    if db.session.new or db.session.dirty or db.session.deleted:
        db.session.commit()
    else:
        db.session.rollback()
