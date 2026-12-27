"""Aegis-9: a Discord bot powered by Qwen 4 uncensored."""

from __future__ import annotations

import asyncio
import io
import logging
import math
import re
import sys
import time
from urllib.parse import urlparse

import discord
from discord import app_commands

from config import (
    BOTTALK_COOLDOWN_SECONDS,
    OWNER_ID,
    OWNER_NAME,
    Config,
    ConfigError,
    load_config,
)
from formatting import split_message
from memory import MemoryStore
from qwen import QwenClient, QwenError
from sandbox import (
    SANDBOX_INPUT_MAX_BYTES,
    SANDBOX_LANGUAGES,
    SandboxClient,
    SandboxError,
    SandboxFile,
    format_result,
)

log = logging.getLogger("aegis9")

PROMPT_MAX_LENGTH = 6000
SANDBOX_CODE_MAX_LENGTH = 4000
SANDBOX_STDIN_MAX_LENGTH = 1000
PING_ONLY_TEXT = "(pinged you with no other text)"
BOTTALK_FLAG = "bottalk"
BOTTALK_COMMAND = "!bottalk"


def user_message_for(error: QwenError) -> str:
    status = error.status
    if status in (400, 404):
        return "The model API rejected the request. Check QWEN_MODEL and QWEN_BASE_URL on the bot host."
    if status in (401, 403):
        return "The model API rejected the API key. Check QWEN_API_KEY on the bot host."
    if status == 402:
        return "The model API key is out of credit. Top up the provider account and try again."
    if status == 429:
        return "The model API is rate limited right now. Try again in a moment."
    if status == 504:
        return "The model took too long to answer. Try again."
    if status >= 500:
        return "The model API is unavailable right now. Try again in a moment."
    return f"The model API returned an error (HTTP {status}). Check the bot logs."


def _duration_text(seconds: float) -> str:
    seconds = max(0, int(seconds))
    days, rest = divmod(seconds, 86400)
    hours, rest = divmod(rest, 3600)
    minutes, secs = divmod(rest, 60)
    if days:
        return f"{days}d {hours}h {minutes}m"
    if hours:
        return f"{hours}h {minutes}m {secs}s"
    if minutes:
        return f"{minutes}m {secs}s"
    return f"{secs}s"


def _size_text(size: int) -> str:
    if size < 1024:
        return f"{size} B"
    if size < 1024 * 1024:
        return f"{size / 1024:.1f} KB"
    return f"{size / (1024 * 1024):.2f} MB"


