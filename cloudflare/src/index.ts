// Discord bot — Cloudflare Workers entrypoint.
//
// Discord delivers slash-command interactions as POST requests to this
// worker. We:
//   1. Verify the Ed25519 signature with Discord's public key.
//   2. Route the interaction to the right handler.
//   3. Reply within 3 seconds (or send a deferred response and follow up).
//
// Slash commands handled:
//   /chat <message>   — send a message to the AI, get a reply in-thread
//   /usage            — show this user's current spend + remaining cap
//   /setcap <user> <usd>  — admin: bump a user's spending cap
//   /reset            — clear chat history (mints a new thread)

import {
  InteractionResponseType,
  InteractionType,
  type APIInteraction,
  type APIChatInputApplicationCommandInteraction,
} from "discord-api-types/v10";
import nacl from "tweetnacl";
import { chat, getOrCreateUserKey, getUserUsage, setUserCap } from "./qlaud";
import type { Env } from "./types";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("discord-ai-bot — POST-only endpoint", { status: 405 });
    }

    // Discord sends interaction signature headers on every request.
    // Without these the request didn't come from Discord.
    const signature = request.headers.get("x-signature-ed25519");
    const timestamp = request.headers.get("x-signature-timestamp");
    const body = await request.text();
    if (!signature || !timestamp) {
      return new Response("missing signature headers", { status: 401 });
    }

    const verified = verifyDiscordSignature(
      env.DISCORD_PUBLIC_KEY,
      signature,
      timestamp,
      body,
    );
    if (!verified) {
      return new Response("invalid signature", { status: 401 });
    }

    const interaction = JSON.parse(body) as APIInteraction;

    // Discord pings every interaction endpoint on registration to verify
    // it's alive — respond with PONG.
    if (interaction.type === InteractionType.Ping) {
      return Response.json({ type: InteractionResponseType.Pong });
    }

    // Slash command? Route it.
    if (interaction.type === InteractionType.ApplicationCommand) {
      return handleSlashCommand(
        interaction as APIChatInputApplicationCommandInteraction,
        env,
        ctx,
      );
    }

    return Response.json({
      type: InteractionResponseType.ChannelMessageWithSource,
      data: { content: "Unsupported interaction type." },
    });
  },
};

// ─── Signature verification ───────────────────────────────────────
// Ed25519 verify with Discord's public key over `timestamp + body`.
function verifyDiscordSignature(
  publicKey: string,
  signature: string,
  timestamp: string,
  body: string,
): boolean {
  try {
    const message = new TextEncoder().encode(timestamp + body);
    const sig = hexToUint8(signature);
    const key = hexToUint8(publicKey);
    return nacl.sign.detached.verify(message, sig, key);
  } catch {
    return false;
  }
}

function hexToUint8(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

// ─── Slash-command router ──────────────────────────────────────────
async function handleSlashCommand(
  interaction: APIChatInputApplicationCommandInteraction,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const cmd = interaction.data.name;
  const userId = interaction.member?.user?.id ?? interaction.user?.id;
  if (!userId) {
    return ephemeral("Could not identify your Discord user.");
  }

  switch (cmd) {
    case "chat":
      return cmdChat(interaction, env, ctx, userId);
    case "usage":
      return cmdUsage(env, userId);
    case "setcap":
      return cmdSetCap(interaction, env, userId);
    case "reset":
      return cmdReset(env, userId);
    default:
      return ephemeral(`Unknown command: ${cmd}`);
  }
}

// ─── /chat <message> ──────────────────────────────────────────────
// Streams take >3s usually, so we send a DEFERRED response immediately
// and edit it once the model responds.
async function cmdChat(
  interaction: APIChatInputApplicationCommandInteraction,
  env: Env,
  ctx: ExecutionContext,
  userId: string,
): Promise<Response> {
  const messageOpt = interaction.data.options?.find((o) => o.name === "message");
  const message =
    messageOpt && "value" in messageOpt ? String(messageOpt.value) : "";
  if (!message) {
    return ephemeral("Pass a message: `/chat <your prompt>`");
  }

  // Defer the reply so we have up to 15 minutes to respond.
  // ctx.waitUntil keeps the worker alive after we return.
  ctx.waitUntil(
    (async () => {
      const user = await getOrCreateUserKey(env, userId);
      const result = await chat(env, user, message);
      const display = result.text.slice(0, 1900); // Discord 2000-char cap
      await editDeferredReply(env, interaction.token, display);
    })(),
  );

  return Response.json({
    type: InteractionResponseType.DeferredChannelMessageWithSource,
  });
}

// ─── /usage ────────────────────────────────────────────────────────
async function cmdUsage(env: Env, userId: string): Promise<Response> {
  const user = await getOrCreateUserKey(env, userId);
  const usage = await getUserUsage(env, user);
  return ephemeral(
    `**Your AI usage**\n` +
      `Spent this month: $${usage.spent_usd.toFixed(4)}\n` +
      `Cap: $${usage.cap_usd.toFixed(2)}\n` +
      `Remaining: $${usage.remaining_usd.toFixed(4)}`,
  );
}

// ─── /setcap (admin only) ──────────────────────────────────────────
async function cmdSetCap(
  interaction: APIChatInputApplicationCommandInteraction,
  env: Env,
  callerId: string,
): Promise<Response> {
  // Discord permissions: only allow if caller has Manage Server (0x20).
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
  await setUserCap(env, targetUserId, cap);
  return ephemeral(
    `Cap updated for <@${targetUserId}> → $${cap.toFixed(2)}/month`,
  );
}

// ─── /reset ────────────────────────────────────────────────────────
async function cmdReset(env: Env, userId: string): Promise<Response> {
  // Drop the user's KV entry; next /chat mints a fresh thread.
  await env.USER_KEYS.delete(userId);
  return ephemeral(
    "Chat history cleared. The next `/chat` will start a fresh conversation.",
  );
}

// ─── Helpers ──────────────────────────────────────────────────────
function ephemeral(content: string): Response {
  return Response.json({
    type: InteractionResponseType.ChannelMessageWithSource,
    data: { content, flags: 64 }, // ephemeral
  });
}

// Edit a deferred interaction reply once the AI response is ready.
async function editDeferredReply(
  env: Env,
  interactionToken: string,
  content: string,
): Promise<void> {
  const url = `https://discord.com/api/v10/webhooks/${env.DISCORD_APPLICATION_ID}/${interactionToken}/messages/@original`;
  await fetch(url, {
    method: "PATCH",
    headers: {
      authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ content }),
  });
}
