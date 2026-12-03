import { describe, expect, test } from "bun:test";
import { mountedPageUrl, resolveMount } from "./mount.ts";
import { renderStudio } from "../studio/index.ts";

const mounts = [
  { origin: "https://zako.tv", basePath: "/pub" },
  { origin: "https://example.workers.dev", basePath: "" },
  { origin: "http://localhost:8787", basePath: "" },
  { origin: "http://localhost:8787", basePath: "/pub" },
];

describe("application mounts", () => {
  test("normalizes only the configured segment prefix", () => {
    expect(resolveMount(new URL("https://zako.tv/pub/api/session?q=1"), mounts)).toEqual({ basePath: "/pub", path: "/api/session" });
    for (const path of ["/", "/public", "/pub-other", "/api-explorer/", "/api/session"]) expect(resolveMount(new URL(`https://zako.tv${path}`), mounts)).toBeNull();
    expect(resolveMount(new URL("https://unapproved.test/pub/"), mounts)).toBeNull();
  });
  test("canonicalizes the mount root and HTTPS without losing a query", () => {
    expect(resolveMount(new URL("https://zako.tv/pub?q=1"), mounts)).toEqual({ basePath: "/pub", path: "/", redirect: "https://zako.tv/pub/?q=1" });
    expect(resolveMount(new URL("http://zako.tv/pub/api/session?q=1"), mounts)?.redirect).toBe("https://zako.tv/pub/api/session?q=1");
  });
  test("preserves root callers and prefers the longest matching mount", () => {
    expect(resolveMount(new URL("https://example.workers.dev/api/session"), mounts)).toEqual({ basePath: "", path: "/api/session" });
    expect(resolveMount(new URL("http://localhost:8787/pub/sites/alpha/en"), mounts)).toEqual({ basePath: "/pub", path: "/sites/alpha/en" });
    expect(resolveMount(new URL("http://localhost:8787/"), mounts)).toEqual({ basePath: "", path: "/" });
  });
  test("prefixes only owned document URLs, leaving fragments and other apps alone", () => {
    for (const value of ["/", "/?q=1", "/assets/composer.js", "/themes/alpha.css", "/published/alpha/assets/abc/style.css", "/sites/alpha/en", "/preview/alpha/one/en"]) expect(mountedPageUrl(value, "/pub")).toBe(`/pub${value}`);
    for (const value of ["#main-content", "//external.test/icon.svg", "https://external.test/", "/api-explorer/", "/pub/already", "relative.html"]) expect(mountedPageUrl(value, "/pub")).toBe(value);
    expect(mountedPageUrl("/assets/style.css", "")).toBe("/assets/style.css");
  });
  test("Studio exposes the mount and scoped assets with a compatible root default", () => {
    const html = renderStudio("/pub");
    expect(html).toContain('name="application-base" content="/pub"');
    for (const file of ["favicon.svg", "style.css", "studio.js"]) expect(html).toContain(`/pub/assets/${file}`);
    expect(renderStudio()).toContain('src="/assets/studio.js"');
    expect(() => renderStudio('/pub" onload="bad')).toThrow();
  });
});
