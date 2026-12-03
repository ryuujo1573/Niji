import { RpcError, type RpcClient, type RpcRequest } from "@zako.tv/rpc-protocol";
export { RpcError } from "@zako.tv/rpc-protocol";

export function createHttpClient(options: { baseURL: string; basePath?: string; fetch?: typeof fetch; headers?: () => HeadersInit }): RpcClient {
  const base = new URL(options.baseURL);
  const basePath = options.basePath ?? "";
  if (basePath && !/^(\/[a-z0-9-]+)+$/.test(basePath)) throw new RpcError("Invalid application base path", "", 400, "INVALID_DESTINATION");
  const transport = options.fetch ?? fetch;
  return {
    async request<T>({ path, method = "GET", body, operationId, signal }: RpcRequest) {
      const url = new URL(path, base);
      if (url.origin !== base.origin || !url.pathname.startsWith("/api/")) throw new RpcError("RPC destination is outside this application", "", 400, "INVALID_DESTINATION");
      url.pathname = basePath + url.pathname;
      const headers = new Headers(options.headers?.());
      if (method !== "GET") {
        headers.set("content-type", "application/json");
        headers.set("idempotency-key", operationId ?? crypto.randomUUID());
      }
      const response = await transport(url, { method, headers, credentials: "same-origin", body: method === "GET" ? undefined : JSON.stringify(body ?? {}), signal });
      const traceId = response.headers.get("x-trace-id") ?? "";
      const result: unknown = await response.json();
      if (!result || typeof result !== "object" || !("traceId" in result) || result.traceId !== traceId) throw new RpcError("Invalid RPC response", traceId, 502, "INVALID_RESPONSE");
      if (!response.ok) {
        const error = "error" in result ? result.error : undefined;
        if (error && typeof error === "object" && "message" in error && "code" in error && typeof error.message === "string" && typeof error.code === "string") throw new RpcError(error.message, traceId, response.status, error.code);
        throw new RpcError("The request failed", traceId, response.status, "REQUEST_FAILED");
      }
      if (!("data" in result)) throw new RpcError("Invalid RPC response", traceId, 502, "INVALID_RESPONSE");
      return { data: result.data as T, traceId };
    },
  };
}
