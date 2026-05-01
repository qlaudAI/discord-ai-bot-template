# discord-ai-bot-template

A Discord bot with **per-user AI spending caps** and **persistent chat history per member**, deployable to Cloudflare Workers in under 5 minutes.

Each Discord member gets their own qlaud key (auto-minted on first `/chat`), their own conversation thread that persists across sessions, and a monthly USD cap that the gateway enforces — so one user can't burn the server's wallet by spamming the bot.

## Why this template exists

Most Discord AI bot templates use a single OpenAI key for the whole server. Result: one user can drain the budget in an afternoon, and there's no per-member usage attribution. This template fixes that by routing every member through their own [qlaud](https://qlaud.ai) key with a hard spending cap.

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

## Deploy in 5 minutes

### 1. Create a Discord application

Go to <https://discord.com/developers/applications> → New Application → name it.

Note these values:
- Application ID (top of the General Information page)
- Public Key (also on General Information)
- Bot Token (Bot tab → Reset Token, copy it once)

### 2. Sign up for qlaud

Sign up at <https://qlaud.ai>, top up the wallet (free $200 starter credit), and mint a master-scope key from the [/keys page](https://qlaud.ai/keys). You'll need it as `QLAUD_MASTER_KEY`.

### 3. Clone + deploy

```bash
git clone https://github.com/qlaudAI/discord-ai-bot-template
cd discord-ai-bot-template
pnpm install

# Provision a KV namespace for per-user keys
npx wrangler kv:namespace create USER_KEYS
# Paste the resulting `id` into wrangler.toml's [[kv_namespaces]] block.

# Set secrets:
echo "<DISCORD_PUBLIC_KEY>" | npx wrangler secret put DISCORD_PUBLIC_KEY
echo "<DISCORD_BOT_TOKEN>"  | npx wrangler secret put DISCORD_BOT_TOKEN
echo "<QLAUD_MASTER_KEY>"   | npx wrangler secret put QLAUD_MASTER_KEY

# Set the application ID in wrangler.toml [vars] (already a placeholder).

# Deploy:
npx wrangler deploy
```

### 4. Tell Discord where to deliver interactions

Discord developer portal → your app → General Information → **Interactions Endpoint URL** → paste your worker's URL (e.g. `https://discord-ai-bot.<your-subdomain>.workers.dev`).

Discord will ping the URL to verify; this template handles that automatically.

### 5. Register slash commands

```bash
DISCORD_APPLICATION_ID=… DISCORD_BOT_TOKEN=… node scripts/register-commands.mjs

# Or for instant testing, scope to one guild:
DISCORD_APPLICATION_ID=… DISCORD_BOT_TOKEN=… GUILD_ID=… node scripts/register-commands.mjs
```

### 6. Invite the bot to your server

Discord developer portal → OAuth2 → URL Generator. Scopes: `bot`, `applications.commands`. Permissions: `Send Messages`, `Read Message History`, `Use Slash Commands`. Open the generated URL → pick your server → authorize.

You're done. `/chat hello` in any channel and the bot responds.

## Configuration

`wrangler.toml` `[vars]`:

| Var | Default | Purpose |
|---|---|---|
| `DEFAULT_USER_CAP_USD` | `2` | Monthly cap minted for each new member |
| `DEFAULT_MODEL` | `claude-haiku-4-5` | Cheap+fast Anthropic model — good default for chat |

To use a different model, change `DEFAULT_MODEL` to any qlaud-supported slug (`gpt-5.4-mini`, `deepseek-chat`, `claude-sonnet-4-6`, etc.). See `https://api.qlaud.ai/v1/catalog` for the full list.

## Architecture

```
Discord interaction
       ↓
 [Cloudflare Workers]
       ↓
  verify Ed25519 signature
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
- A KV record on the worker (caches the mapping)

`/reset` clears the KV record; the next `/chat` mints a new thread (history wiped, cap preserved).

## Cost math

For a 100-member Discord server with 30 active users / month:

- Each active user uses ~$0.50–$2 of API at Haiku 4.5 pricing (depends on their volume)
- Server admin's qlaud wallet: ~$15–$60/month covers everyone
- Compare ChatGPT Plus: $20/user × 30 users = $600/month for the same usage

Per-user caps mean the worst case is bounded. Bump caps for power users via `/setcap`; everyone else stays at the default.

## What this template DOES NOT do

- **Voice support.** Discord voice channels would require WebRTC + a separate audio pipeline. Out of scope.
- **DM bot.** Slash commands work in servers; DM support requires extra OAuth scopes. Easy to add — pull request welcome.
- **Image generation in-chat.** The bot can call qlaud's image-gen tool, but Discord's preview rendering is finicky. The bot returns the image URL; Discord auto-embeds it.
- **Multi-server isolation.** Currently a member who's in two servers sees the same chat history in both. To isolate per-server, key the KV record by `${guildId}:${userId}` instead of `${userId}`.

## License

MIT. Fork it, ship it, mention us if you want.

## Built with

- [qlaud](https://qlaud.ai) — managed AI stack (gateway, threads, tools, per-user billing)
- [Cloudflare Workers](https://workers.cloudflare.com) — edge runtime
- [discord-api-types](https://discord-api-types.dev) — typed Discord interaction shapes
- [tweetnacl](https://github.com/dchest/tweetnacl-js) — Ed25519 signature verification (Discord requires it)
