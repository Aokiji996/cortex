/**
 * Web addresses: the one rule by which the reading rules, the commands and both hosts tell an
 * address on the web from a file of the talk. Imports nothing, so the browser and Node share it.
 */

/** Whether an address names a scheme (`https:`, `data:`, `mailto:`), so it is not a file. */
export function hasScheme(address: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(address);
}

/**
 * Whether an address is a web address, never a file of the talk: it names a scheme (hasScheme)
 * or starts with `//`, which a browser reads as a host (`//cdn.example.org/logo.png`).
 */
export function isWebAddress(address: string): boolean {
  return hasScheme(address) || address.startsWith('//');
}
