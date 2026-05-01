# discord-ai-bot-template / vercel variant

Next.js + Vercel KV + qlaud per-user spending caps. One-click deploy below.

## Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FqlaudAI%2Fdiscord-ai-bot-template&root-directory=vercel&env=DISCORD_APPLICATION_ID,DISCORD_PUBLIC_KEY,DISCORD_BOT_TOKEN,QLAUD_MASTER_KEY,DEFAULT_USER_CAP_USD,DEFAULT_MODEL&envDescription=Get%20Discord%20%2B%20qlaud%20keys%20before%20clicking%20deploy.&envLink=https%3A%2F%2Fgithub.com%2FqlaudAI%2Fdiscord-ai-bot-template%23setup&project-name=discord-ai-bot&repository-name=discord-ai-bot)

## Setup

1. **Vercel KV** — In the project's Storage tab, create a new KV (Upstash) database and connect it. The `KV_*` env vars get injected automatically.
2. **Discord app** — at [discord.com/developers/applications](https://discord.com/developers/applications):
   - General Information → copy `APPLICATION ID` and `PUBLIC KEY` to env.
   - Bot → reset token, copy → `DISCORD_BOT_TOKEN`.
   - General Information → set `INTERACTIONS ENDPOINT URL` to `https://<your-vercel-domain>/api/interactions`. Discord pings to verify; the bot returns 200 → endpoint is saved.
3. **Register slash commands** — from this directory, run:
   ```bash
   DISCORD_APPLICATION_ID=… DISCORD_BOT_TOKEN=… node ../scripts/register-commands.mjs
   ```
   For testing add `GUILD_ID=<server-id>` for instant propagation; otherwise global commands take ~1 hour.
4. **Invite the bot** — OAuth2 → URL Generator → scopes: `bot` + `applications.commands` → use the URL.

## Local dev

```bash
cd vercel
pnpm install
cp .env.example .env.local
# fill in keys; for KV use `vercel env pull` after linking
vercel link
vercel env pull
pnpm dev
```

Then expose your local server with ngrok / cloudflared so Discord can reach it for testing.

## Architecture

The interactions endpoint is a Next.js Node-runtime route handler at [`app/api/interactions/route.ts`](app/api/interactions/route.ts). On `/chat`, it returns a deferred response immediately (Discord requires <3s) and uses Vercel's `waitUntil()` to do the qlaud round-trip + Discord PATCH after the response is sent.

Per-user qlaud keys are stored in Vercel KV. First `/chat` from a user mints a fresh key with the `DEFAULT_USER_CAP_USD` cap; subsequent calls reuse it.
