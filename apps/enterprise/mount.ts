export interface ApplicationMount { origin: string; basePath: string }
export interface RequestMount { basePath: string; path: string; redirect?: string }

export function resolveMount(url: URL, mounts: readonly ApplicationMount[]): RequestMount | null {
  const secureOrigin = url.protocol === "http:" ? `https://${url.host}` : url.origin;
  const mount = mounts.filter(mount => (mount.origin === url.origin || mount.origin === secureOrigin) && (!mount.basePath || url.pathname === mount.basePath || url.pathname.startsWith(`${mount.basePath}/`)))
    .sort((a, b) => b.basePath.length - a.basePath.length)[0];
  if (!mount) return null;
  const canonical = new URL(url);
  if (mount.origin !== url.origin) canonical.protocol = "https:";
  if (mount.basePath && url.pathname === mount.basePath) canonical.pathname += "/";
  return { basePath: mount.basePath, path: url.pathname.slice(mount.basePath.length) || "/", ...(canonical.href !== url.href ? { redirect: canonical.href } : {}) };
}

export function mountedPageUrl(value: string, basePath: string): string {
  return basePath && (/^\/(?:[?#]|$)/.test(value) || /^\/(?:assets|themes|published|sites|preview)\//.test(value)) ? basePath + value : value;
}
