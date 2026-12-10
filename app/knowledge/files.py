"""Turn an uploaded file (PRD, product docs, finance policy, rate card...)
into searchable knowledge: extract the text, then split it into sections so
retrieval returns the part that answers the question, not a 40-page blob.

Supported: PDF, Word (.docx), Markdown, plain text, HTML, CSV, JSON.
No OCR: a scanned PDF without a text layer yields nothing (reported as such).
"""

from __future__ import annotations

import csv
import html
import io
import json
import re
import zipfile

MAX_BYTES = 15 * 1024 * 1024
MAX_SECTIONS = 300
SECTION_CHARS = 2400
TYPES = {".pdf": "pdf", ".docx": "docx", ".md": "md", ".markdown": "md", ".txt": "txt", ".text": "txt",
         ".html": "html", ".htm": "html", ".csv": "csv", ".json": "json"}


class UnsupportedFile(ValueError):
    pass


def kind_of(filename: str) -> str:
    ext = ("." + filename.rsplit(".", 1)[-1].lower()) if "." in filename else ""
    if ext not in TYPES:
        raise UnsupportedFile(f"unsupported file type {ext or '(none)'}: use PDF, DOCX, MD, TXT, HTML, CSV or JSON")
    return TYPES[ext]


def extract_text(filename: str, data: bytes) -> str:
    kind = kind_of(filename)
    if len(data) > MAX_BYTES:
        raise UnsupportedFile(f"file is larger than {MAX_BYTES // (1024 * 1024)} MB")
    if kind == "pdf":
        from pypdf import PdfReader

        try:
            reader = PdfReader(io.BytesIO(data))
            return "\n\n".join((page.extract_text() or "").strip() for page in reader.pages)
        except Exception as exc:  # noqa: BLE001
            raise UnsupportedFile(f"could not read the PDF: {exc}") from exc
    if kind == "docx":
        return _docx_text(data)
    text = data.decode("utf-8", errors="replace").lstrip("﻿")
    if kind == "html":
        text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", text)
        text = re.sub(r"(?i)<h([1-3])[^>]*>", lambda m: "\n" + "#" * int(m.group(1)) + " ", text)
        text = re.sub(r"(?i)<(br|/p|/div|/li|/tr|/h[1-6])[^>]*>", "\n", text)
        text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    elif kind == "json":
        try:
            text = json.dumps(json.loads(text), indent=1, ensure_ascii=False)
        except ValueError:
            pass
    elif kind == "csv":
        rows = list(csv.reader(io.StringIO(text)))
        if rows:
            header, out = rows[0], []
            for i in range(1, len(rows), 25):  # every chunk repeats the header, so each part stands alone
                out.append(f"## Rows {i}-{min(i + 24, len(rows) - 1)}")
                out += [", ".join(f"{h}: {v}" for h, v in zip(header, r) if v) for r in rows[i:i + 25]]
            text = "\n".join(out) or ", ".join(header)
    return text


def _docx_text(data: bytes) -> str:
    try:
        xml = zipfile.ZipFile(io.BytesIO(data)).read("word/document.xml").decode("utf-8", errors="replace")
    except (zipfile.BadZipFile, KeyError) as exc:
        raise UnsupportedFile("not a valid .docx file") from exc
    lines = []
    for para in re.findall(r"(?s)<w:p[ >].*?</w:p>", xml):
        text = "".join(re.findall(r"(?s)<w:t(?: [^>]*)?>(.*?)</w:t>", para))
        if not text.strip():
            continue
        level = re.search(r'<w:pStyle w:val="(?:Heading|Title)(\d?)"', para)
        prefix = "#" * min(3, int(level.group(1) or 1)) + " " if level else ""
        lines.append(prefix + html.unescape(text))
    return "\n".join(lines)


_HEADING = re.compile(r"^(#{1,3})\s+(.+)$|^((?:\d+(?:\.\d+)*\.?|[A-Z][A-Z &/-]{3,60})\s{0,3}[A-Z][^.!?]{0,70})$")


def split_sections(text: str, title: str) -> list[tuple[str, str]]:
    """[(section title, content)], headings kept as titles, long sections cut at paragraph breaks."""
    text = re.sub(r"[ \t]+", " ", text).replace("\r", "")
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        return []
    sections: list[tuple[str, list[str]]] = [(title, [])]
    lines = text.split("\n")
    prev = ""
    for i, line in enumerate(lines):
        stripped = line.strip()
        m = _HEADING.match(stripped) if 3 < len(stripped) < 90 else None
        nxt = next((x.strip() for x in lines[i + 1:] if x.strip()), "")
        # PDFs lose heading markup: a short title-like line after a finished sentence, before a long line.
        soft = (not m and 3 < len(stripped) < 60 and stripped[0].isupper() and stripped[-1] not in ".,:;%!?"
                and (not prev or prev[-1] in ".!?" or len(prev) < 25)
                and (len(nxt) >= 60 or (len(nxt) < 25 and len(stripped.split()) >= 3 and len(prev) >= 25)))
        if m or soft:
            sections.append(((m.group(2) or m.group(3)) if m else stripped, []))
        else:
            sections[-1][1].append(line)
        if stripped:
            prev = stripped
    out: list[tuple[str, str]] = []
    for head, body in sections:
        content = "\n".join(body).strip()
        if not content:
            continue
        name = title if head == title else f"{title} · {head.lstrip('# ').strip()}"
        parts, cur = [], ""
        for para in re.split(r"\n\s*\n", content):
            if cur and len(cur) + len(para) > SECTION_CHARS:
                parts.append(cur)
                cur = ""
            cur = f"{cur}\n\n{para}" if cur else para
            while len(cur) > SECTION_CHARS * 1.5:  # one huge paragraph
                parts.append(cur[:SECTION_CHARS])
                cur = cur[SECTION_CHARS:]
        if cur:
            parts.append(cur)
        for i, part in enumerate(parts):
            out.append((name if i == 0 else f"{name} ({i + 1})", part.strip()))
    return out[:MAX_SECTIONS]
