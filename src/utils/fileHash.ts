export function bufferToLowerHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function computeFileSha256Hex(
  input: Blob | ArrayBuffer | Uint8Array
): Promise<string> {
  if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
    throw new Error('SHA-256 hashing is unavailable in this environment.');
  }
  let arrayBuffer: ArrayBuffer;
  if (input instanceof ArrayBuffer) {
    arrayBuffer = input;
  } else if (input instanceof Uint8Array) {
    arrayBuffer = input.slice().buffer;
  } else {
    arrayBuffer = await input.arrayBuffer();
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', arrayBuffer);
  return bufferToLowerHex(digest);
}

export async function computeFilesPrimarySha256(files: File[]): Promise<string | null> {
  if (!files || files.length === 0) return null;
  if (typeof globalThis.crypto?.subtle?.digest !== 'function') return null;

  if (files.length === 1) {
    return computeFileSha256Hex(files[0]);
  }

  // Deterministic composite SHA-256 across sorted individual file hashes for multi-file bundles
  const hashes = await Promise.all(files.map((f) => computeFileSha256Hex(f)));
  const combined = new TextEncoder().encode(hashes.sort().join(':'));
  return computeFileSha256Hex(combined);
}
