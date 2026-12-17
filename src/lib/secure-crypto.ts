// Cryptographic building blocks for passcode protection (the scheme is described in secure-store.ts) and for
// password-protected backups. Pure functions over Web Crypto: no storage and no module state.

export const ITERATIONS = 600_000;
/**
 * The most PBKDF2 iterations opening a password-protected backup may run. The app writes ITERATIONS
 * today; the ceiling is a clear multiple of that with headroom for future increases. A backup naming
 * more is treated as damaged rather than derived, because the count comes from the file and derivation
 * runs it as stated, so a crafted count in the hundreds of millions would hang the tab.
 */
export const MAX_BACKUP_ITERATIONS = 5_000_000;
/** The most PBKDF2 iterations a stored passcode or recovery setting may name: the same ceiling as a backup's. */
export const MAX_KDF_ITERATIONS = MAX_BACKUP_ITERATIONS;

/** The passcode settings stored on this device can't be used (damaged, or changed by hand). */
export class DamagedPasscodeSettingsError extends Error {
  constructor() {
    super('The passcode settings on this device are damaged, so the data can\'t be unlocked with the passcode. Use "Forgot passcode?" to unlock with the recovery key, or to start over and restore a backup.');
    this.name = 'DamagedPasscodeSettingsError';
  }
}

/** Values (and wrapped keys) written by earlier versions, and password-protected backups: AES-GCM, no additional data. */
export const PREFIX = 'enc1:';
/** Values bound to their place in storage: AES-GCM with the storage key or row as additional data. */
export const BOUND_PREFIX = 'enc2:';

export const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
export const b64Chunked = (bytes: Uint8Array) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};
export const unb64 = (text: string) => {
  if (typeof text !== 'string' || text.length === 0) throw new DamagedPasscodeSettingsError();
  try {
    // A plain loop, not Uint8Array.from(atob(text), fn): unlocking decodes every encrypted record, and the
    // per-character callback made that the slowest part of unlocking a full caseload on an iPad.
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    throw new DamagedPasscodeSettingsError();
  }
};

export async function deriveKey(passcode: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  // The count is read from the stored settings. PBKDF2 runs it as given, so a damaged or tampered value in the
  // billions would hang every unlock: it is checked here, where every passcode and recovery key is derived.
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_KDF_ITERATIONS) throw new DamagedPasscodeSettingsError();
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']);
}

export async function encryptWith(k: CryptoKey, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(text)));
  const all = new Uint8Array(iv.length + data.length);
  all.set(iv);
  all.set(data, iv.length);
  return PREFIX + b64Chunked(all);
}

export async function decryptWith(k: CryptoKey, stored: string): Promise<string> {
  if (!stored.startsWith(PREFIX)) throw new Error('Not encrypted');
  const all = unb64(stored.slice(PREFIX.length));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, k, all.subarray(12));
  return new TextDecoder().decode(plain);
}

/** Encrypts `text` bound to `context` (its place in storage): it opens only with the same context. */
export async function encryptBound(k: CryptoKey, text: string, context: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const additionalData = new TextEncoder().encode(context);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, k, new TextEncoder().encode(text)));
  const all = new Uint8Array(iv.length + data.length);
  all.set(iv);
  all.set(data, iv.length);
  return BOUND_PREFIX + b64Chunked(all);
}

/** Opens a value encryptBound wrote for `context`; throws for any other context, key or a changed value. */
export async function decryptBound(k: CryptoKey, stored: string, context: string): Promise<string> {
  if (!stored.startsWith(BOUND_PREFIX)) throw new Error('Not encrypted');
  const all = unb64(stored.slice(BOUND_PREFIX.length));
  const additionalData = new TextEncoder().encode(context);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData }, k, all.subarray(12));
  return new TextDecoder().decode(plain);
}

/** Wraps the data key under a credential-derived key; IV-prefixed, base64, `enc1:`. */
export async function wrapDek(dek: CryptoKey, kek: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = new Uint8Array(await crypto.subtle.wrapKey('raw', dek, kek, { name: 'AES-GCM', iv }));
  const all = new Uint8Array(12 + wrapped.length);
  all.set(iv);
  all.set(wrapped, 12);
  return PREFIX + b64Chunked(all);
}

/** Unwraps a data key wrapped with wrapDek; throws when the credential key is wrong. */
export async function unwrapDek(wrapped: string, kek: CryptoKey): Promise<CryptoKey> {
  if (!wrapped.startsWith(PREFIX)) throw new Error('Not a wrapped key');
  const all = unb64(wrapped.slice(PREFIX.length));
  return crypto.subtle.unwrapKey(
    'raw', all.subarray(12), kek, { name: 'AES-GCM', iv: all.subarray(0, 12) },
    { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'],
  );
}

/** A fresh random data key. Extractable, so it can be wrapped under a credential key. */
export async function newDataKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

// ---- Password-protected files (backups) ----

export interface PasswordProtected { v: 1; salt: string; iterations: number; data: string }

/** Encrypts text with a password (same scheme as the passcode: PBKDF2-SHA-256 key, AES-256-GCM). */
export async function encryptWithPassword(text: string, password: string): Promise<PasswordProtected> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const k = await deriveKey(password, salt, ITERATIONS);
  return { v: 1, salt: b64(salt), iterations: ITERATIONS, data: await encryptWith(k, text) };
}

/** Decrypts text encrypted with encryptWithPassword; throws if the password is wrong or the data damaged. */
export async function decryptWithPassword(payload: PasswordProtected, password: string): Promise<string> {
  if (!Number.isInteger(payload.iterations) || payload.iterations < 1 || payload.iterations > MAX_BACKUP_ITERATIONS) {
    throw new Error('This backup file is damaged or was not written by this app.');
  }
  const k = await deriveKey(password, unb64(payload.salt), payload.iterations);
  return decryptWith(k, payload.data);
}
