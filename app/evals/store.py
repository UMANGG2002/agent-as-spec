"""Persistence for eval sets, runs and per-case results (tenant-scoped, RLS)."""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Float, Integer, String, Text, select, update
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, session_scope
from app.evals.schemas import CaseResult, EvalRunReport, EvalSet, Regression, RunSummary

_JSON = JSON().with_variant(JSONB(), "postgresql")


def _now() -> datetime:
    return datetime.now(timezone.utc)


class EvalSetRow(Base):
    __tablename__ = "eval_sets"

    set_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), index=True)
    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(16), default="golden")
    version: Mapped[int] = mapped_column(Integer, default=1)
    data: Mapped[dict] = mapped_column(_JSON)  # the full EvalSet (cases included)
    spec_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)  # owning agent
    pinned_version: Mapped[int | None] = mapped_column(Integer, nullable=True)  # the version that gates
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)


class EvalSetVersionRow(Base):
    """Immutable snapshot of a dataset: one row per version, never updated."""

    __tablename__ = "eval_set_versions"

    set_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), index=True)
    n_cases: Mapped[int] = mapped_column(Integer, default=0)
    author: Mapped[str] = mapped_column(String(128), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    changes: Mapped[dict] = mapped_column(_JSON, default=dict)  # {added, removed, modified}: case ids
    data: Mapped[dict] = mapped_column(_JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class EvalRunRow(Base):
    __tablename__ = "eval_runs"

    run_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), index=True)
    set_id: Mapped[str] = mapped_column(String(64), index=True)
    trigger: Mapped[str] = mapped_column(String(24), default="manual")
    model: Mapped[str] = mapped_column(String(200), default="")
    judge: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(16), default="completed")
    is_baseline: Mapped[bool] = mapped_column(Boolean, default=False)
    pass_rate: Mapped[float] = mapped_column(Float, default=0.0)
    mean_score: Mapped[float] = mapped_column(Float, default=0.0)
    spec_versions: Mapped[dict] = mapped_column(_JSON, default=dict)
    set_version: Mapped[int] = mapped_column(Integer, default=0)
    summary: Mapped[dict] = mapped_column(_JSON, default=dict)
    regression: Mapped[dict | None] = mapped_column(_JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class EvalCaseResultRow(Base):
    __tablename__ = "eval_case_results"

    run_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    case_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), index=True)
    passed: Mapped[bool] = mapped_column(Boolean, default=False)
    score: Mapped[float] = mapped_column(Float, default=0.0)
    data: Mapped[dict] = mapped_column(_JSON)  # the full CaseResult (trace + metrics)


