// Thin qlaud client — just the four endpoints this bot uses.
// We don't pull in the @qlaud/sdk because (a) it doesn't ship a
// Workers-compatible build yet, (b) raw fetch is fine for four routes.
//
// All requests go through https://api.qlaud.ai. Provider keys (OpenAI,
// Anthropic, etc.) are configured server-side in qlaud — this bot
// never sees them.

import type { Env, StoredUserKey } from "./types";

const QLAUD_BASE = "https://api.qlaud.ai";

/** Mint a per-Discord-user qlaud key + create their first thread. Called
 *  the first time a user runs `/chat`. Stores both in KV so subsequent
 *  invocations skip the round-trip. */
export async function mintUserKeyAndThread(
  env: Env,
  discordUserId: string,
  capUsd: number,
): Promise<StoredUserKey> {
  // 1. Mint a qlaud key with the configured cap.
  const keyRes = await fetch(`${QLAUD_BASE}/v1/keys`, {
    method: "POST",
    headers: {
      "x-api-key": env.QLAUD_MASTER_KEY,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      name: `discord-user-${discordUserId}`,
      scope: "standard",
      max_spend_usd: capUsd,
    }),
  });
  if (!keyRes.ok) {
    throw new Error(`qlaud /v1/keys returned ${keyRes.status}: ${await keyRes.text()}`);
  }
  const key = (await keyRes.json()) as { id: string; secret: string };

  // 2. Create a thread scoped to this Discord user. end_user_id is
  //    indexable in qlaud's analytics + lock-to-session works against it.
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
  if (!threadRes.ok) {
    throw new Error(`qlaud /v1/threads returned ${threadRes.status}`);
  }
  const thread = (await threadRes.json()) as { id: string };

  const stored: StoredUserKey = {
    qlaud_key_id: key.id,
    qlaud_secret: key.secret,
    thread_id: thread.id,
    cap_usd: capUsd,
    created_at: Date.now(),
  };
  await env.USER_KEYS.put(discordUserId, JSON.stringify(stored));
  return stored;
}

/** Look up a user's stored qlaud key + thread, minting if missing. */
export async function getOrCreateUserKey(
  env: Env,
  discordUserId: string,
): Promise<StoredUserKey> {
  const cached = await env.USER_KEYS.get(discordUserId);
  if (cached) {
    return JSON.parse(cached) as StoredUserKey;
  }
  const cap = parseFloat(env.DEFAULT_USER_CAP_USD);
  return mintUserKeyAndThread(env, discordUserId, cap);
}

/** Send a chat message through qlaud's threads API. Non-streaming for
 *  Discord (we send one consolidated message back, not a stream of edits).
 *  qlaud loads the thread's prior history server-side; we just send the
 *  new user turn. */
export async function chat(
  env: Env,
  user: StoredUserKey,
  message: string,
): Promise<{ text: string; cost_micros?: number; isError: boolean }> {
  const res = await fetch(
    `${QLAUD_BASE}/v1/threads/${user.thread_id}/messages`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${user.qlaud_secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: env.DEFAULT_MODEL,
        max_tokens: 1024,
        // tools_mode "tenant" — picks up any built-ins the bot owner
        // registered (web-search, image-gen, etc.) on the master account.
        tools_mode: "tenant",
        content: [{ type: "text", text: message }],
      }),
    },
  );

  // Cap exhausted → 402. Surface a friendly message to Discord; the user
  // (or admin) needs to top up via /upgrade or wait for the cap to reset.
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
    cost_micros?: number;
  };
  // Concatenate any text blocks from the assistant response.
  const text = (body.content ?? [])
    .filter((b) => b.type === "text")
    .map((b) => b.text ?? "")
    .join("");
  return {
    text: text || "(empty response)",
    cost_micros: body.cost_micros,
    isError: false,
  };
}

/** Get this user's current spend + cap from qlaud. */
export async function getUserUsage(
  env: Env,
  user: StoredUserKey,
): Promise<{ spent_usd: number; cap_usd: number; remaining_usd: number }> {
  const res = await fetch(
    `${QLAUD_BASE}/v1/keys/${user.qlaud_key_id}/usage`,
    {
      headers: { "x-api-key": env.QLAUD_MASTER_KEY },
    },
  );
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

/** Admin: change a user's cap. */
export async function setUserCap(
  env: Env,
  discordUserId: string,
  newCapUsd: number,
): Promise<void> {
  const cached = await env.USER_KEYS.get(discordUserId);
  if (!cached) {
    throw new Error(`no key on file for user ${discordUserId}`);
  }
  const user = JSON.parse(cached) as StoredUserKey;
  // PATCH the qlaud key with the new cap.
  await fetch(`${QLAUD_BASE}/v1/keys/${user.qlaud_key_id}`, {
    method: "PATCH",
    headers: {
      "x-api-key": env.QLAUD_MASTER_KEY,
      "content-type": "application/json",
    },
    body: JSON.stringify({ max_spend_usd: newCapUsd }),
  });
  user.cap_usd = newCapUsd;
  await env.USER_KEYS.put(discordUserId, JSON.stringify(user));
}
