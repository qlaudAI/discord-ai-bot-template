# discord-ai-bot-template / cloudflare variant

Cloudflare Workers + KV + qlaud per-user spending caps. Tightest cold start (~5ms) and cheapest free tier — the recommended target for production Discord bots.

## Deploy to Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2FqlaudAI%2Fdiscord-ai-bot-template%2Ftree%2Fmain%2Fcloudflare)

The button forks the repo, runs `wrangler deploy`, and sets up the KV namespace. After it finishes you still need to:
1. Set secrets via `wrangler secret put` (see below).
2. Point Discord at the worker URL.
3. Register slash commands.

## Manual deploy

```bash
cd cloudflare
pnpm install

# 1. Provision a KV namespace for per-user keys
npx wrangler kv:namespace create USER_KEYS
# paste the resulting `id` into wrangler.toml's [[kv_namespaces]] block

# 2. Set secrets
echo "<DISCORD_PUBLIC_KEY>" | npx wrangler secret put DISCORD_PUBLIC_KEY
echo "<DISCORD_BOT_TOKEN>"  | npx wrangler secret put DISCORD_BOT_TOKEN
echo "<QLAUD_MASTER_KEY>"   | npx wrangler secret put QLAUD_MASTER_KEY

# 3. Set DISCORD_APPLICATION_ID in wrangler.toml [vars]

# 4. Deploy
npx wrangler deploy
```

## Post-deploy steps

1. Discord dev portal → your app → **Interactions Endpoint URL** → paste worker URL (e.g. `https://discord-ai-bot.<subdomain>.workers.dev`). Discord pings to verify.
2. Register slash commands:
   ```bash
   DISCORD_APPLICATION_ID=… DISCORD_BOT_TOKEN=… node ../scripts/register-commands.mjs
   ```
   Add `GUILD_ID=<server-id>` for instant propagation during testing.
3. OAuth2 → URL Generator. Scopes: `bot`, `applications.commands`. Use the URL to invite the bot to a server.

## Configuration

`wrangler.toml` `[vars]`:

| Var | Default | Purpose |
|---|---|---|
| `DEFAULT_USER_CAP_USD` | `2` | Monthly cap minted for each new member |
| `DEFAULT_MODEL` | `claude-haiku-4-5` | Cheap+fast Anthropic model — good default for chat |

Change `DEFAULT_MODEL` to any qlaud-supported slug (`gpt-5.4-mini`, `claude-sonnet-4-6`, etc.). See `https://api.qlaud.ai/v1/catalog` for the full list.
