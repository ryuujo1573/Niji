import type { Ai } from "@cloudflare/workers-types";
import * as Layer from "effect/Layer";
import { Model } from "@zako.tv/agent-protocol";
import { DomainError } from "@zako.tv/identity-protocol";

export function WorkersModelLive(binding: Ai, configuration: { model: string; traceId: string }) {
  if (configuration.model !== "@cf/meta/llama-3.1-8b-instruct-fp8") throw new DomainError("UNSUPPORTED_MODEL", "The selected model has no installed adapter", 503);
  return Layer.succeed(Model, {
    async generate(system, instruction) {
      const started = performance.now();
      console.log(JSON.stringify({ event: "model.started", traceId: configuration.traceId, model: configuration.model }));
      let result;
      try { result = await binding.run("@cf/meta/llama-3.1-8b-instruct-fp8", { messages: [{ role: "system", content: system }, { role: "user", content: instruction }], max_tokens: 1200, temperature: 0 }); }
      catch (error) {
        console.error(JSON.stringify({ event: "model.failed", traceId: configuration.traceId, model: configuration.model, durationMs: Math.round(performance.now() - started), errorName: error instanceof Error ? error.name : "unknown", providerCode: error && typeof error === "object" && "code" in error && typeof error.code === "number" ? error.code : null }));
        throw new DomainError("MODEL_UNAVAILABLE", "The configured model provider could not execute this request", 502);
      }
      if (!result || typeof result !== "object" || !("response" in result) || typeof result.response !== "string") {
        console.error(JSON.stringify({ event: "model.failed", traceId: configuration.traceId, model: configuration.model, durationMs: Math.round(performance.now() - started), errorName: "InvalidModelResponse", providerCode: null }));
        throw new DomainError("MODEL_UNAVAILABLE", "The configured model did not return text", 502);
      }
      console.log(JSON.stringify({ event: "model.completed", traceId: configuration.traceId, model: configuration.model, durationMs: Math.round(performance.now() - started) }));
      return { text: result.response, model: configuration.model };
    },
  });
}
