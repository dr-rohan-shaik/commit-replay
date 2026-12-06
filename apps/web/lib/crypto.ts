// AES-256-GCM encryption for secrets at rest
//
// Uses a key derived from ENCRYPTION_KEY env var (32 bytes hex = 64 chars).
// Falls back to a development key if not set (with warning).

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // GCM recommended IV size
const SALT_LENGTH = 16;
const KEY_LENGTH = 32;
const TAG_LENGTH = 16;

/** Get or derive the encryption key from env. Lazily initialized to avoid build-time failures. */
let _key: Buffer | null = null;
function getEncryptionKey(): Buffer {
  if (_key) return _key;
  const envKey = process.env.ENCRYPTION_KEY;
  if (envKey) {
    if (envKey.length !== 64 || !/^[0-9a-fA-F]{64}$/.test(envKey)) {
      throw new Error('ENCRYPTION_KEY must be a 64-character hex string (32 bytes)');
    }
    _key = Buffer.from(envKey, 'hex');
    return _key;
  }

  // Development fallback: derive from a fixed secret + app name
  // WARNING: Do not use in production without setting ENCRYPTION_KEY
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
    throw new Error('ENCRYPTION_KEY must be set in production');
  }
  console.warn('[crypto] ENCRYPTION_KEY not set — using development fallback (insecure)');
  _key = scryptSync('commit-replay-dev-fallback', 'salt', KEY_LENGTH);
  return _key;
}

/** Encrypt a plaintext string. Returns base64: iv + ciphertext + authTag. */
export function encrypt(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, ciphertext, authTag]).toString('base64');
}

/** Decrypt a string produced by encrypt(). */
export function decrypt(ciphertextB64: string): string {
  const key = getEncryptionKey();
  const data = Buffer.from(ciphertextB64, 'base64');
  if (data.length < IV_LENGTH + TAG_LENGTH) {
    throw new Error('Invalid ciphertext: too short');
  }
  const iv = data.subarray(0, IV_LENGTH);
  const authTag = data.subarray(data.length - TAG_LENGTH);
  const ciphertext = data.subarray(IV_LENGTH, data.length - TAG_LENGTH);
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}

/** Try to decrypt; if it fails (legacy plaintext), return original. */
export function decryptOrPlaintext(value: string): string {
  try {
    return decrypt(value);
  } catch {
    // Likely legacy unencrypted value — return as-is
    return value;
  }
}