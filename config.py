"""Load and validate Aegis-9 settings from environment variables."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from typing import Mapping, Optional
from urllib.parse import urlparse

from dotenv import load_dotenv

DEFAULT_BASE_URL = "https://api.inferway.ai/v1"
DEFAULT_MODEL = "qwen/qwen4-35b-a3b-uncensored"
DEFAULT_MAX_TOKENS = 1200
DEFAULT_REASONING_EFFORT = "none"
REASONING_EFFORTS = ("none", "low", "medium", "high")
DEFAULT_MEMORY_DB_PATH = "aegis9_memory.db"
DEFAULT_MEMORY_MAX_CHARS = 12000
DEFAULT_SANDBOX_URL = "https://api.paiza.io"
DEFAULT_SANDBOX_API_KEY = "guest"

# The bot owner is fixed to Marvin. Only the owner can change bot talk.
OWNER_ID = 1532013096783057010
OWNER_NAME = "Marvin"
BOTTALK_COOLDOWN_SECONDS = 5.0


class ConfigError(ValueError):
    """Raised when the environment configuration is missing or invalid."""


@dataclass(frozen=True)
class Config:
    discord_token: str
    discord_guild_id: Optional[int]
    qwen_api_key: str
    qwen_base_url: str
    qwen_model: str
    qwen_max_tokens: int
    qwen_reasoning_effort: str
    memory_db_path: str
    memory_max_chars: int
    sandbox_url: str
    sandbox_api_key: str


def _value(env: Mapping[str, str], name: str) -> str:
    return (env.get(name) or "").strip()


def load_config(env: Optional[Mapping[str, str]] = None) -> Config:
    if env is None:
        load_dotenv()
        env = os.environ

    missing = [name for name in ("DISCORD_TOKEN", "QWEN_API_KEY") if not _value(env, name)]
    if missing:
        raise ConfigError(
            f"Missing required environment variable(s): {', '.join(missing)}. "
            "Copy .env.example to .env and fill it in."
        )

    base_url = (_value(env, "QWEN_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
    try:
        parsed = urlparse(base_url)
    except ValueError:
        parsed = None
    if parsed is None or not parsed.scheme or not parsed.netloc:
        raise ConfigError(
            "QWEN_BASE_URL must be a valid URL, such as https://api.inferway.ai/v1."
        )
    if parsed.scheme not in ("http", "https"):
        raise ConfigError("QWEN_BASE_URL must start with http:// or https://.")

    sandbox_url = (_value(env, "SANDBOX_URL") or DEFAULT_SANDBOX_URL).rstrip("/")
    try:
        sandbox_parsed = urlparse(sandbox_url)
    except ValueError:
        sandbox_parsed = None
    if sandbox_parsed is None or not sandbox_parsed.scheme or not sandbox_parsed.netloc:
        raise ConfigError(
            "SANDBOX_URL must be a valid URL, such as https://api.paiza.io."
        )
    if sandbox_parsed.scheme not in ("http", "https"):
        raise ConfigError("SANDBOX_URL must start with http:// or https://.")

    raw_max_tokens = _value(env, "QWEN_MAX_TOKENS")
    if raw_max_tokens:
        try:
            max_tokens = int(raw_max_tokens)
        except ValueError:
            max_tokens = 0
        if max_tokens < 1:
            raise ConfigError("QWEN_MAX_TOKENS must be a positive whole number.")
    else:
        max_tokens = DEFAULT_MAX_TOKENS

    reasoning_effort = (
        _value(env, "QWEN_REASONING_EFFORT") or DEFAULT_REASONING_EFFORT
    ).lower()
    if reasoning_effort not in REASONING_EFFORTS:
        raise ConfigError(
            "QWEN_REASONING_EFFORT must be none, low, medium or high."
        )

    raw_memory_chars = _value(env, "MEMORY_MAX_CHARS")
    if raw_memory_chars:
        try:
            memory_max_chars = int(raw_memory_chars)
        except ValueError:
            memory_max_chars = 0
        if memory_max_chars < 1:
            raise ConfigError("MEMORY_MAX_CHARS must be a positive whole number.")
    else:
        memory_max_chars = DEFAULT_MEMORY_MAX_CHARS

    raw_guild_id = _value(env, "DISCORD_GUILD_ID")
    if raw_guild_id and not re.fullmatch(r"\d+", raw_guild_id):
        raise ConfigError("DISCORD_GUILD_ID must be a numeric Discord server ID, or empty.")
    guild_id = int(raw_guild_id) if raw_guild_id else None

    return Config(
        discord_token=_value(env, "DISCORD_TOKEN"),
        discord_guild_id=guild_id,
        qwen_api_key=_value(env, "QWEN_API_KEY"),
        qwen_base_url=base_url,
        qwen_model=_value(env, "QWEN_MODEL") or DEFAULT_MODEL,
        qwen_max_tokens=max_tokens,
        qwen_reasoning_effort=reasoning_effort,
        memory_db_path=_value(env, "MEMORY_DB_PATH") or DEFAULT_MEMORY_DB_PATH,
        memory_max_chars=memory_max_chars,
        sandbox_url=sandbox_url,
        sandbox_api_key=_value(env, "SANDBOX_API_KEY") or DEFAULT_SANDBOX_API_KEY,
    )
