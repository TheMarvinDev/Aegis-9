# Aegis-9

Aegis-9 is a Discord bot that answers with **Qwen4 35B A3B Uncensored**. It uses an OpenAI-compatible Chat Completions API. Inferway is the default provider. The bot is written in Python. The repository also includes a classic dark ChatGPT-style web chat interface, inspired by LegacyGPT, that calls Qwen through a Cloudflare Worker. See [Web interface](#web-interface).

## Commands and chat

| How you talk to the bot | What happens |
| --- | --- |
| Any message in a channel | The bot reads the message and saves it to memory. It does not reply. |
| Ping the bot in a message | The bot answers the rest of the message. A ping with no text also gets an answer. |
| Reply to a bot message | The bot answers your reply and sees the message it sent. |
| `/ask prompt:<text>` | Sends your prompt to Qwen 4 and shows the answer in the channel. |
| `/forget` | Clears the stored chat memory for the current channel. Your message is only visible to you. |
| `/status` | Shows bot status: uptime, ping, model health, token counts, memory health and sandbox settings. Only you can see the answer. |
| `/sandbox language:<lang> code:<code> [stdin] [file]` | Runs a short code snippet in a remote sandbox and shows the output. You can also attach an input file. |
| `/bottalk state:<on or off>` | Owner only (Marvin). Turns bot talk on or off for the current channel. |
| `!bottalk on` or `!bottalk off` | The same as `/bottalk`, as a text command. Owner only. |

The bot only replies when you ping it or reply to one of its messages. It reads other channel messages to keep its memory, but it stays quiet. The bot ignores messages from itself. It ignores other bots too, unless bot talk is on. It does not read or answer plain messages in direct messages. Each message goes to the model with the name of the person who wrote it. Mentions of other people, roles and channels become readable names. Answers longer than Discord's 2,000 character limit are split into follow-up messages.

When the app is installed to your account with User Install, the slash commands `/ask`, `/forget`, `/status` and `/sandbox` also work in DMs, group DMs and servers that do not have the bot. See [Use the bot in DMs and My Apps](#use-the-bot-in-dms-and-my-apps). Plain-message replies, pings, `/bottalk` and `!bottalk` need a server that has the bot.

## Use the bot in DMs and My Apps

Discord user install lets you add the app to your own account. It then shows under **My Apps** and works wherever you are: in DMs with other people, in group DMs, and in servers that do not have the bot. Only slash commands work there. Discord does not let the app read or send plain messages in those places.

Setup steps:

1. Open the [Discord Developer Portal](https://discord.com/developers/applications), select your Aegis-9 app and open **Installation**.
2. Under **Installation Contexts**, turn on **User Install**. Keep **Guild Install** on so the bot still works in servers. Select **Save Changes**.
3. Under **Default Install Settings**, add the `applications.commands` scope for **User Install**. For **Guild Install**, keep `applications.commands` and `bot` with **Send Messages** and **Read Message History**.
4. Copy the **Discord Provided Link** from the Installation page and open it. Choose to install the app to your account (Add to My Apps).
5. Restart the bot host so it registers the commands again.
6. In Discord, open **My Apps** from your profile, or type `/` in any DM or group DM, and pick Aegis-9.

Which commands work in DMs, group DMs and My Apps:

- `/ask` sends a prompt to Qwen and shows the answer.
- `/forget` clears the stored memory for the current DM.
- `/status` shows the bot status.
- `/sandbox` runs a code snippet, with the same input file option.
- `/bottalk` stays server only, because it controls how the bot reads messages from other bots in a server channel.

Each DM has its own memory. The bot does not see plain messages in a DM, so it only saves prompts and answers from `/ask`. On startup the bot reads the app's install settings. If User Install is on, it marks the commands as user installable and allows DMs and group DMs. If User Install is off, the bot logs a warning and the commands stay server only.

Global slash commands can take up to an hour to appear after a change. If `DISCORD_GUILD_ID` is set, the bot also makes an instant copy in that server.

In a server that does not have the bot, Discord allows a public reply only if you can send messages there. If not, the interaction can fail or the reply is shown only to you. Ephemeral replies such as `/status` and `/forget` are always shown only to you.

## Bot talk

Bot talk lets Aegis-9 talk with other bots in a channel. It is off by default, so the bot ignores other bots.

Marvin is the owner of the bot. The owner Discord ID is hard-coded in `config.py` as `1532013096783057010`. Only the owner can change bot talk.

- Turn bot talk on: `/bottalk state:on` or `!bottalk on`.
- Turn bot talk off: `/bottalk state:off` or `!bottalk off`.

When bot talk is on, the bot reads messages from other bots and replies to them. It waits 5 seconds between bot replies in the same channel, so two bots do not answer each other in a loop. The setting is saved per channel in the memory database and lasts across restarts.

The bot knows Marvin is its owner. The model prompt says so.

## Status

Use `/status` to check the bot. Only you can see the answer. It shows:

- **Bot**: online state, uptime since the bot started, Discord gateway ping and server count.
- **Model**: model name, provider host, maximum answer tokens, thinking level, health (the result of the last model request) and the time the last answer took.
- **Tokens since bot start**: number of requests, failures, prompt tokens, completion tokens, total tokens and the token counts of the last answer. These numbers come from the `usage` field that the model API returns. They reset when the bot restarts.
- **Memory**: database health and file size, total stored messages, number of channels, stored messages in this channel, and how many messages and characters the next answer will use out of `MEMORY_MAX_CHARS`.
- **Sandbox and channel**: sandbox provider host, number of languages, maximum input file size and whether bot talk is on in this channel.

## Memory

The bot keeps a chat memory for each channel. It saves every channel message it reads and every answer it sends in a local database file, `aegis9_memory.db` by default. The memory lasts across bot restarts. The stored history has no size limit and old messages are not deleted, unless you run `/forget` or delete the file.

The model has a finite context window, so each answer uses only the newest stored messages that fit in `MEMORY_MAX_CHARS` characters (12,000 by default). If you run the bot on a host, put `MEMORY_DB_PATH` on a disk that lasts, not on a temporary disk.

Each message the bot reads is sent to the model and uses tokens. Use the bot in channels you can moderate.

## Sandbox

The bot can run short code snippets in a remote sandbox. Use the `/sandbox` command:

- `language`: the programming language. Choices are Python 3, JavaScript, Java, C, C++, C#, Ruby, PHP, Go, Rust, Kotlin, Swift, Scala, Perl and R.
- `code`: the code to run.
- `stdin` (optional): input text the program reads from standard input.
- `file` (optional): a file to put in the working folder before your code runs. Your code opens it by its file name. The answer shows which input file name was used.

The answer shows the exit code and the program output, or the error message. Long output is shortened to fit one Discord message. Code that runs too long stops with a timeout.

When code creates new files in its working folder, the bot sends them as Discord file attachments, in all 15 languages. It can attach up to 5 files per run. Up to 63 KiB in total is sent as is. Bigger files are compressed first with gzip on the raw bytes. If that is still too big and the file is 1 MiB or less, the bot also tries gzip on XOR-filtered bytes (each byte XORed with the byte before it) and on delta-filtered bytes (each byte minus the byte before it), and uses the smallest result. If the compressed result fits in the 63 KiB limit, the bot unpacks it and attaches the original file. Files over 10 MiB are not attached. Like input files, a bigger created file must shrink to about 70 KB after compression. Files that do not fit after compression show a `... was not attached: files are too large` note in the output. Files saved outside the working folder are not captured. Programs that stop immediately with a hard exit or crash before the code finishes may not attach their files. Very large text output can also push the file data out of the sandbox answer.

The bot sends the input file inside the sandbox code, so paiza.io sees it. The file is compressed with gzip, after trying no filter, an XOR filter and a delta filter, and the smallest result is used. Input files over 10 MiB are not accepted. paiza.io limits the sandbox code to 100,000 characters, so an accepted file must also shrink to about 70 KB after compression. Large text, CSV, log or other repetitive files usually do, but random data does not. A file that stays too large after compression is not sent and the bot shows a `too large` error instead. Input files and files the code creates count as separate things: the input file is not attached back to the answer.

By default the bot sends the code to the public paiza.io API with the free guest key. paiza.io is a third-party service, so do not put secrets or private data in sandbox code or input files. Set `SANDBOX_API_KEY` to use your own paiza.io key if the guest key is too busy. The model cannot start sandbox runs by itself; people start them with `/sandbox`.

## Web interface

The repository includes a responsive classic dark chat interface for AEGIS-9, designed after [LegacyGPT](https://github.com/Al33xxGubby3000/LegacyGPT). It uses a dark charcoal sidebar, alternating message rows, a darker background, a red AEGIS-9 mark, a centered model selector, Markdown with highlighted code blocks, classic starter cards, "Stop generating" and "Regenerate response" buttons, and Like / Dislike buttons on each assistant answer. Answers come from **Qwen** through a small Cloudflare Worker. The API key stays on the server.

The page is static and has no dependencies. It stores chats and settings in the browser's localStorage, with a separate key for each account and one for guests. When you send a message, it posts the recent conversation to `/api/chat` on the same site. The Worker in `worker.js` adds the AEGIS-9 system prompt and calls the OpenAI-compatible Qwen endpoint. The browser never sees `QWEN_API_KEY`.

You can attach text or code files to a message with the paperclip button or by dragging files onto the message box. Up to 5 files per message, up to 2 MB each. The first 10,000 characters of each file are sent to the model inside the message, and a note marks text that was cut short. Images and other binary files are not sent because this model reads text only. Attached files stay in this browser with the chat and show as file chips on the user message. The Worker accepts larger messages and keeps the newest messages that fit its limit.

Users can sign up or log in with Google or with their own email. The name and picture show in the sidebar and next to their messages. Email sign-up gets a profile picture from Gravatar for that address, or a generated avatar. The profile is stored in this browser only (`aegis9.account.v1`); there is no password and no server account. Google sign-in uses Google Identity Services and needs a public OAuth client ID in `GOOGLE_CLIENT_ID`. Without it, the account dialog shows a short setup note with a link to Google Cloud and email sign-up still works.

### Sync chats with a Google account

When you sign in with Google, your chats sync to Cloudflare and open on any device where you sign in with the same Google account. Email sign-up stays in this browser only, because there is no password or email check for it. The account dialog has a **Sign in with Google to sync** button for email profiles.

How it works:

- Local chats are kept per account in localStorage. Guest chats are moved into the account when you first sign in with Google or email in this browser.
- On sign-in, the page posts the chats and delete marks to `/api/history` with the Google access token. The Worker checks the token with Google, gets the stable Google user id (`sub`), and uses one Durable Object per user to merge and store the chats in SQLite. The reply is the merged history, so a new device gets the chats from the account.
- Changes push to `/api/history` about 2 seconds after you edit, rename, delete or finish an answer. The page also pulls changes when it loads, when you return to the tab or window, and every 30 seconds while the tab is open. Each chat has an `updatedAt` time and deletes are kept as short marks, so the newest copy wins and a delete on one device removes the chat on the others.
- Google access tokens last about one hour, so the page asks Google for a new token without a popup about 5 minutes before the old one ends, and again if the Worker rejects the token. This works while the Google session in the browser is still active. If Google needs a new sign-in, sync pauses and the account dialog shows **Reconnect Google**. Signing out clears the token and returns the page to guest chats; chats saved with Google stay in Cloudflare.
- Each chat sent for sync is capped at 1.5 MB and the request at 8 MB. Chats over the cap stay in this browser only.
- Local static preview (`python3 -m http.server`) has no `/api/history`, so Google sync needs the deployed Worker.

If `/api/chat` is not available (for example on `python3 -m http.server`), the page falls back to local demo answers and marks the reply as a local demo reply.

### Deploy on Cloudflare Workers

The repository is set up for Workers Builds. `wrangler.jsonc` declares the Worker `aegis-9`, uses `worker.js` as the entry point, and serves the static website from the repository root. `.assetsignore` keeps the Worker, Python bot, and configuration files out of the public website files.

If the Worker is already connected to this GitHub repository (Workers Builds):

1. Open the Worker `aegis-9` in the Cloudflare dashboard: **Workers & Pages -> aegis-9 -> Settings -> Variables and Secrets**.
2. Add `QWEN_API_KEY` as a **Secret**. Use the same Inferway key as the bot. This is required.
3. Optional variables: `QWEN_BASE_URL` (default `https://api.inferway.ai/v1`), `QWEN_MODEL` (default `qwen/qwen4-35b-a3b-uncensored`), `QWEN_MAX_TOKENS` (default `1200`), and `QWEN_REASONING_EFFORT` (default `none`).
4. Optional Google sign-in and chat sync: create an OAuth 2.0 **Web application** client ID in Google Cloud Console. Add `https://aegis-9.themarvin-dev.workers.dev` (and `http://localhost:8788` for local use) to **Authorized JavaScript origins**. Then add the client ID as a plain variable `GOOGLE_CLIENT_ID` in the Worker settings. The ID is public, not a secret. `wrangler.jsonc` also declares the `CHAT_HISTORY` Durable Object binding and its SQLite migration; `npx wrangler deploy` creates it on deploy, with no dashboard step. Chat sync needs the Durable Object support on the Cloudflare plan.
5. Save the variables and retry the latest deployment if the dashboard asks for a new deploy. Each push to `main` runs `npx wrangler deploy` and deploys the website, `/api/chat`, `/api/config` and `/api/history` together.
6. Open the Worker URL from the dashboard and send a message.

To connect a new Worker: open **Workers & Pages**, select **Create application**, then **Import a repository** / **Connect to Git**, choose `TheMarvinDev/Aegis-9`, keep the default deploy command `npx wrangler deploy`, and leave the build command empty. Then add `QWEN_API_KEY` as a Secret before testing chat.

Keep `QWEN_API_KEY` as an encrypted Secret. Never put it in `index.html`, `app.js`, `worker.js`, or any other file in the repository. For preview builds, add the secret to the preview environment too if you want live preview chat.

The `/api/chat` endpoint is public to anyone who visits the site. For a public deployment, add Cloudflare rate limiting or Turnstile if you want to control usage. The Worker limits request size, message count, and output tokens.

### Run locally

Static preview (uses the local demo fallback):

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

To run the full Worker locally with Wrangler, create a `.dev.vars` file in the project root. It is gitignored.

```dotenv
QWEN_API_KEY=inferway_your_api_key
```

Then run:

```bash
npx wrangler dev --port 8788
```

Open http://localhost:8788. You can add the optional Qwen variables to `.dev.vars` too. Never commit `.dev.vars`.

Web files:

- `index.html` — page shell, dialogs, inline icon and logo fallback.
- `styles.css` — classic dark LegacyGPT-style theme, layout and responsive rules.
- `markdown.js` — safe Markdown renderer and syntax highlighter.
- `responses.js` — starter cards and local fallback answers for Core and Redline.
- `app.js` — state, localStorage, chat list, file attachments, Qwen request, streaming, regenerate, feedback, account sign-up, copy and dialogs.
- `worker.js` — Cloudflare Worker entry point that serves `/api/chat`, `/api/config` and `/api/history`, keeps `QWEN_API_KEY` on the server, calls Qwen, verifies Google tokens, and holds the `ChatHistory` Durable Object that stores synced chats.
- `wrangler.jsonc` — Cloudflare Worker, Durable Object binding and migration, and static asset settings.
- `.assetsignore` — files kept out of the public static website upload.
- `assets/aegis-mark.svg` — red AEGIS-9 mark used on the assistant avatar and emblem. Each mark also has an inline SVG fallback.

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
5. Open **Installation**. Under **Installation Contexts**, turn on **Guild Install** and **User Install**, then select **Save Changes**.
   - For **User Install**, add the `applications.commands` scope under **Default Install Settings**. This lets you add the app to your account under **My Apps**.
   - For **Guild Install**, select the `applications.commands` and `bot` scopes. Under bot permissions, select **Send Messages** and **Read Message History**.
   - Copy the **Discord Provided Link** from this page. Open it to install the app to a server or to your account.
6. Open **OAuth2 -> URL Generator**. Select the `bot` and `applications.commands` scopes. Under bot permissions, select **Send Messages** and **Read Message History**.
7. Open the generated URL and add the bot to your server.

To make the slash commands appear at once in your server, turn on Developer Mode in Discord, right-click your server, choose **Copy Server ID**, and put it in `DISCORD_GUILD_ID`. The bot always registers the commands globally too, which is needed for DMs and **My Apps**. Global commands can take up to an hour to appear.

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

The bot logs in and registers its slash commands (`/ask`, `/forget`, `/status`, `/sandbox`, `/bottalk`) globally, so they can appear in servers, in DMs with the bot and, with User Install, in **My Apps**. If `DISCORD_GUILD_ID` is set, the bot also makes an instant copy in that server. Global commands can take up to an hour to appear. Plain messages work right away in channels the bot can read.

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
| `DISCORD_GUILD_ID` | No | — | Server ID for an instant copy of the slash commands in that server. Global registration always runs, for DMs and My Apps. |
| `MEMORY_DB_PATH` | No | `aegis9_memory.db` | File where the bot keeps chat memory. |
| `MEMORY_MAX_CHARS` | No | `12000` | Maximum past chat text sent to the model per answer. |
| `SANDBOX_URL` | No | `https://api.paiza.io` | Code sandbox API base URL for `/sandbox`. |
| `SANDBOX_API_KEY` | No | `guest` | paiza.io API key for `/sandbox`. The guest key has low rate limits. |

## Project files

```text
main.py             Discord client, /ask, /forget, /status, /sandbox and /bottalk commands, user install and DM support, chat replies
qwen.py             Qwen API client, token usage and health tracking
sandbox.py          Remote code sandbox client, input files and result formatting
sandbox_files.py    Per-language wrappers that collect files created by /sandbox code
config.py           Environment variable loading and checks
formatting.py       Long answer splitting for Discord messages
memory.py           Chat memory stored in a local SQLite file, with stats for /status
index.html          Web interface page shell and dialogs
styles.css          Web interface theme and layout
markdown.js         Web Markdown renderer and syntax highlighter
responses.js        Web starter cards and local fallback answers
app.js              Web state, per-account storage, Google chat sync, Qwen request, streaming and interactions
worker.js           Cloudflare Worker entry point, /api/chat, /api/config and /api/history routes, plus the ChatHistory Durable Object
wrangler.jsonc      Workers Builds, Durable Object binding, and static assets configuration
.assetsignore       Files kept out of the public static asset upload
assets/aegis-mark.svg  Red AEGIS-9 mark for the web interface
```

Run `python -m py_compile main.py qwen.py config.py formatting.py memory.py sandbox.py sandbox_files.py` to syntax-check the source files.

## Note about the model

Qwen4 35B A3B Uncensored has had much of its refusal behavior removed from the model weights. It can produce content that is offensive, wrong, or against server rules. You and your moderators are responsible for where you allow `/ask` to be used, and for following Discord's Terms of Service and applicable law. Keep the bot's answers in channels you can moderate.
