"""Run short code snippets in a remote code sandbox.

The default provider is the public paiza.io API with the free guest key.
It needs no account and no API key.
"""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from typing import Any

import aiohttp

DEFAULT_SANDBOX_URL = "https://api.paiza.io"
DEFAULT_SANDBOX_API_KEY = "guest"
POLL_INTERVAL_SECONDS = 0.7
RESULT_MAX_CHARS = 1900

# Slash command choice value -> (sandbox language ID, display label)
SANDBOX_LANGUAGES: dict[str, tuple[str, str]] = {
    "python": ("python3", "Python 3"),
    "javascript": ("javascript", "JavaScript"),
    "java": ("java", "Java"),
    "c": ("c", "C"),
    "cpp": ("cpp", "C++"),
    "csharp": ("csharp", "C#"),
    "ruby": ("ruby", "Ruby"),
    "php": ("php", "PHP"),
    "go": ("go", "Go"),
    "rust": ("rust", "Rust"),
    "kotlin": ("kotlin", "Kotlin"),
    "swift": ("swift", "Swift"),
    "scala": ("scala", "Scala"),
    "perl": ("perl", "Perl"),
    "r": ("r", "R"),
}


class SandboxError(Exception):
    """Raised when the sandbox service fails or returns an unusable answer."""

    def __init__(self, message: str, detail: str = "") -> None:
        super().__init__(message)
        self.detail = detail


