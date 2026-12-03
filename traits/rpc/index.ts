export interface RpcResponse<T> { data: T; traceId: string }
export interface RpcRequest {
  path: string;
  method?: "GET" | "POST" | "PATCH";
  body?: unknown;
  operationId?: string;
  signal?: AbortSignal;
}
export interface RpcClient { request<T>(request: RpcRequest): Promise<RpcResponse<T>> }
export class RpcError extends Error {
  constructor(message: string, readonly traceId: string, readonly status: number, readonly code: string) { super(message); this.name = "RpcError"; }
}
