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

  const GREETINGS = [
    `Systems nominal. I am **AEGIS-9**, your local interface for working through ideas, code, and plans.

Ask a question, paste a problem, or pick one of the starter cards. I can help with:

- **Explanations** — break a concept into plain steps.
- **Code** — write, review, or debug a small piece.
- **Plans** — turn a fuzzy goal into a short checklist.

What do you want to tackle first?`,
    `Online and ready. Give me a problem, a draft, or a question. I will keep the answer clear and structured.

> Tip: the model pill at the top switches between **Core** for balanced answers and **Redline** for short, direct ones.`,
  ];

  const THANKS = [
    `You're welcome. If you want to keep going, send the next piece and I will pick it up from there.`,
    `Any time. The thread is saved in this browser, so you can close it and return later.`,
  ];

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

  const EXPLAIN_CORE = `Let's break the topic into a clear, practical explanation.

### The core idea
Answer the question in one sentence first. Separate **what it is** from **how it works** and **when it fails**.

### How to reason about it

1. **Name the moving parts.** List each piece and what it does in plain words.
2. **Trace one example.** Walk a single case from input to output. If you can explain that, you understand the shape of the system.
3. **Find the edge cases.** Ask what breaks when the input is empty, huge, or unexpected.

### A quick check
Explain it back in three sentences: what it is, why it matters, and one concrete example.`;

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

  const DEFAULT_CORE = `Here is a structured first pass you can build on.

### 1. Define the target
Write the outcome as one testable sentence. Make the scope small enough to finish in one sitting.

### 2. Split the work
- **First, remove uncertainty.** Test the assumption that could change the whole plan.
- **Second, build the core path.** Get one complete flow working before adding options.
- **Third, harden and review.** Check the edge cases you found and tighten the weakest part.

### 3. Check the result
Ask someone else to use it without your help. Where they pause is where the next improvement lives.

Want a more specific answer? Add the goal, the main constraint, and what you have already tried.`;

  function modelPick(core, redline, modelId) {
    return modelId === 'redline' ? redline : core;
  }

  function snippet(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean.length <= 120) return clean;
    return clean.slice(0, 117).trimEnd() + '…';
  }

  function redlinePrefix(body) {
    return `> **Redline mode:** direct answer, no filler.\n\n` + body;
  }

  function buildResponse(prompt, modelId) {
    const raw = String(prompt || '').trim();
    const lower = raw.toLowerCase();
    const redline = modelId === 'redline';
    let body;

    if (/\b(rag|retrieval[- ]augmented)\b/.test(lower)) {
      body = modelPick(RAG_CORE, RAG_REDLINE, modelId);
    } else if (/rate[- ]?limit|sliding[- ]window/.test(lower)) {
      body = modelPick(LIMITER_CORE, LIMITER_REDLINE, modelId);
    } else if (/7[- ]day|seven[- ]day|launch plan/.test(lower)) {
      body = modelPick(LAUNCH_CORE, LAUNCH_REDLINE, modelId);
    } else if (/react|re-?render|infinite loop/.test(lower)) {
      body = modelPick(DEBUG_CORE, DEBUG_REDLINE, modelId);
    } else if (/^(hi|hello|hey|yo|sup|good (morning|afternoon|evening)|what'?s up)\b[\s!,.?]*$/i.test(raw)) {
      body = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
    } else if (/^(thanks|thank you|thx|cheers|nice|great|cool)\b[\s!,.?]*$/i.test(raw)) {
      body = THANKS[Math.floor(Math.random() * THANKS.length)];
    } else if (/\b(compare|versus|vs\.?|difference between|better than)\b/.test(lower)) {
      body = redline ? redlinePrefix(COMPARE_CORE) : COMPARE_CORE;
    } else if (/\b(plan|roadmap|steps|guide|strategy|how (do|can|should) i|how to|checklist)\b/.test(lower)) {
      body = redline ? redlinePrefix(LIST_OR_PLAN_CORE) : LIST_OR_PLAN_CORE;
    } else if (/\b(code|function|script|component|api|endpoint|class|algorithm|regex|sql|python|javascript|typescript|react|css|html|bash|debug|bug)\b/.test(lower)) {
      body = /\b(py|python)\b/.test(lower) ? CODE_PY : CODE_JS;
      if (redline) body = redlinePrefix(body);
    } else if (/^(what|why|how|when|where|who|which|explain|describe|define|tell me)\b/.test(lower)) {
      body = redline ? redlinePrefix(EXPLAIN_CORE) : EXPLAIN_CORE;
    } else {
      body = redline ? redlinePrefix(DEFAULT_CORE) : DEFAULT_CORE;
    }

    // Put the user's words at the top of generic answers only, never inside a starter reply.
    const starterHit = body === RAG_CORE || body === RAG_REDLINE || body === LIMITER_CORE || body === LIMITER_REDLINE ||
      body === LAUNCH_CORE || body === LAUNCH_REDLINE || body === DEBUG_CORE || body === DEBUG_REDLINE ||
      body === GREETINGS[0] || body === GREETINGS[1] || body === THANKS[0] || body === THANKS[1];

    if (!starterHit) {
      body = `You asked: “${snippet(raw)}”\n\n` + body;
    }
    return body;
  }

  window.AegisResponses = { STARTERS, buildResponse };
})();
