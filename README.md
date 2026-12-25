# Aegis-9

Aegis-9 is a Discord bot that answers with **Qwen4 35B A3B Uncensored**. It uses an OpenAI-compatible Chat Completions API. Inferway is the default provider. The bot is written in Python. The repository also includes a static crimson-themed web chat interface. See [Web interface](#web-interface).

## Commands and chat

| How you talk to the bot | What happens |
| --- | --- |
| Any message in a channel | The bot reads the message and saves it to memory. It does not reply. |
| Ping the bot in a message | The bot answers the rest of the message. A ping with no text also gets an answer. |
| Reply to a bot message | The bot answers your reply and sees the message it sent. |
| `/ask prompt:<text>` | Sends your prompt to Qwen 4 and shows the answer in the channel. |
| `/forget` | Clears the stored chat memory for the current channel. Your message is only visible to you. |
| `/bottalk state:<on or off>` | Owner only (Marvin). Turns bot talk on or off for the current channel. |
| `!bottalk on` or `!bottalk off` | The same as `/bottalk`, as a text command. Owner only. |

The bot only replies when you ping it or reply to one of its messages. It reads other channel messages to keep its memory, but it stays quiet. The bot ignores messages from itself. It ignores other bots too, unless bot talk is on. It does not answer direct messages. Each message goes to the model with the name of the person who wrote it. Mentions of other people, roles and channels become readable names. Answers longer than Discord's 2,000 character limit are split into follow-up messages.

## Bot talk

Bot talk lets Aegis-9 talk with other bots in a channel. It is off by default, so the bot ignores other bots.

Marvin is the owner of the bot. The owner Discord ID is hard-coded in `config.py` as `1532013096783057010`. Only the owner can change bot talk.

- Turn bot talk on: `/bottalk state:on` or `!bottalk on`.
- Turn bot talk off: `/bottalk state:off` or `!bottalk off`.

When bot talk is on, the bot reads messages from other bots and replies to them. It waits 5 seconds between bot replies in the same channel, so two bots do not answer each other in a loop. The setting is saved per channel in the memory database and lasts across restarts.

The bot knows Marvin is its owner. The model prompt says so.

## Memory

The bot keeps a chat memory for each channel. It saves every channel message it reads and every answer it sends in a local database file, `aegis9_memory.db` by default. The memory lasts across bot restarts. The stored history has no size limit and old messages are not deleted, unless you run `/forget` or delete the file.

The model has a finite context window, so each answer uses only the newest stored messages that fit in `MEMORY_MAX_CHARS` characters (12,000 by default). If you run the bot on a host, put `MEMORY_DB_PATH` on a disk that lasts, not on a temporary disk.

Each message the bot reads is sent to the model and uses tokens. Use the bot in channels you can moderate.

## Web interface

The repository includes a responsive, static web chat interface for AEGIS-9. It recreates the classic dark chat layout with a crimson theme: sidebar chat history, model selector, alternating message bands, Markdown with highlighted code blocks, starter cards, and simulated streaming with a stop button.

The web interface has no dependencies and makes no network calls. All chats and settings stay in the browser's localStorage (`aegis9.chat.state.v1`). Responses are simulated locally; the page does not call the Qwen API or Discord.

Run it locally from the repository root:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. You can also host the folder on any static web host.

Web files:

- `index.html` — page shell, dialogs, inline icon and logo fallback.
- `styles.css` — crimson theme, layout and responsive rules.
- `markdown.js` — safe Markdown renderer and syntax highlighter.
- `responses.js` — starter cards and simulated answers for Core and Redline.
- `app.js` — state, localStorage, chat list, streaming, copy and dialogs.
- `assets/aegis-mark.svg` — red AEGIS-9 mark used for the avatar and emblem. Each mark also has an inline SVG fallback.

## Setup

### 1. Get the Qwen 4 uncensored API key

Create a free account or sign in at [inferway.ai](https://inferway.ai), then create an API key in the console. The key starts with `inferway_`. Inferway has a free daily token tier for Qwen4 Uncensored and bills paid usage per token.

The default settings call:

- Base URL: `https://api.inferway.ai/v1`
- Model: `qwen/qwen4-35b-a3b-uncensored`

Qwen4 thinks before it answers, and the thinking uses the `QWEN_MAX_TOKENS` budget. In a long chat, the thinking can use all tokens, so the answer is empty. The bot sends `reasoning_effort: none` to turn thinking off and keep answers short. To turn thinking back on, set `QWEN_REASONING_EFFORT` to `low`, `medium` or `high`, and raise `QWEN_MAX_TOKENS` to fit both the thinking and the answer.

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
| `QWEN_REASONING_EFFORT` | No | `none` | Thinking level: `none`, `low`, `medium` or `high`. `none` stops empty answers. |
| `DISCORD_GUILD_ID` | No | — | Server ID for instant `/ask` registration. Empty means global. |
| `MEMORY_DB_PATH` | No | `aegis9_memory.db` | File where the bot keeps chat memory. |
| `MEMORY_MAX_CHARS` | No | `12000` | Maximum past chat text sent to the model per answer. |

## Project files

```text
main.py             Discord client, /ask, /forget and /bottalk commands, chat replies
qwen.py             Qwen API client
config.py           Environment variable loading and checks
formatting.py       Long answer splitting for Discord messages
memory.py           Chat memory stored in a local SQLite file
index.html          Web interface page shell and dialogs
styles.css          Web interface theme and layout
markdown.js         Web Markdown renderer and syntax highlighter
responses.js        Web starter cards and simulated answers
app.js              Web state, storage, streaming and interactions
assets/aegis-mark.svg  Red AEGIS-9 mark for the web interface
```

Run `python -m py_compile main.py qwen.py config.py formatting.py memory.py` to syntax-check the source files.

## Note about the model

Qwen4 35B A3B Uncensored has had much of its refusal behavior removed from the model weights. It can produce content that is offensive, wrong, or against server rules. You and your moderators are responsible for where you allow `/ask` to be used, and for following Discord's Terms of Service and applicable law. Keep the bot's answers in channels you can moderate.
