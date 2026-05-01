// Cloudflare Worker bindings — populated by wrangler.toml.
export type Env = {
  USER_KEYS: KVNamespace;
  DISCORD_APPLICATION_ID: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_BOT_TOKEN: string;
  QLAUD_MASTER_KEY: string;
  DEFAULT_USER_CAP_USD: string;
  DEFAULT_MODEL: string;
};

// What we store in KV per Discord user.
export type StoredUserKey = {
  qlaud_key_id: string;
  qlaud_secret: string;
  thread_id: string;
  cap_usd: number;
  created_at: number;
};
