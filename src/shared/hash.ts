/**
 * Computes a fast non-cryptographic 32-bit FNV-1a hash encoded in base 36 or 16.
 * Used for session cache keys and OpenCode context fingerprints.
 */
export function fnv1aHash(input: string, radix: 16 | 36 = 36): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(radix);
}
