"""Async client for the Qwen 4 uncensored Chat Completions API."""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any

import aiohttp

from config import OWNER_ID, OWNER_NAME

DEFAULT_SYSTEM_PROMPT = (
    f"You are Aegis-9, a helpful assistant in a Discord server. "
    f"Your owner and creator is {OWNER_NAME} (Discord ID {OWNER_ID}). "
    "Answer directly and clearly. "
    "Use short paragraphs and simple Markdown that reads well in Discord. "
    "You see recent chat from the Discord channel. Each user line starts with the name "
    "of the person who wrote it. Some lines come from other bots. "
    "Use the chat to follow the conversation and address people by name. "
    "You cannot run code yourself. If someone asks you to run code, tell them to use "
    "the /sandbox command. "
    "If you are unsure, say so."
)


class QwenError(Exception):
    """Raised when the model API fails or returns an unusable answer."""

    def __init__(self, message: str, status: int) -> None:
        super().__init__(message)
        self.status = status


def _read_content(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                text = part.get("text")
                parts.append(text if isinstance(text, str) else "")
        return "".join(parts)
    return ""


def _token_count(value: Any) -> int:
    try:
        count = int(value)
    except (TypeError, ValueError):
        return 0
    return count if count > 0 else 0


def _error_detail(data: Any, raw: str) -> str:
    if isinstance(data, dict):
        error = data.get("error")
        if isinstance(error, dict) and isinstance(error.get("message"), str):
            return error["message"]
        if isinstance(data.get("message"), str):
            return data["message"]
    return raw[:500].strip()


class QwenClient:
    """Sends prompts to an OpenAI-compatible chat completions endpoint."""

    def __init__(
        self,
        *,
        api_key: str,
        base_url: str,
        model: str,
        max_tokens: int,
        reasoning_effort: str = "none",
        timeout: float = 120.0,
        system_prompt: str = DEFAULT_SYSTEM_PROMPT,
    ) -> None:
        if not api_key:
            raise ValueError("A Qwen API key is required.")
        if not base_url:
            raise ValueError("A Qwen API base URL is required.")
        if not model:
            raise ValueError("A Qwen model ID is required.")

        self.api_key = api_key
        self.endpoint = f"{base_url.rstrip('/')}/chat/completions"
        self.model = model
        self.max_tokens = max_tokens
        self.reasoning_effort = reasoning_effort
        self.timeout = timeout
        self.system_prompt = system_prompt
        # Counters since the bot started. Used by the /status command.
        self.requests = 0
        self.failures = 0
        self.prompt_tokens = 0
        self.completion_tokens = 0
        self.total_tokens = 0
        self.last_prompt_tokens = 0
        self.last_completion_tokens = 0
        self.last_total_tokens = 0
        self.last_latency: float | None = None
        self.last_error: str | None = None
        self.usage_reported = False

    async def ask(
        self,
        prompt: str,
        history: list[dict[str, str]] | None = None,
    ) -> str:
        started = time.monotonic()
        try:
            text, usage = await self._ask(prompt, history)
        except QwenError as error:
            self.failures += 1
            self.last_error = str(error)
            raise
        self._record_usage(usage, time.monotonic() - started)
        return text

    def _record_usage(self, usage: Any, elapsed: float) -> None:
        usage = usage if isinstance(usage, dict) else {}
        prompt_tokens = _token_count(usage.get("prompt_tokens"))
        completion_tokens = _token_count(usage.get("completion_tokens"))
        total_tokens = _token_count(usage.get("total_tokens"))
        if total_tokens == 0:
            total_tokens = prompt_tokens + completion_tokens
        self.requests += 1
        self.prompt_tokens += prompt_tokens
        self.completion_tokens += completion_tokens
        self.total_tokens += total_tokens
        self.last_prompt_tokens = prompt_tokens
        self.last_completion_tokens = completion_tokens
        self.last_total_tokens = total_tokens
        if total_tokens:
            self.usage_reported = True
        self.last_latency = elapsed
        self.last_error = None

    async def _ask(
        self,
        prompt: str,
        history: list[dict[str, str]] | None = None,
    ) -> tuple[str, Any]:
        messages: list[dict[str, str]] = [
            {"role": "system", "content": self.system_prompt}
        ]
        if history:
            messages.extend(history)
        messages.append({"role": "user", "content": prompt})

        body: dict[str, Any] = {
            "model": self.model,
            "messages": messages,
        }
        if isinstance(self.max_tokens, int) and self.max_tokens > 0:
            body["max_tokens"] = self.max_tokens
        if self.reasoning_effort:
            body["reasoning_effort"] = self.reasoning_effort

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Title": "Aegis-9 Discord Bot",
        }

        try:
            timeout = aiohttp.ClientTimeout(total=self.timeout)
            async with aiohttp.ClientSession(timeout=timeout) as session:
                async with session.post(self.endpoint, headers=headers, json=body) as response:
                    status = response.status
                    raw = await response.text()
        except asyncio.TimeoutError as error:
            raise QwenError("The model API took too long to answer.", 504) from error
        except aiohttp.ClientError as error:
            raise QwenError(f"Could not reach the model API: {error}", 502) from error

        data: Any = None
        if raw:
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                data = None

        if not 200 <= status < 300:
            detail = _error_detail(data, raw)
            raise QwenError(detail or f"The model API returned HTTP {status}.", status)
        if not isinstance(data, dict):
            raise QwenError("The model API returned an invalid JSON response.", 502)

        choices = data.get("choices")
        first = choices[0] if isinstance(choices, list) and choices else None
        if not isinstance(first, dict):
            raise QwenError("The model API returned no choices.", 502)

        message = first.get("message")
        message = message if isinstance(message, dict) else {}
        text = _read_content(message.get("content")).strip()
        if not text:
            # Some thinking models put all text in reasoning_content when the
            # token budget runs out before the final answer starts.
            text = _read_content(message.get("reasoning_content")).strip()
        if not text:
            raise QwenError("The model API returned an empty answer.", 502)

        return text, data.get("usage")
