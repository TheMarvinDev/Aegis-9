"""Aegis-9: a Discord bot powered by Qwen 4 uncensored."""

from __future__ import annotations

import logging
import sys

import discord
from discord import app_commands

from config import Config, ConfigError, load_config
from formatting import split_message
from qwen import QwenClient, QwenError

log = logging.getLogger("aegis9")

PROMPT_MAX_LENGTH = 6000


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


class AegisClient(discord.Client):
    def __init__(self, config: Config, qwen: QwenClient) -> None:
        super().__init__(intents=discord.Intents.default())
        self.config = config
        self.qwen = qwen
        self.tree = app_commands.CommandTree(self)
        self._register_commands()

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

            try:
                answer = await self.qwen.ask(prompt)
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

    @staticmethod
    async def _edit_reply(interaction: discord.Interaction, content: str) -> None:
        try:
            await interaction.edit_original_response(content=content)
        except discord.HTTPException:
            log.exception("Could not send the error message")

    async def setup_hook(self) -> None:
        if self.config.discord_guild_id is not None:
            guild = discord.Object(id=self.config.discord_guild_id)
            self.tree.copy_global_to(guild=guild)
            await self.tree.sync(guild=guild)
            log.info(
                "Slash command /ask registered in server %s.",
                self.config.discord_guild_id,
            )
        else:
            await self.tree.sync()
            log.info(
                "Slash command /ask registered globally. "
                "Global commands can take up to an hour to appear."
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
    )
    client = AegisClient(config, qwen)

    try:
        client.run(config.discord_token, log_handler=None)
    except discord.LoginFailure:
        log.error("Discord login failed. Check DISCORD_TOKEN on the bot host.")
        return 1
    except discord.PrivilegedIntentsRequired:
        log.error(
            "Discord login failed. The bot needs no privileged intents; "
            "leave them turned off in the Discord Developer Portal."
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