class EvalSampleRow(Base):
    """A real production invocation scored after the fact (online eval)."""

    __tablename__ = "eval_samples"

    sample_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    tenant_id: Mapped[str] = mapped_column(String(64), index=True)
    spec_id: Mapped[str] = mapped_column(String(64), index=True)
    session_id: Mapped[str] = mapped_column(String(64))
    invocation_id: Mapped[str] = mapped_column(String(64))
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    data: Mapped[dict] = mapped_column(_JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


# -- sets ------------------------------------------------------------------------------


def diff_cases(old: list[dict], new: list[dict]) -> dict:
    """Case ids added, removed and modified between two case lists."""
    a = {c["case_id"]: c for c in old}
    b = {c["case_id"]: c for c in new}
    return {"added": sorted(set(b) - set(a)), "removed": sorted(set(a) - set(b)),
            "modified": sorted(k for k in set(a) & set(b) if a[k] != b[k])}


async def save_set(eval_set: EvalSet, *, author: str = "", note: str = "") -> EvalSet:
    """Save the dataset and append an immutable version snapshot. Saving
    identical cases again does not create a new version."""
    async with session_scope(tenant_id=eval_set.tenant_id) as db:
        row = await db.get(EvalSetRow, eval_set.set_id)
        if row is not None and row.tenant_id != eval_set.tenant_id:
            # set_id is the primary key on its own: without this check a second
            # tenant saving a set with the same id overwrote the first tenant's
            # set (SQLite) or failed on the hidden row (Postgres with RLS).
            raise ValueError(f"eval set id '{eval_set.set_id}' is already taken; choose another id")
        if eval_set.spec_id is None and row is not None:
            eval_set.spec_id = row.spec_id
        new_cases = [c.model_dump(mode="json") for c in eval_set.cases]
        if row is None:
            eval_set.version = 1
            changes = diff_cases([], new_cases)
            db.add(EvalSetRow(set_id=eval_set.set_id, tenant_id=eval_set.tenant_id, name=eval_set.name,
                              kind=eval_set.kind, version=1, spec_id=eval_set.spec_id,
                              data=eval_set.model_dump(mode="json")))
        else:
            changes = diff_cases((row.data or {}).get("cases", []), new_cases)
            if not any(changes.values()) and row.name == eval_set.name:
                return EvalSet.model_validate(row.data)
            eval_set.version = row.version + 1
            row.name, row.kind, row.version, row.spec_id = eval_set.name, eval_set.kind, eval_set.version, eval_set.spec_id
            row.data, row.updated_at = eval_set.model_dump(mode="json"), _now()
        db.add(EvalSetVersionRow(set_id=eval_set.set_id, version=eval_set.version, tenant_id=eval_set.tenant_id,
                                 n_cases=len(new_cases), author=author, note=note, changes=changes,
                                 data=eval_set.model_dump(mode="json")))
    return eval_set


async def get_set(tenant_id: str, set_id: str, version: int | None = None) -> EvalSet | None:
    async with session_scope(tenant_id=tenant_id) as db:
        row = await db.get(EvalSetRow, set_id)
        if row is None or row.tenant_id != tenant_id:
            return None
        if version is None or version == row.version:
            return EvalSet.model_validate(row.data)
        v = await db.get(EvalSetVersionRow, (set_id, version))
    return EvalSet.model_validate(v.data) if v is not None else None


async def set_meta(tenant_id: str, set_id: str) -> dict | None:
    async with session_scope(tenant_id=tenant_id) as db:
        row = await db.get(EvalSetRow, set_id)
    if row is None or row.tenant_id != tenant_id:
        return None
    return {"set_id": row.set_id, "name": row.name, "kind": row.kind, "version": row.version,
            "spec_id": row.spec_id, "pinned_version": row.pinned_version,
            "n_cases": len((row.data or {}).get("cases", []))}


async def list_sets(tenant_id: str, spec_id: str | None = None) -> list[dict]:
    stmt = select(EvalSetRow).where(EvalSetRow.tenant_id == tenant_id)
    if spec_id:
        stmt = stmt.where(EvalSetRow.spec_id == spec_id)
    async with session_scope(tenant_id=tenant_id) as db:
        rows = (await db.execute(stmt.order_by(EvalSetRow.updated_at.desc()))).scalars().all()
    return [{"set_id": r.set_id, "name": r.name, "kind": r.kind, "version": r.version, "spec_id": r.spec_id,
             "pinned_version": r.pinned_version, "n_cases": len((r.data or {}).get("cases", []))} for r in rows]


async def list_versions(tenant_id: str, set_id: str) -> list[dict]:
    async with session_scope(tenant_id=tenant_id) as db:
        rows = (await db.execute(select(EvalSetVersionRow).where(
            EvalSetVersionRow.tenant_id == tenant_id, EvalSetVersionRow.set_id == set_id)
            .order_by(EvalSetVersionRow.version.desc()))).scalars().all()
        head = await db.get(EvalSetRow, set_id)
    out = [{"version": r.version, "n_cases": r.n_cases, "author": r.author, "note": r.note,
            "changes": r.changes or {}, "created_at": r.created_at.isoformat()} for r in rows]
    if head is not None and head.tenant_id == tenant_id and not any(v["version"] == head.version for v in out):
        # Sets saved before versioning existed: show their current state as a version.
        out.insert(0, {"version": head.version, "n_cases": len((head.data or {}).get("cases", [])), "author": "",
                       "note": "saved before version history was recorded", "changes": {},
                       "created_at": (head.updated_at or head.created_at).isoformat()})
    return out


async def pin_version(tenant_id: str, set_id: str, version: int | None) -> bool:
    async with session_scope(tenant_id=tenant_id) as db:
        row = await db.get(EvalSetRow, set_id)
        if row is None or row.tenant_id != tenant_id:
            return False
        if version is not None and version != row.version and await db.get(EvalSetVersionRow, (set_id, version)) is None:
            raise LookupError(f"version {version} not found")
        row.pinned_version = version
    return True


async def delete_set(tenant_id: str, set_id: str) -> bool:
    async with session_scope(tenant_id=tenant_id) as db:
        row = await db.get(EvalSetRow, set_id)
        if row is None or row.tenant_id != tenant_id:
            return False
        await db.delete(row)
        for v in (await db.execute(select(EvalSetVersionRow).where(EvalSetVersionRow.set_id == set_id,
                                                                   EvalSetVersionRow.tenant_id == tenant_id))).scalars():
            await db.delete(v)
    return True


# -- runs ------------------------------------------------------------------------------


async def save_run(report: EvalRunReport) -> None:
    async with session_scope(tenant_id=report.tenant_id) as db:
        db.add(EvalRunRow(
            run_id=report.run_id, tenant_id=report.tenant_id, set_id=report.set_id, trigger=report.trigger,
            model=report.model, judge=report.judge, status=report.status, pass_rate=report.summary.pass_rate,
            mean_score=report.summary.mean_score, spec_versions=report.spec_versions,
            set_version=report.set_version, summary=report.summary.model_dump(mode="json"),
            regression=report.regression.model_dump(mode="json") if report.regression else None))
        for r in report.results:
            db.add(EvalCaseResultRow(run_id=report.run_id, case_id=r.case_id, tenant_id=report.tenant_id,
                                     passed=r.passed, score=r.score, data=r.model_dump(mode="json")))


def _report(row: EvalRunRow, results: list[CaseResult]) -> EvalRunReport:
    return EvalRunReport(
        run_id=row.run_id, set_id=row.set_id, tenant_id=row.tenant_id, trigger=row.trigger, model=row.model,
        judge=row.judge, spec_versions=row.spec_versions or {}, set_version=row.set_version or 0, status=row.status,
        summary=RunSummary.model_validate(row.summary or {}), results=results,
        regression=Regression.model_validate(row.regression) if row.regression else None)


async def get_run(tenant_id: str, run_id: str, *, with_results: bool = True) -> EvalRunReport | None:
    async with session_scope(tenant_id=tenant_id) as db:
        row = await db.get(EvalRunRow, run_id)
        if row is None or row.tenant_id != tenant_id:
            return None
        results: list[CaseResult] = []
        if with_results:
            rows = (await db.execute(select(EvalCaseResultRow).where(EvalCaseResultRow.run_id == run_id)
                                     .order_by(EvalCaseResultRow.case_id))).scalars().all()
            results = [CaseResult.model_validate(r.data) for r in rows]
    return _report(row, results)


async def list_runs(tenant_id: str, set_id: str | None = None, limit: int = 30) -> list[dict]:
    stmt = select(EvalRunRow).where(EvalRunRow.tenant_id == tenant_id)
    if set_id:
        stmt = stmt.where(EvalRunRow.set_id == set_id)
    async with session_scope(tenant_id=tenant_id) as db:
        rows = (await db.execute(stmt.order_by(EvalRunRow.created_at.desc()).limit(min(limit, 200)))).scalars().all()
    return [{"run_id": r.run_id, "set_id": r.set_id, "trigger": r.trigger, "model": r.model, "judge": r.judge,
             "status": r.status, "is_baseline": r.is_baseline, "pass_rate": r.pass_rate,
             "mean_score": r.mean_score, "created_at": r.created_at.isoformat(), "set_version": r.set_version or 0,
             "n_cases": (r.summary or {}).get("n_cases", 0), "n_passed": (r.summary or {}).get("n_passed", 0),
             "regression_ok": (r.regression or {}).get("ok") if r.regression else None} for r in rows]


async def get_baseline(tenant_id: str, set_id: str) -> EvalRunReport | None:
    async with session_scope(tenant_id=tenant_id) as db:
        row = (await db.execute(select(EvalRunRow).where(
            EvalRunRow.tenant_id == tenant_id, EvalRunRow.set_id == set_id, EvalRunRow.is_baseline.is_(True))
            .order_by(EvalRunRow.created_at.desc()).limit(1))).scalars().first()
    return await get_run(tenant_id, row.run_id) if row else None


async def set_baseline(tenant_id: str, run_id: str) -> bool:
    async with session_scope(tenant_id=tenant_id) as db:
        row = await db.get(EvalRunRow, run_id)
        if row is None or row.tenant_id != tenant_id:
            return False
        await db.execute(update(EvalRunRow).where(EvalRunRow.tenant_id == tenant_id, EvalRunRow.set_id == row.set_id)
                         .values(is_baseline=False))
        row.is_baseline = True
    return True


async def case_health(tenant_id: str, set_id: str, runs: int = 10) -> dict:
    """Per case, pass/fail across the set's last `runs` runs (oldest first):
    flaky = both outcomes seen, broken = failing in every recent run."""
    async with session_scope(tenant_id=tenant_id) as db:
        run_rows = (await db.execute(select(EvalRunRow).where(EvalRunRow.tenant_id == tenant_id,
                                                              EvalRunRow.set_id == set_id)
                                     .order_by(EvalRunRow.created_at.desc()).limit(runs))).scalars().all()
        ids = [r.run_id for r in reversed(run_rows)]
        results = (await db.execute(select(EvalCaseResultRow.run_id, EvalCaseResultRow.case_id,
                                           EvalCaseResultRow.passed, EvalCaseResultRow.score)
                                    .where(EvalCaseResultRow.run_id.in_(ids)))).all() if ids else []
    by_case: dict[str, dict[str, tuple[bool, float]]] = {}
    for run_id, case_id, passed, score in results:
        by_case.setdefault(case_id, {})[run_id] = (passed, score)
    cases = []
    for cid, hist in by_case.items():
        seq = [hist.get(r) for r in ids]
        seen = [h for h in seq if h is not None]
        passes = sum(1 for h in seen if h[0])
        state = ("flaky" if 0 < passes < len(seen) else "passing" if passes == len(seen) else "failing")
        cases.append({"case_id": cid, "history": [None if h is None else h[0] for h in seq],
                      "pass_rate": round(passes / len(seen), 3) if seen else None, "state": state,
                      "last_score": seen[-1][1] if seen else None})
    order = {"failing": 0, "flaky": 1, "passing": 2}
    cases.sort(key=lambda c: (order[c["state"]], c["case_id"]))
    return {"runs": [{"run_id": r.run_id, "set_version": r.set_version or 0, "pass_rate": r.pass_rate,
                      "created_at": r.created_at.isoformat()} for r in reversed(run_rows)], "cases": cases}


# -- online samples --------------------------------------------------------------------


async def save_sample(row: EvalSampleRow) -> None:
    async with session_scope(tenant_id=row.tenant_id) as db:
        db.add(row)


async def list_samples(tenant_id: str, spec_id: str | None = None, limit: int = 100) -> list[EvalSampleRow]:
    stmt = select(EvalSampleRow).where(EvalSampleRow.tenant_id == tenant_id)
    if spec_id:
        stmt = stmt.where(EvalSampleRow.spec_id == spec_id)
    async with session_scope(tenant_id=tenant_id) as db:
        return list((await db.execute(stmt.order_by(EvalSampleRow.created_at.desc()).limit(limit))).scalars().all())
