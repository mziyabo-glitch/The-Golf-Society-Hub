/**
 * Allow only in-app relative paths for post-auth redirects.
 * Rejects protocol-relative URLs, schemes, and backslash tricks.
 */
export function isSafeAppInternalPath(path: string | null | undefined): path is string {
  if (typeof path !== "string") return false;
  const p = path.trim();
  if (!p.startsWith("/")) return false;
  if (p.startsWith("//")) return false;
  if (p.includes("\\")) return false;
  if (p.includes("://")) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(p.slice(1))) return false;
  return true;
}
