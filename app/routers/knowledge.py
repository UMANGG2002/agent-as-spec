"""Knowledge base endpoints -- the "where I add knowledge" part of the
configuration plane. One tenant's documents, plain keyword search (see
`app/knowledge/store.py`'s docstring for why that's the deliberate scope)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import get_identity
from app.auth.models import IdentityContext
from app.db import SessionLocal
from app.knowledge import store as knowledge_store
from app.knowledge.schemas import KnowledgeDocument, KnowledgeSearchResult

router = APIRouter(prefix="/knowledge", tags=["knowledge"])


async def _db() -> AsyncSession:
    async with SessionLocal() as session:
        yield session


class AddDocumentRequest(BaseModel):
    title: str
    content: str
    tags: list[str] = []


@router.post("/documents", response_model=KnowledgeDocument)
async def add_document(
    body: AddDocumentRequest, identity: IdentityContext = Depends(get_identity), session: AsyncSession = Depends(_db)
) -> KnowledgeDocument:
    doc = await knowledge_store.add_document(
        session, tenant_id=identity.tenant_id, title=body.title, content=body.content, tags=body.tags
    )
    await session.commit()
    from app.knowledge import capability as kb

    await kb.ensure(identity.tenant_id)  # agents can now search it as a tool
    return doc


@router.get("/documents", response_model=list[KnowledgeDocument])
async def list_documents(
    identity: IdentityContext = Depends(get_identity), session: AsyncSession = Depends(_db)
) -> list[KnowledgeDocument]:
    return await knowledge_store.list_for_tenant(session, identity.tenant_id)


@router.get("/search", response_model=list[KnowledgeSearchResult])
async def search_documents(
    q: str = "", identity: IdentityContext = Depends(get_identity), session: AsyncSession = Depends(_db)
) -> list[KnowledgeSearchResult]:
    return await knowledge_store.search(session, identity.tenant_id, q)


@router.post("/upload")
async def upload_file(
    file: UploadFile = File(..., description="PDF, DOCX, MD, TXT, HTML, CSV or JSON (max 15 MB)"),
    tags: str = Form("", description="Comma-separated tags, e.g. finance,policy"),
    title: str = Form("", description="Defaults to the file name"),
    identity: IdentityContext = Depends(get_identity), session: AsyncSession = Depends(_db),
) -> dict:
    """Add a PRD, product doc, finance policy, rate card... Its text is split
    into sections (by headings, then size) so agents retrieve the part that
    answers the question with `search_knowledge`."""
    from app.knowledge import capability as kb
    from app.knowledge import files

    name = (file.filename or "document").rsplit("/", 1)[-1][:120]
    data = await file.read(files.MAX_BYTES + 1)
    try:
        text = files.extract_text(name, data)
    except files.UnsupportedFile as exc:
        raise HTTPException(status_code=415 if "type" in str(exc) else 422, detail=str(exc)) from exc
    doc_title = (title.strip() or name.rsplit(".", 1)[0].replace("_", " ").replace("-", " ").strip())[:150]
    sections = files.split_sections(text, doc_title)
    if not sections:
        raise HTTPException(status_code=422, detail="no text found in this file (a scanned PDF needs OCR first)")
    tag_list = [t.strip().lower() for t in tags.split(",") if t.strip()][:10] + [f"file:{name}"]
    await knowledge_store.delete_documents(session, identity.tenant_id, tag=f"file:{name}")  # re-upload replaces
    ids = [(await knowledge_store.add_document(session, tenant_id=identity.tenant_id, title=t, content=c,
                                               tags=tag_list)).id for t, c in sections]
    await session.commit()
    await kb.ensure(identity.tenant_id)
    return {"file": name, "title": doc_title, "sections": len(ids), "characters": sum(len(c) for _, c in sections),
            "tags": tag_list, "document_ids": ids}


@router.delete("/documents/{doc_id}")
async def delete_document(doc_id: str, identity: IdentityContext = Depends(get_identity),
                          session: AsyncSession = Depends(_db)) -> dict:
    n = await knowledge_store.delete_documents(session, identity.tenant_id, doc_id=doc_id)
    await session.commit()
    if not n:
        raise HTTPException(status_code=404, detail="document not found")
    return {"deleted": n}


@router.delete("/files/{name}")
async def delete_file(name: str, identity: IdentityContext = Depends(get_identity),
                      session: AsyncSession = Depends(_db)) -> dict:
    """Remove every section of an uploaded file."""
    n = await knowledge_store.delete_documents(session, identity.tenant_id, tag=f"file:{name}")
    await session.commit()
    if not n:
        raise HTTPException(status_code=404, detail="file not found")
    return {"deleted": n}
