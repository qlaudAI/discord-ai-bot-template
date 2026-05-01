// What we store in Vercel KV per Discord user.
export type StoredUserKey = {
  qlaud_key_id: string;
  qlaud_secret: string;
  thread_id: string;
  cap_usd: number;
  created_at: number;
};
