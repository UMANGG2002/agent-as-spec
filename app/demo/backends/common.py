"""Shared helpers. Data lives in memory, so a restart resets it."""

from __future__ import annotations

import itertools

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

_counter = itertools.count(1001)
NOT_FOUND = {404: {"description": "No record exists with that id."}}
CONFLICT = {**NOT_FOUND, 409: {"description": "The record is not in a state that allows this action."}}


class Receipt(BaseModel):
    """Confirmation returned by every action that changes data."""

    reference: str = Field(description="Unique reference for this action", examples=["REF-1001"])
    status: str = Field(description="Resulting state", examples=["confirmed"])
    message: str = Field(description="Human readable summary of what happened")


def receipt(status: str, message: str) -> Receipt:
    return Receipt(reference=f"REF-{next(_counter)}", status=status, message=message)


def find(rows: list, key: str, value: str):
    for row in rows:
        if str(getattr(row, key)).lower() == value.lower():
            return row
    raise HTTPException(404, f"No record with {key} '{value}'")


def api(title: str, description: str, tags: dict[str, str]) -> FastAPI:
    return FastAPI(title=title, description=description, version="1.0.0",
                   openapi_tags=[{"name": n, "description": d} for n, d in tags.items()])
