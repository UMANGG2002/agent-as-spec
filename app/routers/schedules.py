"""Scheduled messages to agents.

    GET    /v1/schedules                   this tenant's schedules
    POST   /v1/schedules                   {spec_id, text, run_at, repeat?, interval_minutes?, timezone?, title?}
    POST   /v1/schedules/{id}/pause | resume | run-now
    DELETE /v1/schedules/{id}

`spec_id` is an approved agent or `spec_test_agent` (the router). Each
firing posts `text` into the schedule's own conversation, so a recurring
schedule keeps its context ("compare with yesterday's queue").
"""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

from app.auth.deps import get_identity
from app.auth.models import IdentityContext
from app.scheduling import service

router = APIRouter(prefix="/v1/schedules", tags=["schedules"])


class ScheduleBody(BaseModel):
    spec_id: str = Field(min_length=1, max_length=64)
    text: str = Field(min_length=1, max_length=8000)
    run_at: datetime
    repeat: str = "none"
    interval_minutes: int | None = Field(default=None, ge=5, le=10_080)
    timezone: str = "UTC"
    title: str = Field(default="", max_length=200)


@router.get("/cron-tick", include_in_schema=False)
async def cron_tick(authorization: str = Header(default="")) -> dict:
    """Fire due schedules from an external clock (Vercel Cron, or any pinger)
    on hosts with no long-running scheduler loop. Needs CRON_SECRET."""
    import hmac

    from app.config import settings

    if not settings.cron_secret:
        raise HTTPException(status_code=404, detail="not found")
    if not hmac.compare_digest(authorization.encode(), f"Bearer {settings.cron_secret}".encode()):
        raise HTTPException(status_code=401, detail="unauthorized")
    return {"fired": await service.tick()}


@router.get("")
async def list_schedules(identity: IdentityContext = Depends(get_identity)):
    return await service.list_for(identity.tenant_id)


@router.post("", status_code=201)
async def create_schedule(body: ScheduleBody, identity: IdentityContext = Depends(get_identity)):
    from app.sessions.agent_cache import ROUTER_ID
    from app.specs import store as specs_store

    if body.spec_id != ROUTER_ID:
        status = await specs_store.get_status(body.spec_id, tenant_id=identity.tenant_id)
        if status is None:
            raise HTTPException(404, "agent spec not found")
    run_at = body.run_at
    if run_at.tzinfo is None:
        from app.scheduling.service import _zone

        run_at = run_at.replace(tzinfo=_zone(body.timezone))
    try:
        return await service.create(identity, spec_id=body.spec_id, text=body.text, run_at=run_at,
                                    repeat=body.repeat, interval_minutes=body.interval_minutes,
                                    tz=body.timezone, title=body.title)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/{schedule_id}/{action}")
async def act(schedule_id: str, action: str, identity: IdentityContext = Depends(get_identity)):
    if action == "run-now":
        out = await service.run_now(identity.tenant_id, schedule_id)
    elif action in ("pause", "resume"):
        out = await service.set_status(identity.tenant_id, schedule_id, "paused" if action == "pause" else "active")
    else:
        raise HTTPException(404, "unknown action")
    if out is None:
        raise HTTPException(404, "schedule not found")
    return out


@router.delete("/{schedule_id}", status_code=204)
async def remove(schedule_id: str, identity: IdentityContext = Depends(get_identity)):
    if not await service.delete(identity.tenant_id, schedule_id):
        raise HTTPException(404, "schedule not found")
