/**
 * The matching connection's session key, as the client sends it in mlogin.login.
 *
 * Source: aces.exe 2.61.0.37, mlogin.login assembly (0x44e8160):
 * - the client picks a random 16-byte session key;
 * - "session_key_evp" (base64 of the key) and other fields such as "chard_token" go into a
 *   small JSON object, which is encrypted with the matching server's RSA public key
 *   (PKCS#1 v1.5 padding, 0x44e9518) and sent base64-encoded as the request's "login" field;
 * - "auth_jwt_enc" is the sign-in JWT under AES-128-GCM with the session key: base64 of
 *   12-byte nonce, ciphertext and 16-byte tag (0x44e8d3c..0x44e8e5d).
 *
 * The exe patch online/matching-server-public-key puts the local server's public key in
 * place of Gaijin's; local-matching-server.key.pem is the matching private key. It protects
 * nothing (both ends run on the player's machine) and is fixed so the patch bytes are fixed.
 */
import { constants, createDecipheriv, createPrivateKey, privateDecrypt, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SESSION_KEY_BYTES = 16;
const GCM_NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;

let serverKey: KeyObject | undefined;

function localServerKey(): KeyObject {
  serverKey ??= createPrivateKey(readFileSync(join(import.meta.dirname, 'local-matching-server.key.pem')));
  return serverKey;
}

export interface UnwrappedLogin {
  readonly sessionKey: Buffer;
  /** The decrypted JSON's field names, for the traffic log (values stay private). */
  readonly fields: readonly string[];
}

/** Decrypt the "login" field of mlogin.login and read the session key from it. */
export function unwrapSessionKey(loginField: string): UnwrappedLogin {
  const sealed = Buffer.from(loginField, 'base64');
  // PKCS#1 v1.5 padding is removed here rather than by OpenSSL: Node refuses that padding
  // for private-key decryption (CVE-2023-46809), which matters only for servers exposed to
  // attackers, not for a local server talking to its own client.
  const padded = privateDecrypt({ key: localServerKey(), padding: constants.RSA_NO_PADDING }, sealed);
  const text = stripPkcs1Type2(padded).toString('utf8');
  const inner: unknown = JSON.parse(text);
  if (typeof inner !== 'object' || inner === null) throw new Error('matching login: sealed content is not a JSON object');
  const encoded = (inner as Record<string, unknown>).session_key_evp;
  if (typeof encoded !== 'string') throw new Error('matching login: no session_key_evp in the sealed content');
  const sessionKey = Buffer.from(encoded, 'base64');
  if (sessionKey.length !== SESSION_KEY_BYTES) throw new Error(`matching login: session key is ${sessionKey.length} bytes, expected ${SESSION_KEY_BYTES}`);
  return { sessionKey, fields: Object.keys(inner) };
}

/** Read the sign-in JWT from the client's authenticated envelope. */
export function decryptMatchingJwt(sessionKey: Buffer, authJwtEnc: string): string | undefined {
  const sealed = Buffer.from(authJwtEnc, 'base64');
  if (sealed.length < GCM_NONCE_BYTES + GCM_TAG_BYTES) return undefined;
  const nonce = sealed.subarray(0, GCM_NONCE_BYTES);
  const tag = sealed.subarray(sealed.length - GCM_TAG_BYTES);
  const body = sealed.subarray(GCM_NONCE_BYTES, sealed.length - GCM_TAG_BYTES);
  try {
    const decipher = createDecipheriv('aes-128-gcm', sessionKey, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8').replace(/\0+$/, '');
  } catch {
    return undefined;
  }
}

/** RSAES-PKCS1-v1_5 decoding (RFC 8017 7.2.2): 00 02 <at least 8 nonzero bytes> 00 <message>. */
function stripPkcs1Type2(block: Buffer): Buffer {
  if (block[0] !== 0x00 || block[1] !== 0x02) throw new Error('matching login: sealed block has no PKCS#1 v1.5 encryption padding (wrong key?)');
  const separator = block.indexOf(0x00, 2);
  if (separator < 10) throw new Error('matching login: malformed PKCS#1 v1.5 padding');
  return block.subarray(separator + 1);
}
