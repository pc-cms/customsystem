// Player and editor share this allowlist. HTML and web backgrounds also run in a sandbox.
export function urlFor(value) {
  if (!value || typeof value !== 'string') return '';
  if (/^\/jackpot-assets\/[a-z0-9-]+\.svg$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    return '';
  }
  return '';
}
