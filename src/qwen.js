const DEFAULT_SYSTEM_PROMPT =
  'You are Aegis-9, a helpful assistant in a Discord server. Answer directly and clearly. Use short paragraphs and simple Markdown that reads well in Discord. If you are unsure, say so.';

export class QwenError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'QwenError';
    this.status = status;
  }
}

function readContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text ?? ''))
      .join('');
  }
  return '';
}

export function createQwenClient({
  apiKey,
  baseUrl,
  model,
  maxTokens,
  timeoutMs = 120_000,
  systemPrompt = DEFAULT_SYSTEM_PROMPT,
}) {
  if (!apiKey) throw new Error('A Qwen API key is required.');
  if (!baseUrl) throw new Error('A Qwen API base URL is required.');
  if (!model) throw new Error('A Qwen model ID is required.');

  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

  return {
    async ask(prompt) {
      const body = {
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: prompt },
        ],
      };
      if (Number.isInteger(maxTokens) && maxTokens > 0) {
        body.max_tokens = maxTokens;
      }

      let response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Title': 'Aegis-9 Discord Bot',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError') {
          throw new QwenError('The model API took too long to answer.', 504);
        }
        throw new QwenError(`Could not reach the model API: ${error.message}`, 502);
      }

      const raw = await response.text();
      let data = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        data = null;
      }

      if (!response.ok) {
        const detail = data?.error?.message || data?.message || raw.slice(0, 500).trim();
        throw new QwenError(detail || `The model API returned HTTP ${response.status}.`, response.status);
      }
      if (!data) {
        throw new QwenError('The model API returned an invalid JSON response.', 502);
      }

      const choice = data.choices?.[0];
      if (!choice) {
        throw new QwenError('The model API returned no choices.', 502);
      }

      const text = readContent(choice.message?.content).trim();
      if (!text) {
        throw new QwenError('The model API returned an empty answer.', 502);
      }

      return {
        text,
        model: data.model || model,
        usage: data.usage,
      };
    },
  };
}
