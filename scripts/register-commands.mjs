// One-shot script: registers the bot's slash commands with Discord's
// global command list. Run after deploy with:
//   DISCORD_APPLICATION_ID=… DISCORD_BOT_TOKEN=… node scripts/register-commands.mjs
//
// Discord caches global commands for ~1 hour. For faster iteration during
// dev, set GUILD_ID=<your test server> and we'll register guild-scoped
// commands (instant propagation).

const APP_ID = process.env.DISCORD_APPLICATION_ID;
const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = process.env.GUILD_ID; // optional — instant for testing

if (!APP_ID || !TOKEN) {
  console.error("Set DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN env vars.");
  process.exit(1);
}

const commands = [
  {
    name: "chat",
    description: "Chat with the AI assistant. Each member has their own history + spending cap.",
    options: [
      {
        name: "message",
        description: "What you want to ask",
        type: 3, // STRING
        required: true,
      },
    ],
  },
  {
    name: "usage",
    description: "Show your current AI spending + remaining cap",
  },
  {
    name: "setcap",
    description: "(Admins) Set a member's monthly AI spending cap",
    default_member_permissions: "32", // MANAGE_GUILD
    options: [
      {
        name: "user",
        description: "The member to update",
        type: 6, // USER
        required: true,
      },
      {
        name: "cap_usd",
        description: "New cap in USD",
        type: 10, // NUMBER (decimal)
        required: true,
      },
    ],
  },
  {
    name: "reset",
    description: "Clear your chat history and start a fresh conversation",
  },
];

const url = GUILD_ID
  ? `https://discord.com/api/v10/applications/${APP_ID}/guilds/${GUILD_ID}/commands`
  : `https://discord.com/api/v10/applications/${APP_ID}/commands`;

const res = await fetch(url, {
  method: "PUT",
  headers: {
    authorization: `Bot ${TOKEN}`,
    "content-type": "application/json",
  },
  body: JSON.stringify(commands),
});

if (!res.ok) {
  console.error(`Failed (${res.status}):`, await res.text());
  process.exit(1);
}

console.log(`✓ Registered ${commands.length} commands ${GUILD_ID ? `to guild ${GUILD_ID}` : "globally"}`);
console.log(GUILD_ID ? "Available immediately." : "Global commands take ~1h to propagate.");
