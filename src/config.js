import 'dotenv/config';

const DEFAULTS = {
  baseUrl: 'https://api.openuncensored.com/v1',
  model: 'qwen4-35b-a3b-uncensored',
  maxTokens: 1200,
};

export function loadConfig(env = process.env) {
  const missing = ['DISCORD_TOKEN', 'QWEN_API_KEY'].filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(', ')}. Copy .env.example to .env and fill it in.`,
    );
  }

  const baseUrl = (env.QWEN_BASE_URL?.trim() || DEFAULTS.baseUrl).replace(/\/+$/, '');
  let parsedUrl;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new Error('QWEN_BASE_URL must be a valid URL, such as https://api.openuncensored.com/v1.');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('QWEN_BASE_URL must start with http:// or https://.');
  }

  const rawMaxTokens = env.QWEN_MAX_TOKENS?.trim();
  const maxTokens = rawMaxTokens ? Number(rawMaxTokens) : DEFAULTS.maxTokens;
  if (!Number.isInteger(maxTokens) || maxTokens < 1) {
    throw new Error('QWEN_MAX_TOKENS must be a positive whole number.');
  }

  const guildId = env.DISCORD_GUILD_ID?.trim() || null;
  if (guildId && !/^\d+$/.test(guildId)) {
    throw new Error('DISCORD_GUILD_ID must be a numeric Discord server ID, or empty.');
  }

  return {
    discordToken: env.DISCORD_TOKEN.trim(),
    discordGuildId: guildId,
    qwenApiKey: env.QWEN_API_KEY.trim(),
    qwenBaseUrl: baseUrl,
    qwenModel: env.QWEN_MODEL?.trim() || DEFAULTS.model,
    qwenMaxTokens: maxTokens,
  };
}
