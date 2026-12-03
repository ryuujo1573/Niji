import type { RegistrationPolicy } from "../../traits/identity/index.ts";
import type { Distribution } from "../../traits/control/index.ts";
import configuration from "./distribution.json";
import { resolveDistribution } from "../../shared/distribution/index.ts";
import { componentCatalog } from "./catalog.ts";

export interface EnterpriseDistribution extends Distribution {
  identity: RegistrationPolicy;
  mounts: { origin: string; basePath: string }[];
  ai: { provider: "workers-ai"; model: string; allowedModels: string[] };
}

const namePattern = /^[a-z][a-z0-9-]{1,61}[a-z0-9]$/;
const runtime = configuration.spec.runtime;
const infrastructure = configuration.spec.infrastructure;

function requireConfiguration(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`Invalid enterprise deployment: ${message}`);
}

requireConfiguration(configuration.apiVersion === "fcms.zako.tv/v1alpha1", "unsupported apiVersion");
requireConfiguration(configuration.kind === "EnterpriseDeployment", "unsupported kind");
requireConfiguration(runtime.schemaVersion === 1, "unsupported runtime schema");
requireConfiguration(infrastructure.provider === "cloudflare", "unsupported infrastructure provider");
requireConfiguration(infrastructure.state === "local", "unsupported state backend");
for (const name of [configuration.metadata.name, infrastructure.workerName, infrastructure.databaseName, infrastructure.artifactBucketName]) {
  requireConfiguration(namePattern.test(name), "invalid resource name");
}
requireConfiguration(new Set(runtime.tenants.map((tenant) => tenant.id)).size === runtime.tenants.length, "duplicate tenant id");
requireConfiguration(runtime.tenants.length > 0, "at least one tenant is required");
for (const tenant of runtime.tenants) {
  requireConfiguration(namePattern.test(tenant.id), "invalid tenant id");
  requireConfiguration(/^#[a-f0-9]{6}$/i.test(tenant.brandColor), "invalid tenant brand color");
  requireConfiguration(tenant.locales.length > 0 && tenant.locales.every((locale) => ["en", "zh-CN", "ja"].includes(locale)), "unsupported tenant locale");
  requireConfiguration(new Set(tenant.locales).size === tenant.locales.length, "duplicate tenant locale");
}
requireConfiguration(runtime.renderers.length > 0 && runtime.renderers.every((renderer) => ["astro", "nunjucks"].includes(renderer)), "unavailable renderer");
requireConfiguration(new Set(runtime.renderers).size === runtime.renderers.length, "duplicate renderer");
requireConfiguration(runtime.renderers.includes(runtime.defaultRenderer), "default renderer must be enabled");
requireConfiguration(runtime.identity.mode === "invite-only", "registration must require an invitation");
requireConfiguration(runtime.identity.invitationTtlSeconds >= 3600 && runtime.identity.invitationTtlSeconds <= 604800, "invitation lifetime must be between one hour and seven days");
requireConfiguration(runtime.identity.challengeTtlSeconds >= 60 && runtime.identity.challengeTtlSeconds <= 600, "passkey challenge lifetime must be between one and ten minutes");
requireConfiguration(runtime.identity.origins.length > 0 && runtime.identity.origins.every(origin => { const url = new URL(origin); return url.origin === origin && (url.protocol === "https:" || (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname))); }), "identity origins must be exact HTTPS origins or local development origins");
requireConfiguration(runtime.mounts.length > 0 && runtime.mounts.every(mount => runtime.identity.origins.includes(mount.origin) && (mount.basePath === "" || /^(\/[a-z0-9-]+)+$/.test(mount.basePath))), "application mounts must use approved origins and segment-safe base paths");
requireConfiguration(new Set(runtime.mounts.map(mount => `${mount.origin}${mount.basePath}`)).size === runtime.mounts.length, "duplicate application mount");
for (const route of infrastructure.routes) {
  requireConfiguration(runtime.mounts.some(mount => mount.origin === `https://${route.zoneName}` && (route.pattern === `${route.zoneName}${mount.basePath}` || route.pattern === `${route.zoneName}${mount.basePath}/*`)), "Worker routes must match an application mount");
}
requireConfiguration(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(runtime.identity.sender), "invalid invitation sender");
requireConfiguration(runtime.ai.provider === "workers-ai" && runtime.ai.allowedModels.includes(runtime.ai.model), "AI model must be allowed");
requireConfiguration(/^\d{4}-\d{2}-\d{2}$/.test(infrastructure.compatibilityDate), "invalid compatibility date");
requireConfiguration(infrastructure.artifactRetentionDays >= 1, "artifact retention must be positive");
for (const [binding, secret] of Object.entries(configuration.spec.secrets)) {
  requireConfiguration(secret.source === "environment" && secret.key === binding, "secrets must use named environment references");
}

export const deployment = configuration;
export const distribution = runtime as EnterpriseDistribution;
export const composition = resolveDistribution(configuration.spec.composition, componentCatalog);
const binding = (id: string, version = 1) => composition.bindings[`${id}@${version}`];
for (const [protocol, expected] of Object.entries({ store: "store.d1", artifacts: "artifacts.r2", "identity.policy": "security.rbac", "identity.access": "access.local", mail: "mail.cloudflare", compiler: "compiler.frontend", "rendered-pages": "rendering.snapshot", management: "management.default", "browser.cells": "browser.cells", studio: "studio.default", "rpc.client": "rpc.http" })) requireConfiguration(binding(protocol) === expected, `this distribution has no installed binding factory for ${protocol}`);
for (const renderer of distribution.renderers) requireConfiguration(binding(`renderer.${renderer}`) === `renderer.${renderer}`, `renderer ${renderer} is not selected`);
requireConfiguration(distribution.features.agents === (binding("agents") === "agents.default"), "agent feature and selected implementation disagree");
if (distribution.features.agents) requireConfiguration(binding("model") === "model.workers-ai", "agents need the configured model provider");
requireConfiguration(distribution.features.audit && distribution.features.approvals, "the enterprise distribution requires audit and independent approval");
