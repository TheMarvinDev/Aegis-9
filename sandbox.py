"""Run short code snippets in a remote code sandbox.

The default provider is the public paiza.io API with the free guest key.
It needs no account and no API key. Runs use a small per-language wrapper
that returns new files created in the working folder, so the bot can attach
them to its Discord answer.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import gzip
import json
import secrets
import zlib
from dataclasses import dataclass
from typing import Any

import aiohttp

from sandbox_files import wrap_source

DEFAULT_SANDBOX_URL = "https://api.paiza.io"
DEFAULT_SANDBOX_API_KEY = "guest"
POLL_INTERVAL_SECONDS = 0.7
RESULT_MAX_CHARS = 1900
MAX_UNPACKED_FILE_BYTES = 10 * 1024 * 1024
SANDBOX_INPUT_MAX_BYTES = 10 * 1024 * 1024
MAX_SOURCE_CHARS = 100000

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
class SandboxFile:
    filename: str
    content: bytes

    @property
    def size(self) -> int:
        return len(self.content)


@dataclass(frozen=True)
class SandboxResult:
    language: str
    stdout: str = ""
    stderr: str = ""
    build_stderr: str = ""
    exit_code: int | None = None
    result: str = ""
    files: tuple[SandboxFile, ...] = ()
    input_name: str = ""


# Runs the user's Python code as __main__, then prints new files created in
# the working folder as base64 lines with a random token. The sandbox returns
# at most 100,000 characters of stdout, so the text is capped and files are
# limited to 63 KiB in total (about 86,000 base64 characters) after gzip
# compression when needed. Files up to 10 MiB are tried. For bigger files the
# wrapper tries gzip on the raw bytes, on XOR-filtered bytes and on
# delta-filtered bytes, and sends the smallest result.
_PYTHON_HARNESS = r'''
import base64, contextlib, gzip, io, os, sys, traceback, types

_AEGIS_CODE = __AEGIS_CODE_JSON__
_AEGIS_TOKEN = "__AEGIS_TOKEN__"
_AEGIS_CWD = os.getcwd()
_AEGIS_MAX_OUTPUT = 10000
_AEGIS_MAX_FILES = 5
_AEGIS_MAX_BYTES = 63 * 1024
_AEGIS_MAX_RAW = 10 * 1024 * 1024
_AEGIS_MAX_FILTER = 1024 * 1024

_aegis_input_name = base64.b64decode("__AEGIS_INPUT_NAME__").decode("utf-8")
if _aegis_input_name:
    _aegis_input_mode = "__AEGIS_INPUT_MODE__"
    _aegis_input_data = gzip.decompress(base64.b64decode(__AEGIS_INPUT_DATA__))
    if _aegis_input_mode == "xor":
        _aegis_fixed = bytearray(len(_aegis_input_data))
        _aegis_prev = 0
        for _aegis_index, _aegis_byte in enumerate(_aegis_input_data):
            _aegis_prev ^= _aegis_byte
            _aegis_fixed[_aegis_index] = _aegis_prev
        _aegis_input_data = bytes(_aegis_fixed)
    elif _aegis_input_mode == "delta":
        _aegis_fixed = bytearray(len(_aegis_input_data))
        _aegis_prev = 0
        for _aegis_index, _aegis_byte in enumerate(_aegis_input_data):
            _aegis_prev = (_aegis_prev + _aegis_byte) & 255
            _aegis_fixed[_aegis_index] = _aegis_prev
        _aegis_input_data = bytes(_aegis_fixed)
    with open(_aegis_input_name, "wb") as _aegis_handle:
        _aegis_handle.write(_aegis_input_data)

_aegis_before = set()
for _aegis_root, _aegis_dirs, _aegis_names in os.walk(_AEGIS_CWD):
    for _aegis_name in _aegis_names:
        _aegis_before.add(
            os.path.relpath(os.path.join(_aegis_root, _aegis_name), _AEGIS_CWD)
        )

_aegis_out = io.StringIO()
_aegis_status = 0
_aegis_module = types.ModuleType("__main__")
_aegis_module.__file__ = "Main.py"
sys.modules["__main__"] = _aegis_module
try:
    with contextlib.redirect_stdout(_aegis_out):
        exec(compile(_AEGIS_CODE, "Main.py", "exec"), _aegis_module.__dict__)
except SystemExit as _aegis_exit:
    if _aegis_exit.code is None:
        _aegis_status = 0
    elif isinstance(_aegis_exit.code, int):
        _aegis_status = _aegis_exit.code
    else:
        print(_aegis_exit.code, file=sys.stderr)
        _aegis_status = 1
except BaseException:
    traceback.print_exc()
    _aegis_status = 1

try:
    os.chdir(_AEGIS_CWD)
except OSError:
    pass

_aegis_new = []
for _aegis_root, _aegis_dirs, _aegis_names in os.walk(_AEGIS_CWD):
    _aegis_dirs[:] = [
        _aegis_dir
        for _aegis_dir in _aegis_dirs
        if not os.path.islink(os.path.join(_aegis_root, _aegis_dir))
    ]
    for _aegis_name in sorted(_aegis_names):
        _aegis_path = os.path.join(_aegis_root, _aegis_name)
        _aegis_rel = os.path.relpath(_aegis_path, _AEGIS_CWD)
        if _aegis_rel in _aegis_before:
            continue
        if os.path.islink(_aegis_path) or not os.path.isfile(_aegis_path):
            continue
        _aegis_new.append(_aegis_rel)

_aegis_notes = []
_aegis_markers = []
_aegis_total = 0
_aegis_count = 0
for _aegis_rel in sorted(_aegis_new):
    _aegis_path = os.path.join(_AEGIS_CWD, _aegis_rel)
    try:
        _aegis_size = os.path.getsize(_aegis_path)
    except OSError:
        continue
    if _aegis_count >= _AEGIS_MAX_FILES:
        if len(_aegis_notes) < 5:
            _aegis_notes.append(
                "[" + _aegis_rel + " was not attached: too many files]"
            )
        continue
    if _aegis_size > _AEGIS_MAX_RAW:
        if len(_aegis_notes) < 5:
            _aegis_notes.append(
                "[" + _aegis_rel + " was not attached: files are too large]"
            )
        continue
    try:
        with open(_aegis_path, "rb") as _aegis_handle:
            _aegis_data = _aegis_handle.read()
    except OSError:
        continue
    _aegis_prefix = "__AEGIS_FILE_"
    if _aegis_total + len(_aegis_data) > _AEGIS_MAX_BYTES:
        _aegis_best = gzip.compress(_aegis_data, compresslevel=9)
        _aegis_best_kind = "__AEGIS_GZIP_"
        if (
            _aegis_total + len(_aegis_best) > _AEGIS_MAX_BYTES
            and len(_aegis_data) <= _AEGIS_MAX_FILTER
        ):
            _aegis_best = None
            _aegis_best_kind = ""
            _aegis_xor = bytearray(len(_aegis_data))
            _aegis_delta = bytearray(len(_aegis_data))
            _aegis_prev = 0
            for _aegis_index, _aegis_byte in enumerate(_aegis_data):
                _aegis_xor[_aegis_index] = _aegis_byte ^ _aegis_prev
                _aegis_delta[_aegis_index] = (_aegis_byte - _aegis_prev) & 255
                _aegis_prev = _aegis_byte
            for _aegis_kind, _aegis_candidate in (
                ("__AEGIS_GZIP_", _aegis_data),
                ("__AEGIS_XOR_", bytes(_aegis_xor)),
                ("__AEGIS_DELTA_", bytes(_aegis_delta)),
            ):
                _aegis_gz = gzip.compress(_aegis_candidate, compresslevel=9)
                if _aegis_best is None or len(_aegis_gz) < len(_aegis_best):
                    _aegis_best = _aegis_gz
                    _aegis_best_kind = _aegis_kind
        if _aegis_best is None or _aegis_total + len(_aegis_best) > _AEGIS_MAX_BYTES:
            if len(_aegis_notes) < 5:
                _aegis_notes.append(
                    "[" + _aegis_rel + " was not attached: files are too large]"
                )
            continue
        _aegis_data = _aegis_best
        _aegis_prefix = _aegis_best_kind
    _aegis_total += len(_aegis_data)
    _aegis_count += 1
    _aegis_name = base64.urlsafe_b64encode(
        _aegis_rel.encode("utf-8")
    ).decode("ascii")
    _aegis_b64 = base64.b64encode(_aegis_data).decode("ascii")
    _aegis_markers.append(
        _aegis_prefix + _AEGIS_TOKEN + "__ " + _aegis_name + " " + _aegis_b64
    )

_aegis_text = _aegis_out.getvalue()
if len(_aegis_text) > _AEGIS_MAX_OUTPUT:
    _aegis_text = _aegis_text[:_AEGIS_MAX_OUTPUT] + "\n... (output shortened)"
_aegis_extra = _aegis_notes + _aegis_markers
if _aegis_extra:
    if _aegis_text and not _aegis_text.endswith("\n"):
        _aegis_text += "\n"
    _aegis_text += "\n".join(_aegis_extra) + "\n"
sys.stdout.write(_aegis_text)
sys.stdout.flush()
sys.exit(_aegis_status)
'''


def _wrap_python(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    source = _PYTHON_HARNESS.replace("__AEGIS_TOKEN__", token)
    source = (
        source.replace("__AEGIS_INPUT_NAME__", input_name)
        .replace("__AEGIS_INPUT_DATA__", '"' + input_data + '"')
        .replace("__AEGIS_INPUT_MODE__", input_mode)
    )
    return source.replace("__AEGIS_CODE_JSON__", json.dumps(code))


def _encode_filter(data: bytes, mode: str) -> bytes:
    """Apply the XOR or delta filter used before gzip."""
    if mode == "xor":
        out = bytearray(len(data))
        prev = 0
        for index, byte in enumerate(data):
            out[index] = byte ^ prev
            prev = byte
        return bytes(out)
    if mode == "delta":
        out = bytearray(len(data))
        prev = 0
        for index, byte in enumerate(data):
            out[index] = (byte - prev) & 255
            prev = byte
        return bytes(out)
    return data


def _unpack(data: bytes) -> bytes | None:
    """Decode gzip or zlib data, limited to MAX_UNPACKED_FILE_BYTES."""
    try:
        unpacker = zlib.decompressobj(47)
        out = unpacker.decompress(data, MAX_UNPACKED_FILE_BYTES + 1)
        if len(out) > MAX_UNPACKED_FILE_BYTES or unpacker.unconsumed_tail:
            return None
        out += unpacker.flush()
    except zlib.error:
        return None
    if len(out) > MAX_UNPACKED_FILE_BYTES:
        return None
    return out


def _unfilter(data: bytes, mode: str) -> bytes:
    """Undo the XOR or delta filter used before gzip."""
    if mode == "xor":
        out = bytearray(len(data))
        prev = 0
        for index, byte in enumerate(data):
            prev ^= byte
            out[index] = prev
        return bytes(out)
    if mode == "delta":
        out = bytearray(len(data))
        prev = 0
        for index, byte in enumerate(data):
            prev = (prev + byte) & 255
            out[index] = prev
        return bytes(out)
    return data


def _extract_files(stdout: str, token: str) -> tuple[str, list[SandboxFile]]:
    file_marker = "__AEGIS_FILE_" + token + "__ "
    packed_markers = (
        ("__AEGIS_GZIP_" + token + "__ ", "gzip"),
        ("__AEGIS_XOR_" + token + "__ ", "xor"),
        ("__AEGIS_DELTA_" + token + "__ ", "delta"),
    )
    kept: list[str] = []
    files: list[SandboxFile] = []
    for line in stdout.split("\n"):
        line = line.rstrip("\r")
        marker = None
        mode = "raw"
        if line.startswith(file_marker):
            marker = file_marker
        else:
            for candidate_marker, candidate_mode in packed_markers:
                if line.startswith(candidate_marker):
                    marker = candidate_marker
                    mode = candidate_mode
                    break
        if marker is None:
            kept.append(line)
            continue
        parts = line[len(marker):].split(" ", 1)
        if len(parts) != 2:
            continue
        try:
            name = base64.urlsafe_b64decode(parts[0]).decode("utf-8")
            raw = base64.b64decode(parts[1], validate=True)
        except (ValueError, binascii.Error, UnicodeDecodeError):
            continue
        if not name:
            continue
        if mode != "raw":
            content = _unpack(raw)
            if content is None:
                kept.append(
                    "[" + name + " was not attached: files are too large]"
                )
                continue
            content = _unfilter(content, mode)
        else:
            content = raw
        files.append(SandboxFile(filename=name, content=content))
    return "\n".join(kept), files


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

    async def run(
        self,
        language: str,
        code: str,
        stdin: str = "",
        input_file: SandboxFile | None = None,
    ) -> SandboxResult:
        if language not in SANDBOX_LANGUAGES:
            raise SandboxError("This language is not supported in the sandbox.")
        if not code.strip():
            raise SandboxError("There is no code to run.")
        api_language, label = SANDBOX_LANGUAGES[language]
        input_name_b64 = ""
        input_data_b64 = ""
        input_mode = "raw"
        if input_file is not None:
            data = input_file.content
            if len(data) > SANDBOX_INPUT_MAX_BYTES:
                raise SandboxError(
                    "The file is too large for the sandbox. "
                    f"The limit is {SANDBOX_INPUT_MAX_BYTES // (1024 * 1024)} MiB."
                )
            best: tuple[str, bytes] | None = None
            for mode, candidate in (
                ("raw", data),
                ("xor", _encode_filter(data, "xor")),
                ("delta", _encode_filter(data, "delta")),
            ):
                packed = gzip.compress(candidate, compresslevel=9)
                if best is None or len(packed) < len(best[1]):
                    best = (mode, packed)
            if best is None:
                raise SandboxError("Could not prepare the attached file.")
            input_mode, packed = best
            input_name_b64 = base64.b64encode(
                input_file.filename.encode("utf-8")
            ).decode("ascii")
            input_data_b64 = base64.b64encode(packed).decode("ascii")
        token = secrets.token_hex(12)
        if language == "python":
            source = _wrap_python(
                code, token, input_name_b64, input_data_b64, input_mode
            )
        else:
            source = wrap_source(
                language,
                code,
                token,
                input_name_b64,
                input_data_b64,
                input_mode,
            )
        if input_file is not None and len(source) > MAX_SOURCE_CHARS:
            raise SandboxError(
                "The file is too large for the sandbox after compression. "
                "Try a smaller file."
            )

        form = {
            "source_code": source,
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

        stdout, extracted = _extract_files(_text(details.get("stdout")), token)
        files: tuple[SandboxFile, ...] = tuple(extracted)

        return SandboxResult(
            language=label,
            stdout=stdout,
            stderr=_text(details.get("stderr")),
            build_stderr=_text(details.get("build_stderr")),
            exit_code=_to_int(details.get("exit_code")),
            result=_text(details.get("result")),
            files=files,
            input_name=input_file.filename if input_file is not None else "",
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


def _format_size(size: int) -> str:
    if size < 1024:
        return f"{size} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size / (1024 * 1024):.1f} MB"


def _files_note(files: tuple[SandboxFile, ...]) -> str:
    if not files:
        return ""
    names = []
    for item in files:
        name = item.filename.replace("`", "'")
        if len(name) > 60:
            name = "..." + name[-57:]
        names.append(f"`{name}` ({_format_size(item.size)})")
    return "**Attached files:** " + ", ".join(names)


def format_result(result: SandboxResult, limit: int = RESULT_MAX_CHARS) -> str:
    """Turn a sandbox result into a short Discord message."""
    label = result.language
    notes = []
    if result.input_name:
        name = result.input_name.replace("`", "'")
        if len(name) > 60:
            name = "..." + name[-57:]
        notes.append(f"**Input file in the working folder:** `{name}`")
    files_note = _files_note(result.files)
    if files_note:
        notes.append(files_note)
    note = "\n".join(notes)
    body_limit = limit - (len(note) + 2) if note else limit

    def finish(text: str) -> str:
        return text + ("\n\n" + note if note else "")

    if result.result == "timeout":
        return finish(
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
            return finish(header + "\n(no output)")

    def build(texts: list[str]) -> str:
        parts = [header]
        for (title, _), text in zip(sections, texts):
            body = _code_block(text.strip("\n"))
            parts.append(f"**{title}**\n{body}")
        return "\n\n".join(parts)

    texts = [text for _, text in sections]
    answer = build(texts)
    if len(answer) > body_limit:
        overhead = len(answer) - sum(len(text.strip("\n")) for text in texts)
        budget = max(80, (body_limit - overhead) // len(sections))
        texts = [_shorten(text, budget) for text in texts]
        answer = build(texts)
        if len(answer) > body_limit:
            # Last resort: trim the longest text so the code fences stay closed.
            excess = len(answer) - body_limit
            longest = max(range(len(texts)), key=lambda index: len(texts[index]))
            texts[longest] = texts[longest][: max(20, len(texts[longest]) - excess)]
            answer = build(texts)
    return finish(answer)
