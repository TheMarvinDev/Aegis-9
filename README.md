# Aegis-9

Aegis-9 is a Discord bot that answers with **Qwen4 35B A3B Uncensored**. It uses an OpenAI-compatible Chat Completions API. Inferway is the default provider. The bot is written in Python.

## Commands and chat

| How you talk to the bot | What happens |
| --- | --- |
| Any message in a channel | The bot reads the message and replies with an answer. A ping is not needed. |
| Ping the bot in a message | The bot answers the rest of the message. |
| Reply to a bot message | The bot answers your reply and sees the message it sent. |
| `/ask prompt:<text>` | Sends your prompt to Qwen 4 and shows the answer in the channel. |

The bot ignores messages from itself and from other bots. It does not answer direct messages. Each call is independent; the bot does not keep a conversation history between calls. Answers longer than Discord's 2,000 character limit are split into follow-up messages.

Each message the bot reads is sent to the model and uses tokens. Use the bot in channels you can moderate.

## Setup

### 1. Get the Qwen 4 uncensored API key

Create a free account or sign in at [inferway.ai](https://inferway.ai), then create an API key in the console. The key starts with `inferway_`. Inferway has a free daily token tier for Qwen4 Uncensored and bills paid usage per token.

The default settings call:

- Base URL: `https://api.inferway.ai/v1`
- Model: `qwen/qwen4-35b-a3b-uncensored`

To use another OpenAI-compatible provider, such as OpenUncensored, change `QWEN_BASE_URL`, `QWEN_MODEL` and `QWEN_API_KEY` in `.env`. The URL and model ID must match that provider.

### 2. Create the Discord bot

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and select **New Application**.
2. Name it `Aegis-9` and create it.
3. Open **Bot**, select **Reset Token**, and copy the token. Put it in `DISCORD_TOKEN`.
4. Open **Bot -> Privileged Gateway Intents** and turn on **Message Content Intent**. The bot cannot read normal chat without it.
5. Open **OAuth2 -> URL Generator**. Select the `bot` and `applications.commands` scopes. Under bot permissions, select **Send Messages** and **Read Message History**.
6. Open the generated URL and add the bot to your server.

To make `/ask` appear at once, turn on Developer Mode in Discord, right-click your server, choose **Copy Server ID**, and put it in `DISCORD_GUILD_ID`. Without this ID, the bot registers `/ask` globally, which can take up to an hour.

### 3. Install and run

You need Python 3.10 or newer.

```bash
git clone https://github.com/TheMarvinDev/Aegis-9.git
cd Aegis-9
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

On Windows, use `.venv\Scripts\activate` to activate the environment and `copy .env.example .env` instead of `cp`.

Edit `.env` and fill in these values:

```dotenv
DISCORD_TOKEN=your_discord_bot_token
QWEN_API_KEY=inferway_your_api_key
DISCORD_GUILD_ID=your_server_id
```

Then start the bot:

```bash
python main.py
```

The bot logs in and registers `/ask`. The console shows when Aegis-9 is online. If `DISCORD_GUILD_ID` is empty, wait up to an hour for the global command to appear. Plain messages work right away in channels the bot can read.

On a host such as Railway, set the start command to `python main.py` and add the same environment variables in the service settings.

## Configuration

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DISCORD_TOKEN` | Yes | — | Bot token from the Discord Developer Portal. |
| `QWEN_API_KEY` | Yes | — | API key for the Qwen 4 uncensored model. |
| `QWEN_BASE_URL` | No | `https://api.inferway.ai/v1` | OpenAI-compatible API base URL. |
| `QWEN_MODEL` | No | `qwen/qwen4-35b-a3b-uncensored` | Model ID. |
| `QWEN_MAX_TOKENS` | No | `1200` | Maximum tokens in one answer. Lower it to limit spend. |
| `DISCORD_GUILD_ID` | No | — | Server ID for instant `/ask` registration. Empty means global. |

## Project files

```text
main.py         Discord client, /ask command and command registration
qwen.py         Qwen API client
config.py       Environment variable loading and checks
formatting.py   Long answer splitting for Discord messages
```

Run `python -m py_compile main.py qwen.py config.py formatting.py` to syntax-check the source files.

## Note about the model

Qwen4 35B A3B Uncensored has had much of its refusal behavior removed from the model weights. It can produce content that is offensive, wrong, or against server rules. You and your moderators are responsible for where you allow `/ask` to be used, and for following Discord's Terms of Service and applicable law. Keep the bot's answers in channels you can moderate.
