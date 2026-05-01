// Discord webhook endpoint. Discord delivers slash-command interactions
// as POSTs here. Lifecycle:
//   1. Verify Ed25519 signature (Discord's public key + timestamp + body).
//   2. Route the interaction to the right command handler.
//   3. Reply within 3 seconds, or send a deferred response and edit it
//      via Discord's webhook API once the AI replies.
//
// We use `waitUntil` from @vercel/functions to keep the function alive
// after the deferred response returns — the model call + Discord PATCH
// happen in the background.

import { waitUntil } from "@vercel/functions";
import {
  InteractionResponseType,
  InteractionType,
  type APIInteraction,
  type APIChatInputApplicationCommandInteraction,
} from "discord-api-types/v10";
import { verifyDiscordSignature } from "@/lib/verify";
import {
  chat,
  getOrCreateUserKey,
  getUserUsage,
  resetUser,
  setUserCap,
} from "@/lib/qlaud";

// Force Node runtime — tweetnacl works on both Node and Edge, but
// @vercel/kv has cleaner Node behavior and our cold start is fine.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const signature = req.headers.get("x-signature-ed25519");
  const timestamp = req.headers.get("x-signature-timestamp");
  const body = await req.text();

  if (!signature || !timestamp) {
    return new Response("missing signature headers", { status: 401 });
  }

  const publicKey = process.env.DISCORD_PUBLIC_KEY;
  if (!publicKey) {
    return new Response("DISCORD_PUBLIC_KEY not set", { status: 500 });
  }

  if (!verifyDiscordSignature(publicKey, signature, timestamp, body)) {
    return new Response("invalid signature", { status: 401 });
  }

  const interaction = JSON.parse(body) as APIInteraction;

  if (interaction.type === InteractionType.Ping) {
    return Response.json({ type: InteractionResponseType.Pong });
  }

  if (interaction.type === InteractionType.ApplicationCommand) {
    return handleSlashCommand(
      interaction as APIChatInputApplicationCommandInteraction,
    );
  }

  return Response.json({
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { content: "Unsupported interaction type." },
  });
}

async function handleSlashCommand(
  interaction: APIChatInputApplicationCommandInteraction,
): Promise<Response> {
  const cmd = interaction.data.name;
  const userId = interaction.member?.user?.id ?? interaction.user?.id;
  if (!userId) return ephemeral("Could not identify your Discord user.");

  switch (cmd) {
    case "chat":
      return cmdChat(interaction, userId);
    case "usage":
      return cmdUsage(userId);
    case "setcap":
      return cmdSetCap(interaction);
    case "reset":
      return cmdReset(userId);
    default:
      return ephemeral(`Unknown command: ${cmd}`);
  }
}

// /chat — defer immediately, follow up via Discord webhook once the
// model responds. waitUntil keeps the function alive past the response.
function cmdChat(
  interaction: APIChatInputApplicationCommandInteraction,
  userId: string,
): Response {
  const messageOpt = interaction.data.options?.find(
    (o) => o.name === "message",
  );
  const message =
    messageOpt && "value" in messageOpt ? String(messageOpt.value) : "";
  if (!message) return ephemeral("Pass a message: `/chat <your prompt>`");

  waitUntil(
    (async () => {
      const user = await getOrCreateUserKey(userId);
      const result = await chat(user, message);
      const display = result.text.slice(0, 1900);
      await editDeferredReply(interaction.token, display);
    })(),
  );

  return Response.json({
    type: InteractionResponseType.DeferredChannelMessageWithSource,
  });
}

async function cmdUsage(userId: string): Promise<Response> {
  const user = await getOrCreateUserKey(userId);
  const usage = await getUserUsage(user);
  return ephemeral(
    `**Your AI usage**\n` +
      `Spent this month: $${usage.spent_usd.toFixed(4)}\n` +
      `Cap: $${usage.cap_usd.toFixed(2)}\n` +
      `Remaining: $${usage.remaining_usd.toFixed(4)}`,
  );
}

async function cmdSetCap(
  interaction: APIChatInputApplicationCommandInteraction,
): Promise<Response> {
  const perms = BigInt(interaction.member?.permissions ?? "0");
  const MANAGE_GUILD = 0x20n;
  if ((perms & MANAGE_GUILD) === 0n) {
    return ephemeral("Only server admins can run /setcap.");
  }
  const userOpt = interaction.data.options?.find((o) => o.name === "user");
  const capOpt = interaction.data.options?.find((o) => o.name === "cap_usd");
  if (!userOpt || !capOpt || !("value" in userOpt) || !("value" in capOpt)) {
    return ephemeral("Usage: `/setcap user:<@user> cap_usd:<dollars>`");
  }
  const targetUserId = String(userOpt.value);
  const cap = Number(capOpt.value);
  if (!Number.isFinite(cap) || cap < 0) {
    return ephemeral("Cap must be a non-negative number.");
  }
  await setUserCap(targetUserId, cap);
  return ephemeral(
    `Cap updated for <@${targetUserId}> → $${cap.toFixed(2)}/month`,
  );
}

async function cmdReset(userId: string): Promise<Response> {
  await resetUser(userId);
  return ephemeral(
    "Chat history cleared. The next `/chat` will start a fresh conversation.",
  );
}

function ephemeral(content: string): Response {
  return Response.json({
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { content, flags: 64 },
  });
}

async function editDeferredReply(
  token: string,
  content: string,
): Promise<void> {
  const appId = process.env.DISCORD_APPLICATION_ID;
  const botToken = process.env.DISCORD_BOT_TOKEN;
  const url = `https://discord.com/api/v10/webhooks/${appId}/${token}/messages/@original`;
  await fetch(url, {
    method: "PATCH",
    headers: {
      authorization: `Bot ${botToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ content }),
  });
}
