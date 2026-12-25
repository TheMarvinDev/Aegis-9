import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  REST,
  Routes,
  SlashCommandBuilder,
} from 'discord.js';
import { loadConfig } from './config.js';
import { splitMessage } from './format.js';
import { QwenError, createQwenClient } from './qwen.js';

const ASK_COMMAND = new SlashCommandBuilder()
  .setName('ask')
  .setDescription('Ask Aegis-9 a question')
  .addStringOption((option) =>
    option
      .setName('prompt')
      .setDescription('The question or task for Qwen 4')
      .setRequired(true)
      .setMaxLength(6000),
  )
  .toJSON();

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const qwen = createQwenClient({
  apiKey: config.qwenApiKey,
  baseUrl: config.qwenBaseUrl,
  model: config.qwenModel,
  maxTokens: config.qwenMaxTokens,
});

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function userMessageFor(error) {
  if (!(error instanceof QwenError)) {
    return 'Something went wrong while contacting the model. Check the bot logs.';
  }

  switch (error.status) {
    case 400:
    case 404:
      return 'The model API rejected the request. Check QWEN_MODEL and QWEN_BASE_URL on the bot host.';
    case 401:
    case 403:
      return 'The model API rejected the API key. Check QWEN_API_KEY on the bot host.';
    case 402:
      return 'The model API key is out of credit. Top up the provider account and try again.';
    case 429:
      return 'The model API is rate limited right now. Try again in a moment.';
    case 504:
      return 'The model took too long to answer. Try again.';
    default:
      return error.status >= 500
        ? 'The model API is unavailable right now. Try again in a moment.'
        : `The model API returned an error (HTTP ${error.status}). Check the bot logs.`;
  }
}

async function registerCommands(readyClient) {
  const rest = new REST({ version: '10' }).setToken(config.discordToken);

  if (config.discordGuildId) {
    await rest.put(Routes.applicationGuildCommands(readyClient.user.id, config.discordGuildId), {
      body: [ASK_COMMAND],
    });
    console.log(`Slash command /ask registered in server ${config.discordGuildId}.`);
    return;
  }

  await rest.put(Routes.applicationCommands(readyClient.user.id), { body: [ASK_COMMAND] });
  console.log('Slash command /ask registered globally. Global commands can take up to an hour to appear.');
}

client.once(Events.ClientReady, async (readyClient) => {
  try {
    await registerCommands(readyClient);
    console.log(`Aegis-9 is online as ${readyClient.user.tag}. Model: ${config.qwenModel}`);
  } catch (error) {
    console.error('Startup failed:', error);
    readyClient.destroy();
    process.exit(1);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'ask') return;

  const prompt = interaction.options.getString('prompt', true).trim();
  try {
    if (!prompt) {
      await interaction.reply({ content: 'Give me a prompt to answer.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply();
  } catch (error) {
    console.error('Could not acknowledge /ask:', error);
    return;
  }

  let answer;
  try {
    answer = await qwen.ask(prompt);
  } catch (error) {
    console.error('Qwen API request failed:', error);
    await interaction.editReply({ content: userMessageFor(error) }).catch((replyError) => {
      console.error('Could not send the error message:', replyError);
    });
    return;
  }

  try {
    const chunks = splitMessage(answer.text);
    await interaction.editReply({ content: chunks[0] });
    for (const chunk of chunks.slice(1)) {
      await interaction.followUp({ content: chunk });
    }
  } catch (error) {
    console.error('Could not send the answer to Discord:', error);
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    client.destroy();
  });
}

client.login(config.discordToken).catch((error) => {
  console.error('Discord login failed:', error);
  process.exit(1);
});
