"""Persistent chat memory for Aegis-9, stored in a local SQLite file."""

from __future__ import annotations

import asyncio
import os
import sqlite3
import time

DEFAULT_MAX_CHARS = 12000


class MemoryStore:
    """Keeps every message for each channel. History is never deleted unless cleared."""

    def __init__(self, path: str = "aegis9_memory.db") -> None:
        self.path = path
        self._lock = asyncio.Lock()
        self._ready = False

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.path)

    def _setup(self) -> None:
        conn = self._connect()
        try:
            with conn:
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS messages (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        channel_id INTEGER NOT NULL,
                        role TEXT NOT NULL,
                        author TEXT NOT NULL DEFAULT '',
                        content TEXT NOT NULL,
                        created_at REAL NOT NULL
                    )
                    """
                )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_messages_channel "
                    "ON messages (channel_id, id)"
                )
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS settings (
                        key TEXT PRIMARY KEY,
                        value TEXT NOT NULL
                    )
                    """
                )
        finally:
            conn.close()

    def _add(self, channel_id: int, role: str, author: str, content: str) -> None:
        if not self._ready:
            self._setup()
            self._ready = True
        conn = self._connect()
        try:
            with conn:
                conn.execute(
                    "INSERT INTO messages (channel_id, role, author, content, created_at) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (channel_id, role, author, content, time.time()),
                )
        finally:
            conn.close()

    def _history(self, channel_id: int, max_chars: int) -> list[dict[str, str]]:
        if not self._ready:
            self._setup()
            self._ready = True
        conn = self._connect()
        try:
            rows = conn.execute(
                "SELECT role, author, content FROM messages "
                "WHERE channel_id = ? ORDER BY id DESC",
                (channel_id,),
            ).fetchall()
        finally:
            conn.close()

        picked: list[tuple[str, str]] = []
        used = 0
        for role, author, content in rows:
            text = f"{author}: {content}" if role == "user" and author else content
            if picked and used + len(text) > max_chars:
                break
            if not picked and len(text) > max_chars:
                text = text[:max_chars]
            picked.append((role, text))
            used += len(text)
        picked.reverse()
        return [{"role": role, "content": text} for role, text in picked]

    def _clear(self, channel_id: int) -> int:
        if not self._ready:
            self._setup()
            self._ready = True
        conn = self._connect()
        try:
            with conn:
                cursor = conn.execute(
                    "DELETE FROM messages WHERE channel_id = ?", (channel_id,)
                )
                return cursor.rowcount
        finally:
            conn.close()

    def _stats(self, channel_id: int, max_chars: int) -> dict[str, int]:
        if not self._ready:
            self._setup()
            self._ready = True
        conn = self._connect()
        try:
            total = conn.execute("SELECT COUNT(*) FROM messages").fetchone()[0]
            channels = conn.execute(
                "SELECT COUNT(DISTINCT channel_id) FROM messages"
            ).fetchone()[0]
            channel_messages = conn.execute(
                "SELECT COUNT(*) FROM messages WHERE channel_id = ?", (channel_id,)
            ).fetchone()[0]
        finally:
            conn.close()
        history = self._history(channel_id, max_chars)
        try:
            db_bytes = os.path.getsize(self.path)
        except OSError:
            db_bytes = 0
        return {
            "total_messages": int(total),
            "channels": int(channels),
            "channel_messages": int(channel_messages),
            "context_messages": len(history),
            "context_chars": sum(len(item["content"]) for item in history),
            "db_bytes": int(db_bytes),
        }

    @staticmethod
    def _flag_key(name: str, channel_id: int) -> str:
        return f"{name}:{channel_id}"

    def _get_flag(self, name: str, channel_id: int) -> bool:
        if not self._ready:
            self._setup()
            self._ready = True
        conn = self._connect()
        try:
            row = conn.execute(
                "SELECT value FROM settings WHERE key = ?",
                (self._flag_key(name, channel_id),),
            ).fetchone()
        finally:
            conn.close()
        return row is not None and row[0] == "1"

    def _set_flag(self, name: str, channel_id: int, enabled: bool) -> None:
        if not self._ready:
            self._setup()
            self._ready = True
        conn = self._connect()
        try:
            with conn:
                conn.execute(
                    "INSERT INTO settings (key, value) VALUES (?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    (self._flag_key(name, channel_id), "1" if enabled else "0"),
                )
        finally:
            conn.close()

    async def add(self, channel_id: int, role: str, author: str, content: str) -> None:
        async with self._lock:
            await asyncio.to_thread(self._add, channel_id, role, author, content)

    async def history(
        self, channel_id: int, max_chars: int = DEFAULT_MAX_CHARS
    ) -> list[dict[str, str]]:
        async with self._lock:
            return await asyncio.to_thread(self._history, channel_id, max_chars)

    async def stats(
        self, channel_id: int, max_chars: int = DEFAULT_MAX_CHARS
    ) -> dict[str, int]:
        async with self._lock:
            return await asyncio.to_thread(self._stats, channel_id, max_chars)

    async def clear(self, channel_id: int) -> int:
        async with self._lock:
            return await asyncio.to_thread(self._clear, channel_id)

    async def get_flag(self, name: str, channel_id: int) -> bool:
        async with self._lock:
            return await asyncio.to_thread(self._get_flag, name, channel_id)

    async def set_flag(self, name: str, channel_id: int, enabled: bool) -> None:
        async with self._lock:
            await asyncio.to_thread(self._set_flag, name, channel_id, enabled)