def safe_attachment_name(name: str, used: set[str]) -> str:
    """Make a sandbox file name safe to add as a Discord attachment."""
    base = (name or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    base = re.sub(r'[\x00-\x1f\x7f:*?"<>|]', "_", base).strip(" .") or "file"
    if len(base) > 80:
        stem, dot, ext = base.rpartition(".")
        if dot and 0 < len(ext) <= 10:
            base = stem[: 80 - len(ext) - 1] + "." + ext
        else:
            base = base[:80]
    candidate = base
    counter = 1
    while candidate.lower() in used:
        counter += 1
        stem, dot, ext = base.rpartition(".")
        if dot and 0 < len(ext) <= 10:
            candidate = f"{stem[:60]}-{counter}.{ext}"
        else:
            candidate = f"{base[:60]}-{counter}"
    used.add(candidate.lower())
    return candidate


class AegisClient(discord.Client):
    def __init__(
        self,
        config: Config,
        qwen: QwenClient,
        memory: MemoryStore | None = None,
        sandbox: SandboxClient | None = None,
    ) -> None:
        intents = discord.Intents.default()
        intents.guild_messages = True
        intents.message_content = True
        super().__init__(intents=intents)
        self.config = config
        self.qwen = qwen
        self.memory = memory or MemoryStore(config.memory_db_path)
        self.sandbox = sandbox if sandbox is not None else SandboxClient()
        self.tree = app_commands.CommandTree(self)
        self._channel_locks: dict[int, asyncio.Lock] = {}
        self._bottalk_last: dict[int, float] = {}
        self._started_at = time.monotonic()
        self._register_commands()

    def _lock_for(self, channel_id: int) -> asyncio.Lock:
        lock = self._channel_locks.get(channel_id)
        if lock is None:
            lock = asyncio.Lock()
            self._channel_locks[channel_id] = lock
        return lock

    def _register_commands(self) -> None:
        @self.tree.command(name="ask", description="Ask Aegis-9 a question")
        @app_commands.describe(prompt="The question or task for Qwen 4")
        async def ask(
            interaction: discord.Interaction,
            prompt: app_commands.Range[str, 1, PROMPT_MAX_LENGTH],
        ) -> None:
            prompt = prompt.strip()
            if not prompt:
                await interaction.response.send_message(
                    "Give me a prompt to answer.", ephemeral=True
                )
                return

            try:
                await interaction.response.defer()
            except discord.HTTPException:
                log.exception("Could not acknowledge /ask")
                return

            channel_id = interaction.channel_id or 0
            author = self._author_name(interaction.user)
            line = f"{author}: {prompt}"

            try:
                async with self._lock_for(channel_id):
                    history = await self.memory.history(
                        channel_id,
                        max(0, self.config.memory_max_chars - len(line)),
                    )
                    answer = await self.qwen.ask(line, history=history)
                    await self.memory.add(channel_id, "user", author, prompt)
                    await self.memory.add(channel_id, "assistant", "", answer)
            except QwenError as error:
                log.error("Qwen API request failed: %s", error)
                await self._edit_reply(interaction, user_message_for(error))
                return
            except Exception:
                log.exception("Unexpected error while asking the model")
                await self._edit_reply(
                    interaction,
                    "Something went wrong while contacting the model. Check the bot logs.",
                )
                return

            try:
                chunks = split_message(answer)
                await interaction.edit_original_response(
                    content=chunks[0] if chunks else "(The model returned an empty answer.)"
                )
                for chunk in chunks[1:]:
                    await interaction.followup.send(chunk)
            except discord.HTTPException:
                log.exception("Could not send the answer to Discord")

        @self.tree.command(
            name="forget", description="Clear the stored chat memory for this channel"
        )
        async def forget(interaction: discord.Interaction) -> None:
            try:
                removed = await self.memory.clear(interaction.channel_id or 0)
            except Exception:
                log.exception("Could not clear the chat memory")
                await interaction.response.send_message(
                    "I could not clear the memory. Check the bot logs.", ephemeral=True
                )
                return
            await interaction.response.send_message(
                f"I forgot {removed} stored message(s) in this channel.", ephemeral=True
            )

        @self.tree.command(
            name="status",
            description="Show Aegis-9 status: model, memory, tokens and health",
        )
        async def status(interaction: discord.Interaction) -> None:
            try:
                await interaction.response.defer(ephemeral=True)
            except discord.HTTPException:
                log.exception("Could not acknowledge /status")
                return
            embed = await self._status_embed(interaction.channel_id or 0)
            try:
                await interaction.edit_original_response(embed=embed)
            except discord.HTTPException:
                log.exception("Could not send the status answer")

        @self.tree.command(
            name="sandbox",
            description="Run a short code snippet in a safe sandbox",
        )
        @app_commands.describe(
            language="Programming language",
            code="The code to run",
            stdin="Optional input text the program reads",
            file="Optional file to put in the sandbox working folder",
        )
        @app_commands.choices(
            language=[
                app_commands.Choice(name=label, value=value)
                for value, (_language_id, label) in SANDBOX_LANGUAGES.items()
            ]
        )
        async def sandbox(
            interaction: discord.Interaction,
            language: app_commands.Choice[str],
            code: app_commands.Range[str, 1, SANDBOX_CODE_MAX_LENGTH],
            stdin: str = "",
            file: discord.Attachment | None = None,
        ) -> None:
            code = code.strip()
            if not code:
                await interaction.response.send_message(
                    "Give me some code to run.", ephemeral=True
                )
                return
            if file is not None and file.size > SANDBOX_INPUT_MAX_BYTES:
                await interaction.response.send_message(
                    "That file is too large for the sandbox. "
                    f"The limit is {SANDBOX_INPUT_MAX_BYTES // (1024 * 1024)} MiB.",
                    ephemeral=True,
                )
                return

            try:
                await interaction.response.defer()
            except discord.HTTPException:
                log.exception("Could not acknowledge /sandbox")
                return

            input_file = None
            if file is not None:
                try:
                    content = await file.read()
                except discord.HTTPException:
                    log.exception("Could not download the /sandbox input file")
                    await self._edit_reply(
                        interaction,
                        "I could not download the attached file. Try again.",
                    )
                    return
                if len(content) > SANDBOX_INPUT_MAX_BYTES:
                    await self._edit_reply(
                        interaction,
                        "That file is too large for the sandbox. "
                        f"The limit is {SANDBOX_INPUT_MAX_BYTES // (1024 * 1024)} MiB.",
                    )
                    return
                input_file = SandboxFile(
                    filename=safe_attachment_name(file.filename, set()),
                    content=content,
                )

            try:
                result = await self.sandbox.run(
                    language.value,
                    code,
                    stdin=(stdin or "").strip()[:SANDBOX_STDIN_MAX_LENGTH],
                    input_file=input_file,
                )
            except SandboxError as error:
                log.error(
                    "Sandbox request failed: %s (%s)",
                    error,
                    error.detail or "no details",
                )
                await self._edit_reply(interaction, str(error))
                return
            except Exception:
                log.exception("Unexpected error while running sandbox code")
                await self._edit_reply(
                    interaction,
                    "Something went wrong in the sandbox. Check the bot logs.",
                )
                return

            try:
                chunks = split_message(format_result(result))
                if not chunks:
                    chunks = ["(The sandbox returned no output.)"]
                used_names: set[str] = set()
                attachments = [
                    discord.File(
                        io.BytesIO(item.content),
                        filename=safe_attachment_name(item.filename, used_names),
                    )
                    for item in result.files
                ]
                if attachments:
                    await interaction.edit_original_response(
                        content=chunks[0], attachments=attachments
                    )
                else:
                    await interaction.edit_original_response(content=chunks[0])
                for chunk in chunks[1:]:
                    await interaction.followup.send(chunk)
            except discord.HTTPException:
                log.exception("Could not send the sandbox result to Discord")

        @self.tree.command(
            name="bottalk",
            description="Let Aegis-9 talk with other bots in this channel (owner only)",
        )
        @app_commands.allowed_contexts(
            guilds=True, dms=False, private_channels=False
        )
        @app_commands.describe(state="Turn bot talk on or off in this channel")
        @app_commands.choices(
            state=[
                app_commands.Choice(name="on", value="on"),
                app_commands.Choice(name="off", value="off"),
            ]
        )
        async def bottalk(
            interaction: discord.Interaction,
            state: app_commands.Choice[str],
        ) -> None:
            if interaction.user.id != OWNER_ID:
                await interaction.response.send_message(
                    f"Only {OWNER_NAME}, the owner, can use this command.",
                    ephemeral=True,
                )
                return
            enabled = state.value == "on"
            channel_id = interaction.channel_id or 0
            try:
                await self.memory.set_flag(BOTTALK_FLAG, channel_id, enabled)
            except Exception:
                log.exception("Could not save the bot talk setting")
                await interaction.response.send_message(
                    "I could not save the bot talk setting. Check the bot logs.",
                    ephemeral=True,
                )
                return
            await interaction.response.send_message(
                self._bottalk_text(enabled), ephemeral=True
            )

    async def _status_embed(self, channel_id: int) -> discord.Embed:
        uptime = time.monotonic() - self._started_at
        latency = float(self.latency or 0.0)
        if math.isfinite(latency) and latency > 0:
            ping_text = f"{latency * 1000:.0f} ms"
        else:
            ping_text = "not measured yet"
        model_host = (
            urlparse(self.config.qwen_base_url).netloc or self.config.qwen_base_url
        )
        sandbox_host = (
            urlparse(self.config.sandbox_url).netloc or self.config.sandbox_url
        )

        if self.qwen.last_error:
            model_health = "Error: " + self.qwen.last_error[:200]
        elif self.qwen.requests:
            model_health = "OK"
        else:
            model_health = "No request yet"
        last_answer = (
            f"{self.qwen.last_latency:.1f} s"
            if self.qwen.last_latency is not None
            else "none yet"
        )

        memory_error = ""
        stats: dict[str, int] | None = None
        try:
            stats = await self.memory.stats(
                channel_id, self.config.memory_max_chars
            )
        except Exception as error:
            log.exception("Could not read the memory stats")
            memory_error = str(error)[:200]

        bottalk = False
        try:
            bottalk = await self.memory.get_flag(BOTTALK_FLAG, channel_id)
        except Exception:
            log.exception("Could not read the bot talk setting")

        embed = discord.Embed(
            title="Aegis-9 status",
            color=discord.Color.from_rgb(229, 57, 53),
        )

        embed.add_field(
            name="Bot",
            value=(
                f"Online: yes\n"
                f"Uptime: {_duration_text(uptime)}\n"
                f"Gateway ping: {ping_text}\n"
                f"Servers: {len(self.guilds)}"
            ),
            inline=True,
        )
        embed.add_field(
            name="Model",
            value=(
                f"Name: `{self.config.qwen_model}`\n"
                f"Provider: `{model_host}`\n"
                f"Max answer tokens: {self.config.qwen_max_tokens:,}\n"
                f"Thinking: {self.config.qwen_reasoning_effort}\n"
                f"Health: {model_health}\n"
                f"Last answer: {last_answer}"
            ),
            inline=False,
        )

        if self.qwen.usage_reported:
            tokens_text = (
                f"Requests: {self.qwen.requests:,} "
                f"(failures: {self.qwen.failures:,})\n"
                f"Prompt: {self.qwen.prompt_tokens:,}\n"
                f"Completion: {self.qwen.completion_tokens:,}\n"
                f"Total: {self.qwen.total_tokens:,}\n"
                f"Last answer: {self.qwen.last_prompt_tokens:,} in, "
                f"{self.qwen.last_completion_tokens:,} out"
            )
        else:
            tokens_text = (
                f"Requests: {self.qwen.requests:,} "
                f"(failures: {self.qwen.failures:,})\n"
                "The model API has not reported token counts yet."
            )
        embed.add_field(name="Tokens since bot start", value=tokens_text, inline=False)

        if stats is not None:
            limit = self.config.memory_max_chars
            used = stats["context_chars"]
            percent = (used / limit * 100) if limit > 0 else 0.0
            memory_text = (
                f"Database: OK, {_size_text(stats['db_bytes'])}\n"
                f"Stored messages: {stats['total_messages']:,} "
                f"in {stats['channels']:,} channel(s)\n"
                f"This channel: {stats['channel_messages']:,} message(s)\n"
                f"Context for next answer: {stats['context_messages']:,} message(s), "
                f"{used:,} / {limit:,} chars ({percent:.0f}%)"
            )
        else:
            memory_text = "Database: error, " + (memory_error or "unknown error")
        embed.add_field(name="Memory", value=memory_text, inline=False)

        embed.add_field(
            name="Sandbox and channel",
            value=(
                f"Sandbox provider: `{sandbox_host}`\n"
                f"Languages: {len(SANDBOX_LANGUAGES)}\n"
                f"Max input file: {_size_text(SANDBOX_INPUT_MAX_BYTES)}\n"
                f"Bot talk in this channel: {'on' if bottalk else 'off'}"
            ),
            inline=False,
        )
        embed.set_footer(
            text="Token counts and uptime reset when the bot restarts. "
            "Only you can see this message."
        )
        return embed

    @staticmethod
    def _bottalk_text(enabled: bool) -> str:
        if enabled:
            return (
                "Bot talk is on in this channel. I will reply to other bots, "
                f"with a {int(BOTTALK_COOLDOWN_SECONDS)} second cooldown."
            )
        return "Bot talk is off in this channel."

    @staticmethod
    def _parse_bottalk_command(content: str) -> str | None:
        parts = (content or "").strip().split()
        if not parts or parts[0].lower() != BOTTALK_COMMAND:
            return None
        if len(parts) == 2 and parts[1].lower() in ("on", "off"):
            return parts[1].lower()
        return "invalid"

    async def _handle_bottalk_command(
        self, message: discord.Message, command: str
    ) -> None:
        if message.author.id != OWNER_ID:
            await self._send(
                message,
                f"Only {OWNER_NAME}, the owner, can turn bot talk on or off.",
            )
            return
        if command == "invalid":
            await self._send(
                message, f"Use `{BOTTALK_COMMAND} on` or `{BOTTALK_COMMAND} off`."
            )
            return
        enabled = command == "on"
        try:
            await self.memory.set_flag(BOTTALK_FLAG, message.channel.id, enabled)
        except Exception:
            log.exception("Could not save the bot talk setting")
            await self._send(
                message, "I could not save the bot talk setting. Check the bot logs."
            )
            return
        await self._send(message, self._bottalk_text(enabled))

    async def on_message(self, message: discord.Message) -> None:
        if self.user is None or message.author.id == self.user.id:
            return
        if message.guild is None:
            return

        channel_id = message.channel.id

        if not message.author.bot:
            command = self._parse_bottalk_command(message.content)
            if command is not None:
                await self._handle_bottalk_command(message, command)
                return
        else:
            try:
                if not await self.memory.get_flag(BOTTALK_FLAG, channel_id):
                    return
            except Exception:
                log.exception("Could not read the bot talk setting")
                return

        mentioned = any(user.id == self.user.id for user in message.mentions)
        text = self._message_text(message)
        reply_target = await self._reply_target(message)
        author = self._author_name(message.author)
        triggered = mentioned or reply_target is not None or message.author.bot

        if not triggered:
            if text:
                try:
                    async with self._lock_for(channel_id):
                        await self.memory.add(channel_id, "user", author, text)
                except Exception:
                    log.exception("Could not save the chat message")
            return

        if message.author.bot:
            if not text:
                return
            now = time.monotonic()
            last = self._bottalk_last.get(channel_id)
            if last is not None and now - last < BOTTALK_COOLDOWN_SECONDS:
                return
            self._bottalk_last[channel_id] = now
        elif not text:
            text = PING_ONLY_TEXT

        plain_line = f"{author}: {text}"

        context = self._reply_context(reply_target)
        prompt = f"{context}\n\n{plain_line}" if context else plain_line

        log.info(
            "Answering message from %s in #%s.",
            message.author,
            getattr(message.channel, "name", "unknown"),
        )
        try:
            async with self._lock_for(channel_id):
                history = await self.memory.history(
                    channel_id,
                    max(0, self.config.memory_max_chars - len(prompt)),
                )
                async with message.channel.typing():
                    answer = await self.qwen.ask(prompt, history=history)
                await self.memory.add(channel_id, "user", author, text)
                await self.memory.add(channel_id, "assistant", "", answer)
        except QwenError as error:
            log.error("Qwen API request failed: %s", error)
            await self._send(message, user_message_for(error))
            return
        except Exception:
            log.exception("Unexpected error while asking the model")
            await self._send(
                message,
                "Something went wrong while contacting the model. Check the bot logs.",
            )
            return

        chunks = split_message(answer)
        if not chunks:
            chunks = ["(The model returned an empty answer.)"]
        for chunk in chunks:
            await self._send(message, chunk)

    @staticmethod
    def _author_name(user: object) -> str:
        display_name = getattr(user, "display_name", None)
        if isinstance(display_name, str) and display_name.strip():
            return display_name.strip()
        name = getattr(user, "name", "")
        return str(name)

    def _message_text(self, message: discord.Message) -> str:
        content = message.content or ""
        if self.user is not None:
            own_mention = re.compile(rf"<@!?{self.user.id}>\s*")
            content = own_mention.sub("", content)

        for user in message.mentions:
            if self.user is not None and user.id == self.user.id:
                continue
            name = self._author_name(user)
            content = content.replace(f"<@{user.id}>", f"@{name}")
            content = content.replace(f"<@!{user.id}>", f"@{name}")

        for role in message.role_mentions:
            content = content.replace(f"<@&{role.id}>", f"@{role.name}")

        for channel in message.channel_mentions:
            content = content.replace(f"<#{channel.id}>", f"#{channel.name}")

        return content.strip()

    async def _reply_target(
        self, message: discord.Message
    ) -> discord.Message | None:
        reference = message.reference
        if reference is None:
            return None

        target = reference.resolved
        if target is None and reference.message_id is not None:
            try:
                target = await message.channel.fetch_message(reference.message_id)
            except discord.HTTPException:
                return None

        if not isinstance(target, discord.Message) or self.user is None:
            return None
        if target.author.id != self.user.id:
            return None
        return target

    @staticmethod
    def _reply_context(target: discord.Message | None) -> str:
        if target is None:
            return ""
        text = (target.content or "").strip()
        if not text:
            return ""
        return "You (Aegis-9) wrote this earlier in the channel:\n" + text[:2000]

    @staticmethod
    async def _send(message: discord.Message, content: str) -> None:
        try:
            await message.reply(content, mention_author=False)
        except discord.HTTPException:
            log.exception("Could not send the answer to Discord")

    @staticmethod
    async def _edit_reply(interaction: discord.Interaction, content: str) -> None:
        try:
            await interaction.edit_original_response(content=content)
        except discord.HTTPException:
            log.exception("Could not send the error message")

    async def _configure_command_scopes(self) -> bool:
        """Allow user install and DM use when the app enables them."""
        guild_install = True
        user_install = False
        try:
            app_info = await self.application_info()
        except Exception as error:
            log.warning("Could not read the app install settings: %s", error)
        else:
            guild_install = app_info.guild_integration_config is not None
            user_install = app_info.user_integration_config is not None
            if not guild_install and not user_install:
                guild_install = True
        self.tree.allowed_installs = app_commands.AppInstallationType(
            guild=guild_install, user=user_install
        )
        self.tree.allowed_contexts = app_commands.AppCommandContext(
            guild=True,
            dm_channel=True,
            private_channel=user_install,
        )
        if user_install:
            log.info(
                "User Install is on. Slash commands work in servers, DMs "
                "and My Apps."
            )
        else:
            log.warning(
                "User Install is off in the Discord Developer Portal. Turn on "
                "User Install in your app's Installation page, then restart "
                "the bot to use slash commands in DMs and My Apps."
            )
        return user_install

    async def setup_hook(self) -> None:
        await self._configure_command_scopes()
        await self.tree.sync()
        log.info(
            "Slash commands /ask, /forget, /status, /sandbox and /bottalk registered "
            "globally. Global commands can take up to an hour to appear."
        )
        if self.config.discord_guild_id is not None:
            guild = discord.Object(id=self.config.discord_guild_id)
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)
            log.info(
                "Slash commands also registered in server %s for instant updates.",
                self.config.discord_guild_id,
            )

    async def on_ready(self) -> None:
        log.info("Aegis-9 is online as %s. Model: %s", self.user, self.config.qwen_model)


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    logging.getLogger("discord").setLevel(logging.WARNING)
    logging.getLogger("aiohttp").setLevel(logging.WARNING)

    try:
        config = load_config()
    except ConfigError as error:
        print(error, file=sys.stderr)
        return 1

    qwen = QwenClient(
        api_key=config.qwen_api_key,
        base_url=config.qwen_base_url,
        model=config.qwen_model,
        max_tokens=config.qwen_max_tokens,
        reasoning_effort=config.qwen_reasoning_effort,
    )
    memory = MemoryStore(config.memory_db_path)
    sandbox = SandboxClient(
        base_url=config.sandbox_url, api_key=config.sandbox_api_key
    )
    client = AegisClient(config, qwen, memory, sandbox)

    try:
        client.run(config.discord_token, log_handler=None)
    except discord.LoginFailure:
        log.error("Discord login failed. Check DISCORD_TOKEN on the bot host.")
        return 1
    except discord.PrivilegedIntentsRequired:
        log.error(
            "Discord login failed. Turn on Message Content Intent in the Discord "
            "Developer Portal: your app -> Bot -> Privileged Gateway Intents."
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
