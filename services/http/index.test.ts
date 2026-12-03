import { describe, expect, test } from "bun:test";
import { createHttpClient } from "./index.ts";

describe("mounted HTTP transport", () => {
  for (const basePath of [undefined, "/pub"]) test(`routes logical APIs with base path ${basePath ?? "root"}`, async () => {
    let destination = "", sent: RequestInit | undefined;
    const client = createHttpClient({ baseURL: "https://zako.tv", basePath, fetch: (async (url, init) => {
      destination = String(url); sent = init;
      return Response.json({ data: { saved: true }, traceId: "trace" }, { headers: { "x-trace-id": "trace" } });
    }) as typeof fetch });
    expect((await client.request({ path: "/api/t/alpha/cells?limit=2", method: "POST", body: { name: "Example" }, operationId: "operation" })).data).toEqual({ saved: true });
    expect(destination).toBe(`https://zako.tv${basePath ?? ""}/api/t/alpha/cells?limit=2`);
    expect(sent?.credentials).toBe("same-origin");
    expect(new Headers(sent?.headers).get("idempotency-key")).toBe("operation");
  });
  test("mounting does not relax destination confinement", async () => {
    const client = createHttpClient({ baseURL: "https://zako.tv", basePath: "/pub", fetch: (async () => { throw new Error("transport must not run"); }) as unknown as typeof fetch });
    for (const path of ["https://attacker.test/api/session", "//attacker.test/api/session", "/api/../../api-explorer/", "/pub/api/session", "/assets/studio.js"]) await expect(client.request({ path })).rejects.toMatchObject({ code: "INVALID_DESTINATION" });
    for (const basePath of ["/pub/", "//other", "/pub/../escape", "/pub?query"]) expect(() => createHttpClient({ baseURL: "https://zako.tv", basePath })).toThrow();
  });
});
