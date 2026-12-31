"""Read the shared documents used by the instruction contract tests."""
from __future__ import annotations

import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
SHARED = REPO / "shared/skill/references"
PARTS = json.loads((REPO / "tests/node/fixtures/reference-parts.json").read_text(encoding="utf-8"))
PART_HEADER = re.compile(r"\A# [^\r\n]+\r?\n\r?\nRead when: [^\r\n]+\r?\n\r?\n")


def shared_text(name: str) -> str | None:
    if name in PARTS:
        texts = [(SHARED / part["file"]).read_text(encoding="utf-8") for part in PARTS[name]]
        return "\n".join([texts[0], *(PART_HEADER.sub("", text, count=1) for text in texts[1:])])

    file = SHARED / f"{name}-common.md"
    return file.read_text(encoding="utf-8") if file.exists() else None
