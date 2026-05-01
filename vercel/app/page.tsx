// Status page so deployers have something to look at after deploy
// to confirm things are running. The actual bot lives at
// /api/interactions, which Discord posts to.

export default function StatusPage() {
  return (
    <main
      style={{
        maxWidth: 720,
        margin: "60px auto",
        padding: "0 24px",
        lineHeight: 1.7,
        color: "#1a1a1a",
      }}
    >
      <h1 style={{ fontSize: 28, margin: 0 }}>Discord AI Bot — running</h1>
      <p style={{ color: "#666" }}>
        This Next.js app is the backend for a Discord slash-command bot
        powered by <a href="https://qlaud.ai">qlaud</a>.
      </p>

      <h2 style={{ marginTop: 32 }}>Setup checklist</h2>
      <ol>
        <li>
          Set Discord&apos;s &ldquo;Interactions Endpoint URL&rdquo; on this
          app to <code>{`<your-domain>/api/interactions`}</code>.
        </li>
        <li>
          Set env vars: <code>DISCORD_PUBLIC_KEY</code>,{" "}
          <code>DISCORD_BOT_TOKEN</code>, <code>DISCORD_APPLICATION_ID</code>,{" "}
          <code>QLAUD_MASTER_KEY</code>.
        </li>
        <li>
          Connect a Vercel KV (or Upstash Redis) database — env vars
          (<code>KV_*</code>) are auto-injected.
        </li>
        <li>
          Run <code>node scripts/register-commands.mjs</code> from the repo
          root to push slash commands to Discord.
        </li>
      </ol>

      <p style={{ marginTop: 32, color: "#888", fontSize: 14 }}>
        Source:{" "}
        <a href="https://github.com/qlaudAI/discord-ai-bot-template">
          github.com/qlaudAI/discord-ai-bot-template
        </a>
      </p>
    </main>
  );
}
