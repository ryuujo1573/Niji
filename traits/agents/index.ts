import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { DomainError, InvocationContext } from "@zako.tv/identity-protocol";
export interface AgentRun {
  prompt: string;
  status: "proposed" | "completed" | "failed";
  model: string;
  initiatedBy: string;
  steps: Array<{ tool: string; input: Record<string, unknown>; output: unknown }>;
  output: string;
  createdAt: string;
}
export interface ModelApi {
  generate(system: string, prompt: string): Promise<{ text: string; model: string }>;
}
export class Model extends Context.Service<Model, ModelApi>()("pub/Model") {}
export interface AgentApi {
  run(context: InvocationContext, prompt: string): Effect.Effect<AgentRun & { id: string }, DomainError>;
}
export class Agents extends Context.Service<Agents, AgentApi>()("pub/Agents") {}
