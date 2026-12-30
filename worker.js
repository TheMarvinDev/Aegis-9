/* AEGIS-9 — Cloudflare Worker that serves the web chat API and static assets.
   QWEN_API_KEY stays in the Worker environment and is never returned. */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/chat') {
      if (request.method !== 'POST') return json({ error: 'Use POST for /api/chat.' }, 405);
      return handleChat(request, env);
    }
    if (url.pathname === '/api/config') {
      if (request.method !== 'GET') return json({ error: 'Use GET for /api/config.' }, 405);
      // GOOGLE_CLIENT_ID is a public OAuth client ID, not a secret.
      return json({ googleClientId: cleanEnv(env && env.GOOGLE_CLIENT_ID) });
    }
    if (url.pathname.startsWith('/api/')) {
      return json({ error: 'API route not found.' }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};

const DEFAULT_BASE_URL = 'https://api.inferway.ai/v1';
const DEFAULT_MODEL = 'qwen/qwen4-35b-a3b-uncensored';
const DEFAULT_MAX_TOKENS = 1200;
const DEFAULT_REASONING_EFFORT = 'none';
const MAX_BODY_CHARS = 200000;
const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 40000;
const MAX_TOTAL_CHARS = 100000;

const SYSTEM_PROMPTS = {
  core: [
    'You are AEGIS-9 Core, a helpful AI assistant in the AEGIS-9 web chat.',
    'Answer directly and clearly in plain language.',
    'Use short paragraphs and clean Markdown. Use fenced code blocks with a language tag for code.',
    'Files attached by the user arrive as text between "--- Attached file: name ---" and "--- End of attached file: name ---" markers.',
    'If you are not sure, say so. Do not invent facts or citations.',
  ].join(' '),
  redline: [
    'You are AEGIS-9 Redline, a direct AI assistant in the AEGIS-9 web chat.',
    'Give short, blunt answers with no filler.',
    'Use concise Markdown and fenced code blocks with a language tag for code.',
    'Files attached by the user arrive as text between "--- Attached file: name ---" and "--- End of attached file: name ---" markers.',
    'If you are not sure, say so. Do not invent facts or citations.',
  ].join(' '),
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function cleanEnv(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function readContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => {
    if (typeof part === 'string') return part;
    if (part && typeof part === 'object' && typeof part.text === 'string') return part.text;
    return '';
  }).join('');
}

function errorDetail(data, raw) {
  if (data && typeof data === 'object') {
    const error = data.error;
    if (error && typeof error === 'object' && typeof error.message === 'string') return error.message;
    if (typeof error === 'string') return error;
    if (typeof data.message === 'string') return data.message;
  }
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 300);
}

function parseMessages(input) {
  if (!Array.isArray(input)) return { error: 'The request must include a messages array.' };
  if (!input.length) return { error: 'The messages array is empty.' };
  const messages = [];
  for (const item of input.slice(-MAX_MESSAGES)) {
    if (!item || typeof item !== 'object') continue;
    if (item.role !== 'user' && item.role !== 'assistant') continue;
    if (typeof item.content !== 'string') continue;
    const content = item.content.trim();
    if (!content) continue;
    if (content.length > MAX_MESSAGE_CHARS) {
      return { error: 'A message is too long. Keep each message under ' + MAX_MESSAGE_CHARS + ' characters.' };
    }
    messages.push({ role: item.role, content });
  }
  if (!messages.length) return { error: 'No valid messages were found.' };
  if (messages[messages.length - 1].role !== 'user') return { error: 'The last message must come from the user.' };

  // Keep the newest messages within the total budget; the newest message always stays.
  const kept = [];
  let total = 0;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const content = messages[i].content;
    if (kept.length && total + content.length > MAX_TOTAL_CHARS) break;
    kept.unshift(messages[i]);
    total += content.length;
  }
  return { messages: kept };
}

