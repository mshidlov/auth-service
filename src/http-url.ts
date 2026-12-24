/** Parses an optional http(s) URL from the environment; anything else fails the boot. */
export function parseHttpUrl(
  name: string,
  value: string | undefined,
): URL | undefined {
  if (!value) {
    return undefined;
  }
  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (!['http:', 'https:'].includes(url?.protocol)) {
    throw new Error(`${name} must be an http(s) URL`);
  }
  return url;
}
