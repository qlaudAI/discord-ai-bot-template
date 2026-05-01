# discord-ai-bot-template

A Discord bot with **per-user AI spending caps** and **persistent chat history per member**. Each Discord member gets their own [qlaud](https://qlaud.ai) key (auto-minted on first `/chat`), their own conversation thread that persists across sessions, and a monthly USD cap the gateway enforces — so one user can't burn the server's wallet by spamming the bot.

## Pick a deploy target

This repo ships **two parallel implementations** of the same bot. Same slash commands, same per-user-key model, different runtimes:

|  | [`cloudflare/`](cloudflare) | [`vercel/`](vercel) |
|---|---|---|
| Runtime | Cloudflare Workers | Next.js Edge/Node on Vercel |
| KV store | Cloudflare KV | Vercel KV (Upstash Redis) |
| Cold start | ~5 ms | ~50–200 ms |
| Free tier | 100k req/day | 100k req/month |
| Best for | Production Discord bots | Vercel-first stacks, easier dashboard UX |

The two are functionally identical — pick whichever matches the stack you already have. **Cloudflare is recommended for production** (tighter Discord 3-second-budget, cheaper, simpler).

### One-click deploy

Cloudflare:

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FqlaudAI%2Fdiscord-ai-bot-template%2Ftree%2Fmain%2Fcloudflare)

Vercel (uses the `vercel/` subdirectory):

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FqlaudAI%2Fdiscord-ai-bot-template&root-directory=vercel&env=DISCORD_APPLICATION_ID,DISCORD_PUBLIC_KEY,DISCORD_BOT_TOKEN,QLAUD_MASTER_KEY,DEFAULT_USER_CAP_USD,DEFAULT_MODEL&envDescription=Get%20Discord%20%2B%20qlaud%20keys%20before%20clicking%20deploy.&project-name=discord-ai-bot&repository-name=discord-ai-bot)

Both flows still need post-deploy work (Discord interactions URL + slash command registration). See [cloudflare/README.md](cloudflare/README.md) or [vercel/README.md](vercel/README.md).

## Why this template

Most Discord AI bot templates use a single OpenAI key for the whole server. Result: one user can drain the budget in an afternoon, and there's no per-member usage attribution. This template fixes that by routing every member through their own qlaud key with a hard spending cap.

| Feature | Single-key bots | This template |
|---|---|---|
| Per-user spending cap | ❌ | ✅ ($2/mo default, admin-configurable) |
| Per-user chat history | ⚠️ Manual | ✅ Server-side via qlaud Threads API |
| Tool use (web search, image gen) | ⚠️ Manual | ✅ via `tools_mode: "tenant"` |
| Cost-per-member analytics | ❌ | ✅ via qlaud `/v1/keys/:id/usage` |
| Cross-model (Claude, GPT, etc.) | ❌ Lock-in | ✅ Just change `DEFAULT_MODEL` |

## Slash commands

```
/chat <message>        Chat with the AI. First call mints your key + thread.
/usage                 Show your spend + remaining cap.
/reset                 Clear your chat history (mints a new thread).
/setcap <user> <usd>   Admin: bump a member's spending cap.
```

## Architecture

```
Discord interaction
       ↓
[Cloudflare Worker | Vercel Function]
       ↓
verify Ed25519 signature (Discord public key + timestamp + body)
       ↓
route by command
       ↓
KV: get/mint user's qlaud key (per Discord user ID)
       ↓
POST /v1/threads/:id/messages → qlaud edge
       ↓
qlaud:
  – enforces per-user spend cap (returns 402 if over)
  – loads conversation history server-side
  – dispatches any tool calls (web search, image gen)
  – persists the new turn
       ↓
edit deferred Discord reply with the assistant's response
```

Every Discord user maps to:
- A qlaud key (`qlk_live_…`) with their cap
- A qlaud thread (persistent conversation history)
- A KV record (caches the mapping; same shape on either runtime)

`/reset` clears the KV record; the next `/chat` mints a new thread (history wiped, cap preserved).

## Cost math

For a 100-member Discord server with 30 active users / month:

- Each active user uses ~$0.50–$2 of API at Haiku 4.5 pricing (depends on volume)
- Server admin's qlaud wallet: ~$15–$60/month covers everyone
- Compare ChatGPT Plus: $20/user × 30 users = $600/month for the same usage

Per-user caps mean the worst case is bounded. Bump caps for power users via `/setcap`; everyone else stays at the default.

## What this template DOES NOT do

- **Voice support.** Discord voice channels would require WebRTC + a separate audio pipeline. Out of scope.
- **DM bot.** Slash commands work in servers; DM support requires extra OAuth scopes. Easy to add — pull request welcome.
- **Multi-server isolation.** Currently a member who's in two servers sees the same chat history in both. To isolate per-server, key the KV record by `${guildId}:${userId}`.

## Sister projects

- **[ai-chat-saas-starter](https://github.com/qlaudAI/ai-chat-saas-starter)** — same per-user-keys pattern, but a Next.js SaaS app with Clerk + Stripe.
- **[ai-support-widget](https://github.com/qlaudAI/ai-support-widget)** — embeddable chat widget for any website.

## License

MIT.

## Built with

- [qlaud](https://qlaud.ai) — managed AI stack (gateway, threads, tools, per-user billing)
- [discord-api-types](https://discord-api-types.dev) — typed Discord interaction shapes
- [tweetnacl](https://github.com/dchest/tweetnacl-js) — Ed25519 signature verification (Discord requires it)
