"""Create schedules and fire the due ones.

`tick()` is safe to run from every API replica at once: each due row is
claimed with a compare-and-set on its `next_run_at` (UPDATE ... WHERE
next_run_at = <the value we read>), so exactly one replica wins a firing.
The message carries an Idempotency-Key derived from the schedule and the
slot, so even a retry after a crash can't send the same firing twice.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import select, update

from app.auth.models import IdentityContext
from app.core.ids import new_id
from app.db import session_scope, system_session
from app.scheduling.models import ScheduleRow

logger = logging.getLogger(__name__)
REPEATS = ("none", "hourly", "daily", "weekdays", "weekly", "interval")


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value


def _zone(name: str):
    try:
        return ZoneInfo(name)
    except Exception:  # noqa: BLE001
        return timezone.utc


def next_after(row: ScheduleRow, after: datetime) -> datetime | None:
    """The first slot strictly after `after` (missed slots are skipped, not
    replayed in a burst after downtime)."""
    current = _aware(row.next_run_at)
    if row.repeat == "none":
        return None
    if row.repeat == "interval":
        step = timedelta(minutes=max(row.interval_minutes or 60, 5))
    else:
        step = {"hourly": timedelta(hours=1), "weekly": timedelta(weeks=1)}.get(row.repeat, timedelta(days=1))
    zone = _zone(row.timezone)
    candidate = current
    for _ in range(10_000):
        if row.repeat in ("daily", "weekdays", "weekly"):
            # Step in local time so "09:00" stays 09:00 across DST changes.
            local = candidate.astimezone(zone)
            candidate = (local.replace(tzinfo=None) + step).replace(tzinfo=zone).astimezone(timezone.utc)
        else:
            candidate = candidate + step
        if candidate > after and (row.repeat != "weekdays" or candidate.astimezone(zone).weekday() < 5):
            return candidate
    return None


def to_dict(row: ScheduleRow) -> dict:
    return {k: (_aware(getattr(row, k)).isoformat() if isinstance(getattr(row, k), datetime) else getattr(row, k))
            for k in ("id", "spec_id", "title", "text", "repeat", "interval_minutes", "timezone", "status",
                      "next_run_at", "session_id", "last_run_at", "last_invocation_id", "last_error", "runs",
                      "created_at", "user_id")}


async def create(identity: IdentityContext, *, spec_id: str, text: str, run_at: datetime, repeat: str = "none",
                 interval_minutes: int | None = None, tz: str = "UTC", title: str = "") -> dict:
    if repeat not in REPEATS:
        raise ValueError(f"repeat must be one of {REPEATS}")
    run_at = _aware(run_at)
    row = ScheduleRow(id=new_id("sch"), tenant_id=identity.tenant_id, user_id=identity.user_id,
                      scopes=list(identity.scopes), spec_id=spec_id, title=title or text[:60], text=text,
                      repeat=repeat, interval_minutes=interval_minutes, timezone=tz, status="active",
                      next_run_at=run_at)
    async with session_scope(tenant_id=identity.tenant_id) as session:
        session.add(row)
        from app.core import audit

        audit.record(session, tenant_id=identity.tenant_id, actor=identity.user_id, action="schedule.create",
                     resource_type="schedule", resource_id=row.id,
                     details={"spec_id": spec_id, "repeat": repeat, "run_at": run_at.isoformat()})
    return to_dict(row)


async def list_for(tenant_id: str) -> list[dict]:
    async with session_scope(tenant_id=tenant_id) as session:
        rows = (await session.execute(select(ScheduleRow).where(ScheduleRow.tenant_id == tenant_id)
                                      .order_by(ScheduleRow.next_run_at))).scalars().all()
        return [to_dict(r) for r in rows]


async def set_status(tenant_id: str, schedule_id: str, status: str) -> dict | None:
    async with session_scope(tenant_id=tenant_id) as session:
        row = await session.get(ScheduleRow, schedule_id)
        if row is None or row.tenant_id != tenant_id:
            return None
        if status == "active" and _aware(row.next_run_at) < datetime.now(timezone.utc) and row.repeat != "none":
            row.next_run_at = next_after(row, datetime.now(timezone.utc)) or row.next_run_at
        row.status = status
        return to_dict(row)


async def delete(tenant_id: str, schedule_id: str) -> bool:
    async with session_scope(tenant_id=tenant_id) as session:
        row = await session.get(ScheduleRow, schedule_id)
        if row is None or row.tenant_id != tenant_id:
            return False
        await session.delete(row)
        return True


async def run_now(tenant_id: str, schedule_id: str) -> dict | None:
    async with session_scope(tenant_id=tenant_id) as session:
        row = await session.get(ScheduleRow, schedule_id)
        if row is None or row.tenant_id != tenant_id:
            return None
        snapshot = ScheduleRow(**{c.name: getattr(row, c.name) for c in ScheduleRow.__table__.columns})
    return await _fire(snapshot, slot=datetime.now(timezone.utc), manual=True)


async def tick(*, limit: int = 100) -> int:
    """Fire every due schedule once. Returns how many fired."""
    now = datetime.now(timezone.utc)
    async with system_session() as session:
        due = (await session.execute(
            select(ScheduleRow).where(ScheduleRow.status == "active", ScheduleRow.next_run_at <= now)
            .order_by(ScheduleRow.next_run_at).limit(limit))).scalars().all()
        due = [ScheduleRow(**{c.name: getattr(r, c.name) for c in ScheduleRow.__table__.columns}) for r in due]
    fired = 0
    for row in due:
        slot = _aware(row.next_run_at)
        following = next_after(row, now)
        async with system_session() as session:
            claimed = await session.execute(
                update(ScheduleRow)
                .where(ScheduleRow.id == row.id, ScheduleRow.next_run_at == row.next_run_at,
                       ScheduleRow.status == "active")
                .values(next_run_at=following or row.next_run_at, status="active" if following else "done",
                        last_run_at=now, runs=ScheduleRow.runs + 1))
        if claimed.rowcount != 1:
            continue  # another replica took this firing
        await _fire(row, slot=slot)
        fired += 1
    return fired


async def _fire(row: ScheduleRow, *, slot: datetime, manual: bool = False) -> dict:
    from app.sessions import manager

    identity = IdentityContext(tenant_id=row.tenant_id, brand_id="default", user_id=row.user_id,
                               scopes=tuple(row.scopes or ()), act_chain=(f"schedule:{row.id}",))
    session_id, invocation_id, error = row.session_id, None, None
    try:
        if not session_id:
            session_id = (await manager.create_session(identity, row.spec_id))["session_id"]
        key = f"schedule:{row.id}:{'manual:' + new_id('r') if manual else int(slot.timestamp())}"
        result = await manager.send_message(identity, session_id, text=row.text, confirmations=[],
                                            stream_tokens=False, idempotency_key=key)
        invocation_id = result.get("invocation_id")
    except Exception as exc:  # noqa: BLE001 - recorded on the schedule, never crashes the loop
        error = getattr(exc, "detail", None) or str(exc)
        logger.warning("schedule %s failed: %s", row.id, error)
    async with session_scope(tenant_id=row.tenant_id) as session:
        current = await session.get(ScheduleRow, row.id)
        if current is not None:
            current.session_id = session_id
            current.last_invocation_id = invocation_id
            current.last_error = error
            if manual:
                current.last_run_at = datetime.now(timezone.utc)
                current.runs = (current.runs or 0) + 1
    return {"schedule_id": row.id, "session_id": session_id, "invocation_id": invocation_id, "error": error}


async def loop(interval: float) -> None:
    import asyncio

    while True:
        await asyncio.sleep(interval)
        try:
            await tick()
        except Exception:  # noqa: BLE001
            logger.exception("scheduler tick failed")
