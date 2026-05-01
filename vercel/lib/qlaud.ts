// Thin qlaud client for the Vercel variant.
// Reads config from process.env (Vercel populates these from the
// dashboard) and uses @vercel/kv for the per-user-key store.

import { kv } from "@vercel/kv";
import type { StoredUserKey } from "./types";

const QLAUD_BASE = "https://api.qlaud.ai";
const KV_PREFIX = "discord-bot:user:";

function masterKey(): string {
  const k = process.env.QLAUD_MASTER_KEY;
  if (!k) throw new Error("QLAUD_MASTER_KEY env var not set");
  return k;
}
function defaultModel(): string {
  return process.env.DEFAULT_MODEL || "claude-haiku-4-5";
}
function defaultCap(): number {
  return parseFloat(process.env.DEFAULT_USER_CAP_USD || "2");
}

export async function mintUserKeyAndThread(
  discordUserId: string,
  capUsd: number,
): Promise<StoredUserKey> {
  const keyRes = await fetch(`${QLAUD_BASE}/v1/keys`, {
    method: "POST",
    headers: { "x-api-key": masterKey(), "content-type": "application/json" },
    body: JSON.stringify({
      name: `discord-user-${discordUserId}`,
      scope: "standard",
      max_spend_usd: capUsd,
    }),
  });
  if (!keyRes.ok) {
    throw new Error(`qlaud /v1/keys ${keyRes.status}: ${await keyRes.text()}`);
  }
  const key = (await keyRes.json()) as { id: string; secret: string };

  const threadRes = await fetch(`${QLAUD_BASE}/v1/threads`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${key.secret}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      end_user_id: `discord-${discordUserId}`,
      metadata: { platform: "discord", user_id: discordUserId },
    }),
  });
  if (!threadRes.ok) throw new Error(`qlaud /v1/threads ${threadRes.status}`);
  const thread = (await threadRes.json()) as { id: string };

  const stored: StoredUserKey = {
    qlaud_key_id: key.id,
    qlaud_secret: key.secret,
    thread_id: thread.id,
    cap_usd: capUsd,
    created_at: Date.now(),
  };
  await kv.set(KV_PREFIX + discordUserId, stored);
  return stored;
}

export async function getOrCreateUserKey(
  discordUserId: string,
): Promise<StoredUserKey> {
  const cached = await kv.get<StoredUserKey>(KV_PREFIX + discordUserId);
  if (cached) return cached;
  return mintUserKeyAndThread(discordUserId, defaultCap());
}

export async function chat(
  user: StoredUserKey,
  message: string,
): Promise<{ text: string; isError: boolean }> {
  const res = await fetch(
    `${QLAUD_BASE}/v1/threads/${user.thread_id}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${user.qlaud_secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: defaultModel(),
        max_tokens: 1024,
        tools_mode: "tenant",
        content: [{ type: "text", text: message }],
      }),
    },
  );
  if (res.status === 402) {
    return {
      text:
        "💸 You've hit your monthly AI spending cap. Ask a server admin to bump it via `/setcap`, or wait until next month.",
      isError: true,
    };
  }
  if (!res.ok) {
    return {
      text: `qlaud returned ${res.status}: ${(await res.text()).slice(0, 200)}`,
      isError: true,
    };
  }
  const body = (await res.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };
  const text = (body.content ?? [])
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("");
  return { text: text || "(empty response)", isError: false };
}

export async function getUserUsage(
  user: StoredUserKey,
): Promise<{ spent_usd: number; cap_usd: number; remaining_usd: number }> {
  const res = await fetch(`${QLAUD_BASE}/v1/keys/${user.qlaud_key_id}/usage`, {
    headers: { "x-api-key": masterKey() },
  });
  if (!res.ok) {
    return { spent_usd: 0, cap_usd: user.cap_usd, remaining_usd: user.cap_usd };
  }
  const body = (await res.json()) as { cost_micros?: number };
  const spent = (body.cost_micros ?? 0) / 1_000_000;
  return {
    spent_usd: spent,
    cap_usd: user.cap_usd,
    remaining_usd: Math.max(0, user.cap_usd - spent),
  };
}

export async function setUserCap(
  discordUserId: string,
  newCapUsd: number,
): Promise<void> {
  const cached = await kv.get<StoredUserKey>(KV_PREFIX + discordUserId);
  if (!cached) throw new Error(`no key on file for user ${discordUserId}`);
  await fetch(`${QLAUD_BASE}/v1/keys/${cached.qlaud_key_id}`, {
    method: "PATCH",
    headers: { "x-api-key": masterKey(), "content-type": "application/json" },
    body: JSON.stringify({ max_spend_usd: newCapUsd }),
  });
  cached.cap_usd = newCapUsd;
  await kv.set(KV_PREFIX + discordUserId, cached);
}

export async function resetUser(discordUserId: string): Promise<void> {
  await kv.del(KV_PREFIX + discordUserId);
}