@dataclass(frozen=True)
class SandboxResult:
    language: str
    stdout: str = ""
    stderr: str = ""
    build_stderr: str = ""
    exit_code: int | None = None
    result: str = ""


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _to_int(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _error_detail(data: Any, raw: str) -> str:
    if isinstance(data, dict):
        error = data.get("error")
        if isinstance(error, str) and error.strip():
            return error.strip()
        message = data.get("message")
        if isinstance(message, str) and message.strip():
            return message.strip()
    return " ".join(raw.split())[:300]


class SandboxClient:
    """Runs short code snippets in a remote sandbox and returns their output."""

    def __init__(
        self,
        *,
        base_url: str = DEFAULT_SANDBOX_URL,
        api_key: str = DEFAULT_SANDBOX_API_KEY,
        timeout: float = 30.0,
    ) -> None:
        if not base_url:
            raise ValueError("A sandbox base URL is required.")
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key or DEFAULT_SANDBOX_API_KEY
        self.timeout = timeout

    async def run(self, language: str, code: str, stdin: str = "") -> SandboxResult:
        if language not in SANDBOX_LANGUAGES:
            raise SandboxError("This language is not supported in the sandbox.")
        if not code.strip():
            raise SandboxError("There is no code to run.")
        api_language, label = SANDBOX_LANGUAGES[language]

        form = {
            "source_code": code,
            "language": api_language,
            "api_key": self.api_key,
        }
        if stdin:
            form["input"] = stdin

        client_timeout = aiohttp.ClientTimeout(total=self.timeout)
        try:
            async with aiohttp.ClientSession(timeout=client_timeout) as session:
                created = await self._post(session, "/runners/create", form)
                run_id = created.get("id") if isinstance(created, dict) else None
                if not isinstance(run_id, str) or not run_id:
                    raise SandboxError(
                        "The sandbox did not accept the code.",
                        _error_detail(created, ""),
                    )
                if not await self._wait(session, run_id):
                    raise SandboxError("The sandbox took too long. Try shorter code.")
                details = await self._get(
                    session,
                    "/runners/get_details",
                    {"id": run_id, "api_key": self.api_key},
                )
        except asyncio.TimeoutError as error:
            raise SandboxError("The sandbox took too long. Try again.") from error
        except aiohttp.ClientError as error:
            raise SandboxError(
                "Could not reach the sandbox service. Try again in a moment.",
                str(error),
            ) from error

        if isinstance(details, list):
            details = details[0] if details else None
        if not isinstance(details, dict):
            raise SandboxError(
                "The sandbox returned an invalid answer.", str(details)[:300]
            )

        return SandboxResult(
            language=label,
            stdout=_text(details.get("stdout")),
            stderr=_text(details.get("stderr")),
            build_stderr=_text(details.get("build_stderr")),
            exit_code=_to_int(details.get("exit_code")),
            result=_text(details.get("result")),
        )

    async def _wait(self, session: aiohttp.ClientSession, run_id: str) -> bool:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + self.timeout
        params = {"id": run_id, "api_key": self.api_key}
        while True:
            data = await self._get(session, "/runners/get_status", params)
            if not isinstance(data, dict):
                raise SandboxError("The sandbox returned an invalid status.")
            status = data.get("status")
            if status == "completed":
                return True
            if "error" in data or status not in (None, "running"):
                raise SandboxError(
                    "The sandbox stopped before the code finished.",
                    _error_detail(data, ""),
                )
            if loop.time() >= deadline:
                return False
            await asyncio.sleep(POLL_INTERVAL_SECONDS)

    async def _post(
        self, session: aiohttp.ClientSession, path: str, form: dict[str, str]
    ) -> Any:
        async with session.post(self.base_url + path, data=form) as response:
            return await self._read(response)

    async def _get(
        self, session: aiohttp.ClientSession, path: str, params: dict[str, str]
    ) -> Any:
        async with session.get(self.base_url + path, params=params) as response:
            return await self._read(response)

    async def _read(self, response: aiohttp.ClientResponse) -> Any:
        raw = await response.text()
        try:
            data = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            data = None
        if response.status >= 400:
            detail = _error_detail(data, raw)
            if response.status == 429:
                raise SandboxError(
                    "The sandbox is busy right now. Try again in a moment.", detail
                )
            raise SandboxError(
                f"The sandbox service returned HTTP {response.status}.", detail
            )
        if data is None:
            raise SandboxError(
                "The sandbox service returned an invalid response.", raw[:300]
            )
        return data


def _code_block(text: str) -> str:
    run = 3
    while "`" * run in text:
        run += 1
    fence = "`" * run
    return f"{fence}text\n{text}\n{fence}"


def _shorten(text: str, budget: int) -> str:
    text = text.strip("\n")
    if len(text) <= budget:
        return text
    marker = "\n... (shortened)"
    if budget <= len(marker) + 20:
        return text[: max(0, budget)]
    return text[: budget - len(marker)].rstrip() + marker


def format_result(result: SandboxResult, limit: int = RESULT_MAX_CHARS) -> str:
    """Turn a sandbox result into a short Discord message."""
    label = result.language
    if result.result == "timeout":
        return (
            f"**{label}** timed out\n"
            "The code ran longer than the sandbox time limit. "
            "Try shorter or faster code."
        )

    if result.build_stderr.strip():
        header = f"**{label}** · build failed"
        sections = [("Build error", result.build_stderr)]
    else:
        exit_code = result.exit_code
        if exit_code is not None:
            header = f"**{label}** · exit code {exit_code}"
        else:
            header = f"**{label}** · finished"
        if result.result == "failure" and not exit_code:
            header = f"**{label}** · failed"
        sections = []
        if result.stdout.strip():
            sections.append(("Output", result.stdout))
        if result.stderr.strip():
            sections.append(("Error", result.stderr))
        if not sections:
            return header + "\n(no output)"

    def build(texts: list[str]) -> str:
        parts = [header]
        for (title, _), text in zip(sections, texts):
            body = _code_block(text.strip("\n"))
            parts.append(f"**{title}**\n{body}")
        return "\n\n".join(parts)

    texts = [text for _, text in sections]
    answer = build(texts)
    if len(answer) <= limit:
        return answer

    overhead = len(answer) - sum(len(text.strip("\n")) for text in texts)
    budget = max(80, (limit - overhead) // len(sections))
    texts = [_shorten(text, budget) for text in texts]
    answer = build(texts)
    if len(answer) > limit:
        # Last resort: trim the longest text so the code fences stay closed.
        excess = len(answer) - limit
        longest = max(range(len(texts)), key=lambda index: len(texts[index]))
        texts[longest] = texts[longest][: max(20, len(texts[longest]) - excess)]
        answer = build(texts)
    return answer
