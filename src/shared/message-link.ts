export function parseMessageLink(value: unknown): URL | undefined {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\u0000-\u0020\u007f\\]/.test(value)) return;

  try {
    const url = new URL(value);
    if (!url.username && !url.password) return url;
  } catch {
    // Invalid URLs are rendered as text.
  }
}