async function handleChat(request, env) {
  // Same-origin browser calls only. No CORS headers are sent.
  let rawBody;
  try {
    rawBody = await request.text();
  } catch (error) {
    return json({ error: 'Could not read the request.' }, 400);
  }
  if (rawBody.length > MAX_BODY_CHARS) {
    return json({ error: 'The request is too large.' }, 413);
  }

  let body;
  try {
    body = JSON.parse(rawBody);
  } catch (error) {
    return json({ error: 'The request must be valid JSON.' }, 400);
  }
  if (!body || typeof body !== 'object') {
    return json({ error: 'The request must be a JSON object.' }, 400);
  }

  const apiKey = cleanEnv(env && env.QWEN_API_KEY);
  if (!apiKey) {
    return json({
      error: 'Live chat is not set up yet.',
      detail: 'Add the QWEN_API_KEY secret in the Cloudflare Worker settings (Variables and Secrets), then try again.',
    }, 503);
  }

  const parsed = parseMessages(body.messages);
  if (parsed.error) return json({ error: parsed.error }, 400);

  const mode = body.mode === 'redline' ? 'redline' : 'core';
  const systemPrompt = SYSTEM_PROMPTS[mode];
  const baseUrl = (cleanEnv(env.QWEN_BASE_URL) || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const model = cleanEnv(env.QWEN_MODEL) || DEFAULT_MODEL;

  let maxTokens = DEFAULT_MAX_TOKENS;
  const rawMax = cleanEnv(env.QWEN_MAX_TOKENS);
  if (rawMax) {
    const parsedMax = Number(rawMax);
    if (Number.isInteger(parsedMax) && parsedMax > 0) maxTokens = Math.min(parsedMax, 4096);
  }

  let reasoning = (cleanEnv(env.QWEN_REASONING_EFFORT) || DEFAULT_REASONING_EFFORT).toLowerCase();
  if (!['none', 'low', 'medium', 'high'].includes(reasoning)) reasoning = DEFAULT_REASONING_EFFORT;

  const upstreamBody = {
    model,
    messages: [{ role: 'system', content: systemPrompt }, ...parsed.messages],
    max_tokens: maxTokens,
  };
  if (reasoning) upstreamBody.reasoning_effort = reasoning;

  const upstreamController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    upstreamController.abort();
  }, 60000);

  let upstream;
  try {
    upstream = await fetch(baseUrl + '/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Title': 'Aegis-9 Web',
      },
      body: JSON.stringify(upstreamBody),
      signal: upstreamController.signal,
    });
  } catch (error) {
    clearTimeout(timeoutId);
    if (timedOut || (error && (error.name === 'TimeoutError' || error.name === 'AbortError'))) {
      return json({ error: 'The model took too long to answer. Try again.' }, 504);
    }
    return json({ error: 'Could not reach the model service. Try again.' }, 502);
  }

  let raw = '';
  try {
    raw = await upstream.text();
  } catch (error) {
    clearTimeout(timeoutId);
    if (timedOut) return json({ error: 'The model took too long to answer. Try again.' }, 504);
    return json({ error: 'Could not read the model answer. Try again.' }, 502);
  }
  clearTimeout(timeoutId);

  let data = null;
  try { data = JSON.parse(raw); } catch (error) { data = null; }

  if (!upstream.ok) {
    const detail = errorDetail(data, raw);
    const message = upstream.status === 401 || upstream.status === 403
      ? 'The model service rejected the server API key. Check QWEN_API_KEY in Cloudflare.'
      : (detail || 'The model service returned HTTP ' + upstream.status + '.');
    return json({ error: message }, 502);
  }
  if (!data || typeof data !== 'object') {
    return json({ error: 'The model service returned an invalid response.' }, 502);
  }

  const choice = Array.isArray(data.choices) ? data.choices[0] : null;
  const message = choice && typeof choice === 'object' && choice.message && typeof choice.message === 'object'
    ? choice.message
    : {};
  let text = readContent(message.content).trim();
  if (!text) text = readContent(message.reasoning_content).trim();
  if (!text) return json({ error: 'The model returned an empty answer. Try again.' }, 502);

  return json({ reply: text, mode, model });
}
