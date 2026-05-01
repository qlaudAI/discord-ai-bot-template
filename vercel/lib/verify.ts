// Discord interactions are signed Ed25519. Verify the signature
// against the timestamp + body using Discord's public key (set in
// the bot's app configuration). Failing this check rejects the
// request — Discord's interaction endpoint must reject unsigned
// requests or the bot can't be registered.

import nacl from "tweetnacl";

export function verifyDiscordSignature(
  publicKey: string,
  signature: string,
  timestamp: string,
  body: string,
): boolean {
  try {
    const message = new TextEncoder().encode(timestamp + body);
    return nacl.sign.detached.verify(
      message,
      hexToUint8(signature),
      hexToUint8(publicKey),
    );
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
