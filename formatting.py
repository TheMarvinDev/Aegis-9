"""Split long answers to fit Discord's message limit."""

from __future__ import annotations


def split_message(text: str, limit: int = 2000) -> list[str]:
    trimmed = text.strip()
    if not trimmed:
        return []
    if len(trimmed) <= limit:
        return [trimmed]

    chunks: list[str] = []
    rest = trimmed
    while len(rest) > limit:
        cut = rest.rfind("\n", 0, limit)
        if cut < limit // 2:
            cut = rest.rfind(" ", 0, limit)
        if cut < limit // 2:
            cut = limit

        chunk = rest[:cut].rstrip()
        if chunk:
            chunks.append(chunk)
        rest = rest[cut:].lstrip()

    if rest:
        chunks.append(rest)
    return chunks
