/* AEGIS-9 — local, simulated answers. No network calls. */
(function () {
  'use strict';

  const BT = '\x60';
  const FENCE = BT + BT + BT;

  const STARTERS = [
    {
      id: 'rag',
      icon: 'sparkles',
      title: 'Explain RAG',
      desc: 'A clear walkthrough of retrieval-augmented generation.',
      prompt: 'Explain how retrieval-augmented generation (RAG) works in plain terms, with a small pipeline example.',
    },
    {
      id: 'limiter',
      icon: 'code',
      title: 'Build a rate limiter',
      desc: 'Write a tested sliding-window limiter in Python.',
      prompt: 'Write a Python sliding-window rate limiter with tests.',
    },
    {
      id: 'launch',
      icon: 'calendar',
      title: 'Plan a 7-day launch',
      desc: 'Turn a developer tool release into a day-by-day plan.',
      prompt: 'Draft a 7-day launch plan for a developer tool.',
    },
    {
      id: 'debug',
      icon: 'bug',
      title: 'Debug a render loop',
      desc: 'Find an infinite React re-render and fix it.',
      prompt: 'Help me debug a React app that keeps re-rendering in an infinite loop.',
    },
  ];

  /* ------------------------------------------------------------ starter: RAG */

  const RAG_CORE = `**Retrieval-augmented generation (RAG)** gives a language model an open-book step. Before it answers, it finds relevant passages from your own documents and places them in the prompt.

### The pipeline

1. **Ingest** — split source documents into small, overlapping chunks.
2. **Embed** — turn each chunk into a vector that captures its meaning.
3. **Store** — save the vectors in an index that supports fast similarity search.
4. **Retrieve** — embed the user's question and fetch the top *k* closest chunks.
5. **Generate** — send the question and the retrieved passages to the model, with an instruction to answer only from that context.

${FENCE}text
Documents -> Chunk -> Embed -> Vector index
                                   |
Question --------------------> Retrieve top-k -> Prompt -> Model -> Answer
${FENCE}

### Why it works

RAG keeps knowledge outside the model weights. You can update one document and re-index it without fine-tuning. Citations also make answers easier to audit.

### Common failure points

- **Bad chunking** cuts a fact in half. Keep a little overlap between chunks.
- **Weak retrieval** returns plausible but irrelevant text. Hybrid search (vectors plus keywords) often helps.
- **Prompt drift** lets the model answer from memory. Tell it to say "I don't know" when the context is missing.

> Rule of thumb: measure retrieval quality first. If the right passage is not in the top results, no prompt can reliably save the answer.`;

  const RAG_REDLINE = `**RAG in one line:** search your own documents, paste the best matches into the prompt, then let the model answer from them.

1. Chunk the documents.
2. Embed and index the chunks.
3. Retrieve the closest chunks for the question.
4. Generate the answer with those chunks as context.

${FENCE}js
const context = await vectorStore.search(question, { topK: 4 });
const answer = await model.complete(buildPrompt(question, context));
${FENCE}

**Watch out:** bad chunks and weak retrieval cause most RAG failures, not the model. Measure retrieval hit rate before you tune the prompt.`;

  /* -------------------------------------------------------- starter: limiter */

  const LIMITER_CORE = `A **sliding-window rate limiter** keeps a timestamp for every allowed request and drops timestamps older than the window. That gives a precise limit: at most ${BT}limit${BT} requests in any rolling ${BT}window${BT} seconds.

${FENCE}python
import time
from collections import deque
from threading import Lock


class SlidingWindowLimiter:
    """Allow at most 'limit' calls per 'window' seconds."""

    def __init__(self, limit: int, window: float, clock=time.monotonic):
        if limit < 1 or window <= 0:
            raise ValueError("limit and window must be positive")
        self.limit = limit
        self.window = window
        self._clock = clock
        self._hits: deque[float] = deque()
        self._lock = Lock()

    def allow(self) -> bool:
        now = self._clock()
        with self._lock:
            cutoff = now - self.window
            while self._hits and self._hits[0] <= cutoff:
                self._hits.popleft()
            if len(self._hits) >= self.limit:
                return False
            self._hits.append(now)
            return True
${FENCE}

### Tests with a fake clock

${FENCE}python
def test_limits_and_recovers():
    now = 0.0
    limiter = SlidingWindowLimiter(limit=2, window=10, clock=lambda: now)

    assert limiter.allow() is True   # t=0
    now = 1.0
    assert limiter.allow() is True   # t=1
    assert limiter.allow() is False  # limit reached

    now = 10.1                      # t=0 expired, t=1 still active
    assert limiter.allow() is True
    assert limiter.allow() is False

    now = 11.1                      # t=1 expired
    assert limiter.allow() is True
${FENCE}

**Trade-offs**

- Memory grows with the limit, not with traffic.
- The ${BT}Lock${BT} makes it safe across threads. For several processes, move the window into Redis with a sorted set.
- To return retry timing, expose ${BT}window - (now - self._hits[0])${BT} when the limit is hit.`;

  const LIMITER_REDLINE = `Use a **sliding window** of timestamps. Drop old hits, count what is left, reject when the count reaches the limit.

${FENCE}python
import time
from collections import deque


class SlidingWindowLimiter:
    def __init__(self, limit, window, clock=time.monotonic):
        self.limit, self.window, self.clock = limit, window, clock
        self.hits = deque()

    def allow(self):
        now = self.clock()
        while self.hits and self.hits[0] <= now - self.window:
            self.hits.popleft()
        if len(self.hits) >= self.limit:
            return False
        self.hits.append(now)
        return True
${FENCE}

${FENCE}python
now = 0
limiter = SlidingWindowLimiter(2, 10, clock=lambda: now)
assert limiter.allow() and limiter.allow()
assert not limiter.allow()   # limit hit at t=0

now = 10.1
assert limiter.allow()       # first hit expired
${FENCE}

Add a ${BT}Lock${BT} for threads, or a Redis sorted set if several processes share the limit.`;

  /* --------------------------------------------------------- starter: launch */

  const LAUNCH_CORE = `Here is a focused **7-day launch plan** for a developer tool. It assumes a small team and a launch on the morning of day 7.

| Day | Focus | Deliverable |
| --- | --- | --- |
| 1 | Positioning | One-sentence promise, target user, and a demo script |
| 2 | Proof | Short docs quickstart, working sample, and a benchmark |
| 3 | Private beta | 15–25 hand-picked users, feedback form, and a triage list |
| 4 | Fix pass | Ship the top 3 blockers and freeze the feature set |
| 5 | Launch assets | Landing page, changelog, install guide, and 3 short posts |
| 6 | Dry run | Fresh-account install test, status page, and support rota |
| 7 | Launch | Publish everywhere, answer questions live, and track signups |

### Make it concrete

- **Pick one metric.** For a developer tool, ${BT}fresh install -> first successful run${BT} is a strong choice.
- **Write the demo before the landing page.** If the demo is boring, fix the product, not the copy.
- **Prepare the "no" list.** Decide now what you will not ship this week.

> Launch is a distribution event, not a finish line. Book a retrospective for day 8 and keep the feedback loop open.`;

  const LAUNCH_REDLINE = `**Ship in 7 days, not 7 weeks.**

| Day | Move | Done when |
| --- | --- | --- |
| 1 | Nail the promise and the 60-second demo | A stranger can repeat what it does |
| 2 | Publish a quickstart and one real example | Fresh install works in under 5 minutes |
| 3 | Give it to 20 developers | You have 5+ pieces of blunt feedback |
| 4 | Fix the top 3 blockers | No known install or crash bugs |
| 5 | Write the launch page and changelog | Page has a clear call to action |
| 6 | Dry-run on a clean machine | Install, run, and share all pass |
| 7 | Launch and answer every question | Signups and first-run rate are tracked |

**Rule:** protect the demo. Cut features, not polish on the first-run path.`;

  /* ---------------------------------------------------------- starter: debug */

  const DEBUG_CORE = `An infinite React re-render loop almost always comes from one of two places:

1. A ${BT}useEffect${BT} that updates state **and** depends on that state.
2. A new object, array, or function created on every render and placed in a dependency array.

### 1. Find the loop

Open React DevTools, enable **Highlight updates when components render**, and watch which component flashes without stopping. Then check its effects.

${FENCE}jsx
// Problem: the array literal is a new dependency on every render.
function Profile({ id }) {
  const [user, setUser] = useState(null);

  useEffect(() => {
    fetch("/api/users/" + id)
      .then((res) => res.json())
      .then(setUser);
  }, [{ id }]); // <-- new array every render
}
${FENCE}

### 2. Break the dependency

Depend on stable values only, and clean up the request.

${FENCE}jsx
function Profile({ id }) {
  const [user, setUser] = useState(null);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      const res = await fetch("/api/users/" + id, {
        signal: controller.signal,
      });
      if (res.ok) setUser(await res.json());
    }

    load().catch((error) => {
      if (error.name !== "AbortError") console.error(error);
    });

    return () => controller.abort();
  }, [id]); // primitive dependency: stable between renders
}
${FENCE}

### 3. Check the other usual suspects

- **State set inside render:** move ${BT}setState${BT} into an event handler or effect.
- **Object or function props:** wrap them with ${BT}useMemo${BT} or ${BT}useCallback${BT}, or define them outside the component.
- **Derived state:** if a value can be computed from props, compute it during render instead of mirroring it in state.
- **Context value:** pass a memoized object: ${BT}value={useMemo(() => ({ user, setUser }), [user])}${BT}.

> Quick test: temporarily remove one dependency at a time. The loop stops when you remove the dependency that changes on every render.`;

  const DEBUG_REDLINE = `Nine times out of ten, it is a ${BT}useEffect${BT} that depends on something new every render.

${FENCE}jsx
// Broken: "options" is a fresh object every render.
useEffect(() => {
  load(options);
}, [options]);
${FENCE}

**Fix the cause, not the symptom:**

${FENCE}jsx
// Stable primitive dependency.
useEffect(() => {
  load(id);
}, [id]);
${FENCE}

Other suspects:

- Calling ${BT}setState${BT} directly in the component body.
- Passing a new object or function as a prop or context value.
- Mirroring props in state, then updating that state in an effect.

**Fast diagnosis:** comment out effects one at a time, or watch in React DevTools which component never stops highlighting. The effect with the unstable dependency owns the loop.`;

  /* ------------------------------------------------------------ general sets */

  const pick = (function () {
    const next = Object.create(null);
    return function (key, list) {
      const index = next[key] || 0;
      next[key] = index + 1;
      return list[index % list.length];
    };
  })();

  const GREETING_REPLIES = [
    `Hey. I am **AEGIS-9**, your local interface for ideas, code, and plans. What do you want to work on?`,
    `Online and ready. Give me a question, a draft, or a task to break down.`,
    `Hello. Pick a starter card for a full answer, or type a question.`,
  ];

  const WHATSUP_REPLIES = [
    `Not much — just standing by and ready to help. What are you working on?`,
    `Systems are green on my side. What is on your mind?`,
    `Same as always: ready to break a problem into clear steps. What can I help with?`,
  ];

  const HOW_ARE_YOU_REPLIES = [
    `Running clean, thanks for asking. How about you?`,
    `All systems nominal. Ready to help — what are you working on?`,
    `Good. Clear desk and fresh context. What do you need?`,
  ];

  const FAREWELL_REPLIES = [
    `See you. Your chats stay saved in this browser for when you come back.`,
    `Take care. I will be here when you need another hand.`,
  ];

  const THANK_REPLIES = [
    `You're welcome. If you want to keep going, send the next piece and I will pick it up from there.`,
    `Any time. The thread is saved in this browser, so you can close it and return later.`,
  ];

  const ACK_REPLIES = [
    `Good. Tell me the next step when you are ready.`,
    `Noted. What do you want to do next?`,
  ];

  const JOKE_REPLIES = [
    `Why did the developer go broke? They used up all their cache.`,
    `There are two hard problems in software: cache invalidation, naming things, and off-by-one errors.`,
    `A SQL query walks into a bar, sees two tables, and asks: “Mind if I join you?”`,
  ];

  const IDENTITY_REPLIES = [
    `I am **AEGIS-9**, a local chat interface. These answers come from built-in scripts in this page, not from a live AI model.\n\nThe Discord bot is the part that calls Qwen for open-ended answers.`,
    `**AEGIS-9** here. In this web page I run fully in your browser: no server, no account, and no model API. The Discord bot is the version with the live Qwen model.`,
  ];

  const CREATOR_REPLIES = [
    `AEGIS-9 was built for **Marvin** as a Discord bot and this companion web interface. This page runs entirely in your browser.`,
  ];

  const CONNECTION_REPLIES = [
    `No. This web page is offline by design: it makes no network calls and stores chats only in this browser.\n\nFor live, open-ended answers, use the AEGIS-9 Discord bot, which calls Qwen.`,
    `Not here. The web demo uses local scripted answers only. The Discord bot uses Qwen when you ping it or reply to it.`,
  ];

  const CAPABILITY_REPLIES = [
    `Here is what this web demo can do well:\n\n- **Guided answers** — the four starter cards: RAG, a Python rate limiter, a 7-day launch plan, and a React re-render bug.\n- **Code samples** — retry helpers in JavaScript or Python.\n- **Planning and comparison** — a short framework for choices and next steps.\n- **Common topics** — short explanations such as APIs, HTTP, DNS, Git, Cloudflare, React, Python, SQL, and caches.\n- **Chat tools** — history, search, rename, copy, Markdown, and stop/start streaming.\n\nIt has no live AI model, so free-form questions get short local guidance. Use the Discord bot for full answers.`,
    `I am a local interface demo. Try a starter card for a full answer, or ask for code, a plan, a comparison, or one of the common topics. I can also answer basic questions about AEGIS-9 and host this chat in your browser.`,
  ];

  function smallTalkReply(clean) {
    const bare = clean.replace(/^(hi|hello|hey|hiya|heya|yo)\b[\s,!.]*/, '').trim();

    if (/^(what'?s up|whats up|wassup|sup|what'?s new|whats new|what'?s good|whats good|what are you (doing|up to)|what'?re you (doing|up to))\b/.test(bare)) {
      return pick('whatsup', WHATSUP_REPLIES);
    }
    if (/^(how are you|how are u|how r you|how r u|how'?s it going|how is it going|how have you been|how are things|how do you feel|how'?s your day|you (ok|okay|good)|hope you'?re (well|good))\b/.test(bare)) {
      return pick('howru', HOW_ARE_YOU_REPLIES);
    }
    if (/^(hi|hello|hey|hiya|heya|yo|greetings|good (morning|afternoon|evening|day))(?:\s+(there|again|bot|aegis(?:-9)?|friend|all|everyone))?[\s!,.?]*$/.test(clean)) {
      return pick('greet', GREETING_REPLIES);
    }
    if (/^(nice to meet you|pleased to meet you)\b/.test(clean)) {
      return pick('greet', GREETING_REPLIES);
    }
    if (/^(bye|goodbye|good bye|see (you|ya)( later| soon| around)?|later|good night|night|take care|cya)(?:\s+(aegis(?:-9)?|bot|for now))?[\s!,.?]*$/.test(clean)) {
      return pick('bye', FAREWELL_REPLIES);
    }
    if (/^(thanks|thank you|thank u|thx|ty|cheers|appreciate (it|that|you)|many thanks)(\s+(so much|a lot|again|for that|for this))*[\s!,.?]*$/.test(clean)) {
      return pick('thanks', THANK_REPLIES);
    }
    if (/^(nice|great|cool|awesome|perfect|got it|gotcha|ok|okay|alright|all right|sounds good|good|wonderful|amazing|love it|neat|lol|haha+)[\s!,.?]*$/.test(clean)) {
      return pick('ack', ACK_REPLIES);
    }
    if (/^(tell me|say|give me|know any) (a |some )?jokes?\b|^joke\b/.test(clean)) {
      return pick('joke', JOKE_REPLIES);
    }
    if (/^(who (are|r) (you|u)|what are you|what'?s? aegis[- ]?9|what is (this|aegis[- ]?9)|tell me about (yourself|aegis[- ]?9)|introduce yourself|describe yourself|what'?s your name|what is your name)\b/.test(clean)) {
      return pick('identity', IDENTITY_REPLIES);
    }
    if (/^(who (made|built|created|owns|designed) you|who is your (creator|owner|maker))\b/.test(clean)) {
      return pick('creator', CREATOR_REPLIES);
    }
    if (/^(what|which) (ai |language )?model\b|^are you (chatgpt|gpt|qwen|claude|gemini|an? (ai|bot|robot)|real|human|sentient)\b/.test(clean)) {
      return pick('identity', IDENTITY_REPLIES);
    }
    if (/^(are|is) (you|this|the (site|page|app)) (connected|online|live|using (an? )?(ai|model|api))\b|^do you have (internet|web|access|a model)\b|^can you (browse|search|access) (the )?(web|internet)\b|^are you connected to\b/.test(clean)) {
      return pick('connection', CONNECTION_REPLIES);
    }
    if (/^(what can you do|what do you do|what are your (features|skills|abilities)|how can you help|what should i ask)\b/.test(clean) || /^help\b[\s!,.?]*$/.test(clean)) {
      return pick('capability', CAPABILITY_REPLIES);
    }
    return null;
  }

  const COMPARE_CORE = `Here is a simple way to compare the options without getting lost in details.

| Question | What to look for |
| --- | --- |
| **Goal fit** | Which option solves the real constraint with the least extra work? |
| **Cost of change** | How hard is it to switch later if the first choice is wrong? |
| **Day-one risk** | What breaks first under real load or a new team member? |
| **Ownership** | Who maintains it, and what happens when they are unavailable? |

### How to decide

1. **Write the decision in one sentence.** Example: "We need the fastest path to a reliable prototype."
2. **Score each option from 1 to 5** on the four rows above. Weight the row that matches your sentence.
3. **Run a one-day spike** on the top choice. Real friction beats a long debate.

> If two options tie, pick the one that is easier to undo.`;

  const LIST_OR_PLAN_CORE = `Here is a practical way to structure that.

### 1. Define done
Write one sentence that describes the finished outcome. If you cannot test it, make it smaller.

### 2. Split it into three moves
- **First, remove uncertainty.** Do the smallest experiment that answers the biggest unknown.
- **Second, build the core path.** Finish one complete flow before adding extras.
- **Third, harden and ship.** Add checks for the edge cases you actually saw, then release.

### 3. Keep a short checklist

- [ ] Outcome written in one sentence
- [ ] Biggest unknown tested
- [ ] Core path works end to end
- [ ] Next review date on the calendar

> A plan with five clear actions beats a plan with twenty vague ones.`;

  const COMPARE_REDLINE = `**Choose the option you can undo fastest.**\n\n| Check | Question |\n| --- | --- |\n| Goal fit | Does it solve the real constraint with the least extra work? |\n| Switch cost | How hard is it to change later? |\n| Day-one risk | What breaks first in real use? |\n| Ownership | Who maintains it? |\n\nScore each option from 1 to 5, weighted by your one-sentence goal. If two tie, pick the one that is easier to reverse.`;

  const LIST_OR_PLAN_REDLINE = `**Make it small enough to finish.**\n\n1. **Write the outcome in one sentence.** If you cannot test it, cut the scope.\n2. **Test the biggest unknown first.** One small experiment beats a long debate.\n3. **Finish one complete path.** Add options only after the core works.\n4. **Check the result with someone else.** Where they pause is the next fix.\n\n- [ ] Outcome in one sentence\n- [ ] Biggest unknown tested\n- [ ] Core path works end to end`;

  const EXPLAIN_REPLIES = [
    (q) => `I do not have a saved explanation of “${q}” in this local demo — no live model is connected here. Here is a clear way to think it through.\n\n### The core idea\nAnswer one sentence first: what is it, and what problem does it solve?\n\n### How to reason about it\n1. **Name the moving parts.** List each piece and what it does in plain words.\n2. **Trace one example.** Walk a single case from input to output.\n3. **Find the edge cases.** Ask what breaks when the input is empty, huge, or unexpected.\n\nFor a full researched answer, use the AEGIS-9 Discord bot.`,
    (q) => `“${q}” is not in this page's built-in topic list, and this demo does not call an AI model. I can still give you a lens for it.\n\n### Three questions to answer\n1. **What is it?** Describe it in one sentence without jargon.\n2. **How does it work?** Name the input, the process, and the output.\n3. **Where does it fail?** List one limit or common mistake.\n\n### A quick check\nExplain it back in three sentences: what it is, why it matters, and one concrete example.`,
    (q) => `I cannot look up “${q}” because this page has no live model. Here is a practical way to break it down.\n\n| Lens | Question |\n| --- | --- |\n| Definition | What is it in one plain sentence? |\n| Example | What is one real case where it appears? |\n| Limit | When does it stop working? |\n\nIf you share what you already know, I can help you turn that into a clearer explanation.`,
  ];

  const EXPLAIN_REDLINE = [
    (q) => `No saved answer for “${q}” — this page has no live model. Define it in one sentence, trace one example, then name one failure mode.`,
    (q) => `“${q}” is outside the built-in set. Quick move: what is it, how does it work, where does it break? For a researched answer, use the Discord bot.`,
  ];

  const CODE_JS = `Here is a compact starting point you can adapt. It uses a retry helper with exponential backoff and no dependencies.

${FENCE}javascript
export async function withRetry(task, { retries = 2, baseDelayMs = 250 } = {}) {
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;

      const waitMs = baseDelayMs * 2 ** attempt;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  throw lastError;
}
${FENCE}

### How to use it

${FENCE}javascript
const data = await withRetry(() => fetch("/api/items").then((res) => {
  if (!res.ok) throw new Error("Request failed: " + res.status);
  return res.json();
}));
${FENCE}

**Why this shape works**

- The loop always stops: at most ${BT}retries + 1${BT} attempts.
- Only failed attempts wait, and each wait is longer than the last.
- The final error is re-thrown so the caller can decide what to show.

Tell me the language, input shape, and constraints if you want this rewritten for your exact case.`;

  const CODE_PY = `Here is a compact Python starting point with a retry helper and no dependencies.

${FENCE}python
import time
from collections.abc import Callable
from typing import TypeVar

T = TypeVar("T")


def with_retry(task: Callable[[], T], retries: int = 2, base_delay: float = 0.25) -> T:
    """Run 'task' and retry failed attempts with exponential backoff."""
    for attempt in range(retries + 1):
        try:
            return task()
        except Exception:
            if attempt == retries:
                raise
            time.sleep(base_delay * (2 ** attempt))
    raise RuntimeError("unreachable")
${FENCE}

### Example

${FENCE}python
def load_report():
    response = client.get("/api/report")
    response.raise_for_status()
    return response.json()

report = with_retry(load_report, retries=3)
${FENCE}

**Notes**

- The last exception is re-raised so the caller keeps the real error.
- Keep ${BT}base_delay${BT} small in tests, or inject a fake sleep function.
- For async code, use ${BT}asyncio.sleep${BT} inside an ${BT}async def${BT} version.

Tell me the exact input, output, and language version if you want a tailored version.`;

  const TOPICS = [
    {
      test: /\bapis?\b|\bapplication programming interface\b/,
      core: `An **API** (application programming interface) is a contract that lets one program ask another for data or actions without knowing how it works inside.\n\nThink of a restaurant: the menu is the API. You order from the menu; you do not walk into the kitchen. In code, an API is usually a set of endpoints such as ${BT}GET /users/42${BT} with a request format and a response format.\n\n**Why it matters:** you can change the kitchen without changing the menu. Keep requests small, validate input, and version the API when you must break the contract.`,
      redline: `An **API** is the menu between two programs: one side asks, the other answers. It defines the request, the response, and the errors. Hide the internals and keep the contract stable.`,
    },
    {
      test: /\bhttps?\b|\bstatus code\b/,
      core: `**HTTP** is the request-response protocol of the web. A client sends a method and a path (for example ${BT}GET /index.html${BT}), and a server replies with a status code, headers, and a body.\n\n**HTTPS** is HTTP inside TLS encryption, so others on the network cannot read or change the traffic. Common status codes: ${BT}200${BT} OK, ${BT}301${BT} moved, ${BT}404${BT} not found, ${BT}500${BT} server error.`,
      redline: `**HTTP** moves requests and responses across the web. **HTTPS** is the same protocol with encryption. Method, path, status code, headers, body — that is the whole shape.`,
    },
    {
      test: /\bdns\b|\bdomain name system\b/,
      core: `**DNS** (Domain Name System) turns names like ${BT}aegis-9.pages.dev${BT} into IP addresses that computers can reach. It is a distributed phone book.\n\nA lookup usually goes: browser cache, resolver, root servers, top-level domain, then the authoritative name server for the domain. The answer is cached for a time set by the record's TTL.`,
      redline: `**DNS** is the phone book of the internet: a name goes in, an IP address comes out. If a domain does not resolve, check the record and the cache first.`,
    },
    {
      test: /\bcloudflare\b|\bpages\.dev\b/,
      core: `**Cloudflare Pages** is a free static hosting service from Cloudflare. You connect a Git repository or upload files, and it serves them from Cloudflare's network with HTTPS and a ${BT}<project>.pages.dev${BT} address.\n\nFor a plain HTML site, leave the build command empty and set the output directory to the folder that holds ${BT}index.html${BT}. Every new commit to the production branch deploys by itself. Static request volume is unlimited on the Free plan; builds are capped at 500 a month.`,
      redline: `**Cloudflare Pages** hosts static sites on Cloudflare's network for free. Connect Git, set the output folder, and each push deploys. Static requests and bandwidth are unlimited; custom domains are free to attach.`,
    },
    {
      test: /\bgit(?:hub)?\b|\bversion control\b|\bpull request\b/,
      core: `**Git** is a version control system. It records snapshots of files as commits, so you can see what changed, go back, and work on branches in parallel.\n\n**GitHub** is a host for Git repositories. It adds pull requests, issues, and collaboration tools. Basic loop: edit files, ${BT}git add${BT}, ${BT}git commit${BT}, then push to a remote such as GitHub.`,
      redline: `**Git** saves snapshots of your files. **GitHub** hosts those snapshots. Commit often, push your branch, and use a pull request to merge.`,
    },
    {
      test: /\bdocker\b|\bcontainers?\b/,
      core: `**Docker** packages an app with its libraries and settings into a container. A container runs the same way on a laptop and on a server because it carries its own filesystem.\n\nA ${BT}Dockerfile${BT} describes the image; a container is a running copy of that image. Containers share the host operating system kernel, so they are lighter than virtual machines but less isolated.`,
      redline: `**Docker** puts your app and its dependencies in a container, so it runs the same everywhere. Image = recipe; container = running copy. It is lighter than a virtual machine, not a security boundary by itself.`,
    },
    {
      test: /\breact(?:\.js|js)?\b|\bjsx\b/,
      core: `**React** is a JavaScript library for building interfaces out of components. Each component returns markup, and React updates the page when state or props change.\n\nThe main ideas are **components** (small reusable pieces), **props** (data passed in), **state** (data a component remembers), and **hooks** like ${BT}useState${BT} and ${BT}useEffect${BT}. For a re-render loop, check effect dependencies first.`,
      redline: `**React** builds a UI from components. Props go in, state lives inside, and a change triggers a re-render. If it loops, inspect ${BT}useEffect${BT} dependencies.`,
    },
    {
      test: /\bpython\b/,
      core: `**Python** is a general-purpose programming language known for readable code and a large standard library. It is interpreted, dynamically typed, and widely used for scripts, web services, automation, and data work.\n\nStart with variables, lists, dictionaries, functions, and virtual environments. Use ${BT}python script.py${BT} to run a file and ${BT}venv${BT} to keep project packages separate.`,
      redline: `**Python** is a readable, interpreted language with a large standard library. Good for scripts, automation, web services, and data work. Watch indentation and keep each project in its own virtual environment.`,
    },
    {
      test: /\bjavascript\b|\becmascript\b|\bjs\b/,
      core: `**JavaScript** is the programming language that runs in web browsers, and also on servers through Node.js. It handles page logic, events, network requests, and user interface updates.\n\nIt is single-threaded with an event loop, so slow work should be async. Modern syntax includes ${BT}let${BT}/${BT}const${BT}, arrow functions, promises, and ${BT}async${BT}/${BT}await${BT}.`,
      redline: `**JavaScript** runs pages in the browser and servers in Node.js. It is single-threaded with an event loop, so use async work for anything slow. Master arrays, objects, closures, and promises first.`,
    },
    {
      test: /\bllms?\b|\blarge language models?\b|\bai\b|\bartificial intelligence\b|\bmachine learning\b|\bneural networks?\b/,
      core: `A **large language model (LLM)** is a neural network trained to predict the next token in text. After training, it can answer questions, summarize, write code, and follow instructions, one token at a time.\n\n**Machine learning** is the wider field: software that improves from data instead of hand-written rules. LLMs can be wrong, so check facts and never treat fluent text as proof.`,
      redline: `An **LLM** predicts the next token, again and again. Fluent text is not proof; verify facts. **Machine learning** is the wider idea of learning patterns from data.`,
    },
    {
      test: /\bsql\b|\bdatabases?\b|\brelational databases?\b/,
      core: `A **database** stores structured data so you can query and update it safely. **SQL** is the language most relational databases use for that.\n\nThe main operations are ${BT}SELECT${BT} (read), ${BT}INSERT${BT} (add), ${BT}UPDATE${BT} (change), and ${BT}DELETE${BT} (remove). A **JOIN** combines rows from two tables that share a key, such as a user ID.`,
      redline: `A **database** stores your data; **SQL** reads and changes it. Learn ${BT}SELECT${BT}, ${BT}JOIN${BT}, indexes, and transactions first.`,
    },
    {
      test: /\brecursion\b|\brecursive functions?\b/,
      core: `**Recursion** is a function that calls itself to solve a smaller copy of the same problem. Every recursive function needs two parts:\n\n1. A **base case** that stops the calls.\n2. A **recursive step** that moves closer to the base case.\n\nIf the step never reaches the base case, you get a stack overflow. Iteration is often simpler for linear work; recursion shines on trees, graphs, and divide-and-conquer.`,
      redline: `**Recursion** is a function calling itself on a smaller input. Always write the base case first. If each step does not shrink the problem, the stack overflows.`,
    },
    {
      test: /\basync\b|\bawait\b|\bpromises?\b/,
      core: `**${BT}async${BT}/${BT}await${BT}** is JavaScript syntax for working with promises as if they were synchronous. An ${BT}async${BT} function always returns a promise, and ${BT}await${BT} pauses only that function until the promise settles.\n\nUse ${BT}try/catch${BT} around ${BT}await${BT} to handle errors, and run independent requests with ${BT}Promise.all()${BT} when they do not depend on each other.`,
      redline: `**${BT}await${BT}** pauses one ${BT}async${BT} function until a promise settles; other code keeps running. Wrap it in ${BT}try/catch${BT}. Run independent waits together with ${BT}Promise.all()${BT}.`,
    },
    {
      test: /\bcach(?:e|ing)\b/,
      core: `A **cache** keeps a copy of data in a faster place so you do not compute or fetch it again. Browsers cache files, CDNs cache pages, and apps cache query results in memory.\n\nEvery cache needs an expiry or invalidation rule. If the source changes and the cache does not, users see stale data.`,
      redline: `A **cache** stores a fast copy of data. Every cache needs an expiry or invalidation rule; otherwise, users get stale data.`,
    },
    {
      test: /\bjson\b/,
      core: `**JSON** (JavaScript Object Notation) is a text format for exchanging data. It supports objects, arrays, strings, numbers, booleans, and ${BT}null${BT}.\n\nExample: ${BT}{"name":"Marvin","online":true,"tools":["chat","search"]}${BT}. JSON is easy for both people and programs to read.`,
      redline: `**JSON** is a text format for structured data: objects, arrays, strings, numbers, booleans, and ${BT}null${BT}. No comments, no functions, double-quoted keys.`,
    },
    {
      test: /\bhtml\b|\bcss\b/,
      core: `**HTML** gives a page its structure with elements like headings, paragraphs, links, and buttons. **CSS** controls how those elements look and lay out: color, spacing, type, and responsive rules.\n\nHTML is content and meaning; CSS is presentation. JavaScript adds behavior.`,
      redline: `**HTML** is structure; **CSS** is style and layout. Keep them separate: HTML for meaning, CSS for looks.`,
    },
    {
      test: /\blocalstorage\b|\bsessionstorage\b/,
      core: `**${BT}localStorage${BT}** is a browser key-value store that keeps strings for one website across sessions. The page can read it with ${BT}localStorage.getItem(key)${BT} and write it with ${BT}localStorage.setItem(key, value)${BT}.\n\nIt is tied to one browser and origin, not to an account. It holds text only, so objects must be converted with ${BT}JSON.stringify${BT}, and it should never store secrets.`,
      redline: `**${BT}localStorage${BT}** keeps text in one browser across visits. Convert objects with ${BT}JSON.stringify${BT}, and never put tokens or passwords in it.`,
    },
  ];

  const FALLBACK_CORE = [
    (q) => `I do not have a saved answer for “${q}” in this local demo, so I cannot give a researched reply.\n\nHere is how to move it forward:\n\n1. **Write the outcome in one sentence.** If you cannot test it, make the scope smaller.\n2. **Name the biggest unknown.** Do the smallest experiment that answers it.\n3. **Build one complete path.** Finish the core flow before adding options.\n\nFor a full answer, ask the AEGIS-9 Discord bot, which uses Qwen.`,
    (q) => `“${q}” is outside this page's built-in answers. I can still help you frame it.\n\n- **What is true now?** State the current facts in one or two lines.\n- **What does “done” look like?** Describe a result you can check.\n- **What is the smallest next test?** Pick one action you can do today.\n\nAdd the goal, the main constraint, and what you have tried. The Discord bot handles open-ended questions with Qwen.`,
    (q) => `No saved answer for “${q}” — no AI model is connected to this local page.\n\n| Step | Question to answer |\n| --- | --- |\n| Goal | What does done look like? |\n| Constraint | What must not change? |\n| Next move | What can you test today? |\n\nShare those three points and I can help with the next step.`,
  ];

  const FALLBACK_REDLINE = [
    (q) => `No saved answer for “${q}”. This page has no live model. Give me the goal, one constraint, and what you tried, and I can help frame the next step. For a full answer, use the AEGIS-9 Discord bot.`,
    (q) => `“${q}” is outside the local answer set. Write down what done looks like, test the biggest unknown first, and ask the Discord bot for a full answer.`,
  ];

  const COMPARE_REQUEST = /\b(compare|versus|vs\.?|difference between|better than)\b/;
  const CODE_VERB = /\b(write|implement|create|build|make|generate|fix|debug|refactor|rewrite|convert|review|optimi[sz]e|show me|give me|add|remove|sort|reverse|center|validate|parse|fetch|format|help)\b/;
  const CODE_TOPIC = /\b(code|function|script|component|program|snippet|method|class|query|endpoint|regex|algorithm|bug|error|python|py|javascript|typescript|js|ts|react|node|css|html|bash|div)\b/;
  const PLAN_REQUEST = /\b(plan|roadmap|steps|checklist|strategy|schedule|itinerary|playbook|guide)\b|^how (do|can|should|would) (i|we) (plan|start|prepare|organize|structure|approach)\b|^how to (plan|start|prepare|organize|structure)\b|^what should i do\b/;
  const QUESTION_REQUEST = /^(what|why|how|when|where|who|which|whom|whose|explain|describe|define|tell me|can you|could you|would you|do you|does|is|are|should|would|could)\b|\?$/;

  function topicReply(clean, redline) {
    if (/\b(wrong|broken|error|not working|issue|bug|problem)\b/.test(clean)) return null;
    const asksAboutTopic = /^(what|explain|define|describe|tell me about|how does|how do)\b/.test(clean) || clean.split(/\s+/).length <= 3;
    if (!asksAboutTopic) return null;
    for (const topic of TOPICS) {
      if (topic.test.test(clean)) return redline ? topic.redline : topic.core;
    }
    return null;
  }

  function modelPick(core, redline, modelId) {
    return modelId === 'redline' ? redline : core;
  }

  function snippet(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean.length <= 120) return clean;
    return clean.slice(0, 117).trimEnd() + '…';
  }

  function buildResponse(prompt, modelId) {
    const raw = String(prompt || '').trim();
    const lower = raw.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
    const redline = modelId === 'redline';

    const talk = smallTalkReply(lower);
    if (talk) return talk;

    let text = lower
      .replace(/^(hi|hello|hey|hiya|heya|yo|sup)\b[\s,!.]*/, '')
      .replace(/^(please|pls|plz)\b[\s,!.]*/, '')
      .trim();
    if (!text) text = lower;

    const q = snippet(raw);

    if (COMPARE_REQUEST.test(text)) {
      return modelPick(COMPARE_CORE, COMPARE_REDLINE, modelId);
    }

    // Starter answers keep their full canned text.
    if (/\b(rag|retrieval[- ]augmented)\b/.test(text)) {
      return modelPick(RAG_CORE, RAG_REDLINE, modelId);
    }
    if (/\brate[- ]?limit(?:er|ing)?\b|\bsliding[- ]window\b/.test(text)) {
      return modelPick(LIMITER_CORE, LIMITER_REDLINE, modelId);
    }
    if (/\b7[- ]day\b|\bseven[- ]day\b|\blaunch plan\b/.test(text)) {
      return modelPick(LAUNCH_CORE, LAUNCH_REDLINE, modelId);
    }
    if ((/\breact\b/.test(text) && /\b(re-?render\w*|infinite|loop|too many renders?)\b/.test(text)) || /\bre-?render\w*/.test(text)) {
      return modelPick(DEBUG_CORE, DEBUG_REDLINE, modelId);
    }

    if (CODE_VERB.test(text) && CODE_TOPIC.test(text)) {
      return /\b(python|py)\b/.test(text) ? CODE_PY : CODE_JS;
    }

    if (PLAN_REQUEST.test(text)) {
      return modelPick(LIST_OR_PLAN_CORE, LIST_OR_PLAN_REDLINE, modelId);
    }

    const known = topicReply(text, redline);
    if (known) return known;

    if (QUESTION_REQUEST.test(text)) {
      return redline ? pick('explain-r', EXPLAIN_REDLINE)(q) : pick('explain-c', EXPLAIN_REPLIES)(q);
    }

    return redline ? pick('fallback-r', FALLBACK_REDLINE)(q) : pick('fallback-c', FALLBACK_CORE)(q);
  }

  window.AegisResponses = { STARTERS, buildResponse };
})();
