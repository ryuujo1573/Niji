/// <reference path="../../deploy/local/.local/worker-bindings.d.ts" />
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ExecutionContext } from "@cloudflare/workers-types";
import { Artifacts, Management, Store, RenderedPages } from "@zako.tv/control-protocol";
import { Agents, type AgentRun } from "@zako.tv/agent-protocol";
import type { CompositionSnapshot, Locale, Publication } from "@zako.tv/frontend-protocol";
import { DomainError, domainError, type Membership, type Action } from "@zako.tv/identity-protocol";
import { createD1Store, createR2Artifacts } from "@zako.tv/persistence";
import { createAccess, createEnrollment, createPasskeys, traceContext, type BootstrapUser } from "@zako.tv/access";
import { cellInput, compositionInput } from "@zako.tv/inputs";
import { allowed, createAudit, object, text } from "@zako.tv/security";
import { CompilerLive, canonicalJson, sha256, snapshotDigest } from "@zako.tv/composition";
import { ManagementLive } from "@zako.tv/management";
import { AgentsLive } from "@zako.tv/agents";
import { WorkersModelLive } from "@zako.tv/inference";
import { createRendering } from "@zako.tv/rendering";
import * as astro from "@zako.tv/astro";
import * as nunjucks from "@zako.tv/nunjucks";
import { createCloudflareMailer } from "@zako.tv/mail";
import { renderStudio } from "@zako.tv/studio";
import { distribution, composition } from "../../deploy/enterprise/config.ts";
import { buildInfo } from "./build-info.generated.ts";
import { publicAssets } from "./assets.generated.ts";
import { resolveMount, mountedPageUrl, type RequestMount } from "./mount.ts";

const renderers = { astro, nunjucks };
type RequestTrace = ReturnType<typeof traceContext> & { actorId?: string };
const actions: Action[] = ["cell.read", "cell.write", "release.create", "composition.write", "publication.approve", "publication.publish", "publication.rollback", "audit.read", "agent.run"];
async function run<A>(effect: Effect.Effect<A, DomainError>): Promise<A> {
  const result = await Effect.runPromise(effect.pipe(Effect.match({ onFailure: error => ({ ok: false as const, error }), onSuccess: value => ({ ok: true as const, value }) })));
  if (!result.ok) throw result.error;
  return result.value;
}
const json = (data: unknown, traceId: string, status = 200, headers: HeadersInit = {}) => Response.json({ data, traceId }, { status, headers: { "cache-control": "no-store", ...headers } });
async function readJson(request: Request): Promise<unknown> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new DomainError("CONTENT_TYPE", "Use application/json", 415);
  if (Number(request.headers.get("content-length") ?? 0) > 65536) throw new DomainError("BODY_TOO_LARGE", "The request exceeds the size limit", 413);
  const reader = request.body?.getReader();
  if (!reader) return {};
  let length = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 65536) { await reader.cancel(); throw new DomainError("BODY_TOO_LARGE", "The request exceeds the size limit", 413); }
    chunks.push(value);
  }
  const content = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { content.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder().decode(content)); } catch { throw new DomainError("INVALID_JSON", "The request is not valid JSON"); }
}
function integer(value: unknown, nullable = false): number | null {
  if (value === null && nullable) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new DomainError("INVALID_REVISION", "Provide the current positive revision");
  return value;
}
function cookie(token: string, secure: boolean, basePath: string, clear = false) {
  return `pub_session=${token}; Path=${basePath}/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : 28800}${secure ? "; Secure" : ""}`;
}
function bootstrapUsers(value: unknown): BootstrapUser[] {
  object(value, ["users"], "Bootstrap");
  if (!Array.isArray(value.users)) throw new DomainError("INVALID_INPUT", "Initial users are required");
  return value.users.map(user => {
    object(user, ["id", "email", "password", "displayName", "memberships"], "User");
    const { id, email, password, displayName, memberships } = user;
    text(id, "User ID", 64); text(email, "Email", 200); text(password, "Password", 256); text(displayName, "Display name", 120);
    if (!Array.isArray(memberships)) throw new DomainError("INVALID_INPUT", "Memberships are required");
    const parsed = memberships.map(membership => {
      object(membership, ["tenantId", "roles"], "Membership");
      const { tenantId, roles } = membership;
      if (typeof tenantId !== "string" || !distribution.tenants.some(tenant => tenant.id === tenantId)) throw new DomainError("INVALID_TENANT", "Unknown tenant");
      if (!Array.isArray(roles) || roles.some(role => role !== "author" && role !== "reviewer" && role !== "viewer" && role !== "admin")) throw new DomainError("INVALID_ROLE", "Unknown role");
      return { tenantId, roles: roles as Membership["roles"] };
    });
    return { id, email, password, displayName, memberships: parsed };
  });
}
async function handle(request: Request, env: EnterpriseBindings, trace: RequestTrace, mount: RequestMount | null): Promise<Response> {
  const url = new URL(request.url);
  if (env.DISTRIBUTION !== JSON.stringify(distribution)) throw new DomainError("CONFIGURATION_MISMATCH", "The deployed configuration does not match this runtime", 503);
  if (!mount) throw new DomainError("NOT_FOUND", "The requested application does not exist", 404);
  if (mount.redirect) return new Response(null, { status: 308, headers: { location: mount.redirect } });
  const { path, basePath } = mount;
  if (path.startsWith("/assets/")) {
    const assetUrl = new URL(url); assetUrl.pathname = path;
    return env.ASSETS.fetch(new Request(assetUrl, request));
  }
  const theme = /^\/themes\/([a-z][a-z0-9-]*)\.css$/.exec(path);
  if (theme && request.method === "GET") {
    const tenant = distribution.tenants.find(tenant => tenant.id === theme[1]);
    if (!tenant) throw new DomainError("NOT_FOUND", "Unknown theme", 404);
    return new Response(`:root{--brand-color:${tenant.brandColor}}`, { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate" } });
  }
  if (path === "/api/health") {
    await env.DB.prepare("SELECT 1 AS healthy").first();
    return json({ status: "ready", distribution: distribution.name, version: distribution.version, renderers: distribution.renderers, features: distribution.features, composition, build: buildInfo }, trace.traceId);
  }
  if ((path === "/" || path === "/register") && request.method === "GET") return new Response(renderStudio(basePath), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
  if (request.method !== "GET" && request.method !== "HEAD") {
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) throw new DomainError("ORIGIN_MISMATCH", "Cross-origin mutations are not allowed", 403);
    if (request.headers.has("cookie") && !origin) throw new DomainError("ORIGIN_REQUIRED", "Browser mutations require the current origin", 403);
  }
  const store = createD1Store(env.DB);
  const artifacts = createR2Artifacts(env.ARTIFACTS);
  const rendering = createRendering({ artifacts, runtimeDigest: buildInfo.sourceDigest, assets: publicAssets });
  const publicAsset = /^\/published\/([a-z][a-z0-9-]*)\/assets\/([a-f0-9]{64})\/(composer\.js|style\.css|theme\.css|favicon\.svg)$/.exec(path);
  if (publicAsset && (request.method === "GET" || request.method === "HEAD")) {
    const [_, tenantId, digest, filename] = publicAsset;
    if (!distribution.tenants.some(tenant => tenant.id === tenantId)) throw new DomainError("NOT_FOUND", "Unknown site", 404);
    const content = await artifacts.get(tenantId, digest);
    if (!content) throw new DomainError("NOT_FOUND", "The published asset is unavailable", 404);
    if (await sha256(content) !== digest) throw new DomainError("INTEGRITY_ERROR", "The published asset failed verification", 503);
    const asset: unknown = JSON.parse(content);
    object(asset, ["schemaVersion", "kind", "filename", "contentType", "content"], "Published asset");
    const types: Record<string, string> = { "composer.js": "text/javascript; charset=utf-8", "style.css": "text/css; charset=utf-8", "theme.css": "text/css; charset=utf-8", "favicon.svg": "image/svg+xml" };
    if (asset.schemaVersion !== 1 || asset.kind !== "asset" || asset.filename !== filename || asset.contentType !== types[filename] || typeof asset.content !== "string") throw new DomainError("INTEGRITY_ERROR", "The published asset manifest is invalid", 503);
    return new Response(request.method === "HEAD" ? null : asset.content, { headers: { "content-type": types[filename], "cache-control": "public, max-age=31536000, immutable", etag: `"${digest}"` } });
  }
  const access = createAccess(env.DB, store, env.SESSION_SECRET);
  const user = await access.user(request);
  trace.actorId = user?.id;
  const enrollment = createEnrollment({ db: env.DB, store, secret: env.SESSION_SECRET, operatorSecret: env.BOOTSTRAP_SECRET, policy: distribution.identity, tenantIds: distribution.tenants.map(tenant => tenant.id), mailer: createCloudflareMailer(env.EMAIL, distribution.identity.sender), basePath });
  const passkeys = createPasskeys(env.DB, env.SESSION_SECRET, distribution.identity);
  if (path === "/api/invitations" && request.method === "POST") return json(await enrollment.invite(request, user, await readJson(request), trace), trace.traceId, 201);
  if (path === "/api/invitations" && request.method === "GET") return json(await enrollment.list(request, user, trace), trace.traceId);
  const invitationRevoke = /^\/api\/invitations\/([a-f0-9-]{36})\/revoke$/.exec(path);
  if (invitationRevoke && request.method === "POST") return json(await enrollment.revoke(request, user, invitationRevoke[1], trace), trace.traceId);
  if (path === "/api/registration/inspect" && request.method === "POST") {
    const input = await readJson(request); object(input, ["token"], "Invitation");
    return json(await enrollment.inspect(input.token), trace.traceId);
  }
  if (path === "/api/registration/resume" && request.method === "POST") {
    const session = await enrollment.resume(await readJson(request), trace);
    trace.actorId = session.user.id;
    return json({ user: session.user, enrollmentPending: true }, trace.traceId, 200, { "set-cookie": cookie(session.token, url.protocol === "https:", basePath) });
  }
  if (path === "/api/registration/verify" && request.method === "POST") {
    const session = await enrollment.verify(await readJson(request), trace);
    trace.actorId = session.user.id;
    return json({ user: session.user, emailVerified: true }, trace.traceId, 201, { "set-cookie": cookie(session.token, url.protocol === "https:", basePath) });
  }
  if (path === "/api/passkeys" && request.method === "GET") return json(await passkeys.list(user), trace.traceId);
  if (path === "/api/passkeys/registration/options" && request.method === "POST") return json(await passkeys.registrationOptions(request, user, await readJson(request)), trace.traceId);
  if (path === "/api/passkeys/registration/verify" && request.method === "POST") return json(await passkeys.register(request, user, await readJson(request), trace), trace.traceId, 201);
  if (path === "/api/passkeys/authentication/options" && request.method === "POST") {
    const result = await passkeys.authenticationOptions(request);
    return json({ requestId: result.requestId, optionsJSON: result.optionsJSON }, trace.traceId, 200, { "set-cookie": `pub_webauthn=${result.binding}; Path=${basePath}/api/passkeys; HttpOnly; SameSite=Strict; Max-Age=${distribution.identity.challengeTtlSeconds}${url.protocol === "https:" ? "; Secure" : ""}` });
  }
  if (path === "/api/passkeys/authentication/verify" && request.method === "POST") {
    const session = await passkeys.authenticate(request, await readJson(request), trace);
    trace.actorId = session.user.id;
    const headers = new Headers();
    headers.append("set-cookie", cookie(session.token, url.protocol === "https:", basePath));
    headers.append("set-cookie", `pub_webauthn=; Path=${basePath}/api/passkeys; HttpOnly; SameSite=Strict; Max-Age=0${url.protocol === "https:" ? "; Secure" : ""}`);
    headers.set("content-type", "application/json");
    headers.set("cache-control", "no-store");
    return new Response(JSON.stringify({ data: { user: session.user }, traceId: trace.traceId }), { headers });
  }
  const passkeyRevoke = /^\/api\/passkeys\/([a-zA-Z0-9_-]+)\/revoke$/.exec(path);
  if (passkeyRevoke && request.method === "POST") return json(await passkeys.revoke(request, user, passkeyRevoke[1], trace), trace.traceId);
  if (path === "/api/bootstrap" && request.method === "POST") return json(await access.bootstrap(request.headers.get("x-bootstrap-token") ?? "", env.BOOTSTRAP_SECRET, bootstrapUsers(await readJson(request)), trace), trace.traceId, 201);
  if (path === "/api/login" && request.method === "POST") {
    const input = await readJson(request); object(input, ["email", "password"], "Credentials");
    text(input.email, "Email", 200); text(input.password, "Password", 256);
    const session = await access.login(input.email, input.password, { networkId: request.headers.get("cf-connecting-ip") ?? undefined, trace });
    trace.actorId = session.user.id;
    return json({ user: session.user }, trace.traceId, 200, { "set-cookie": cookie(session.token, url.protocol === "https:", basePath) });
  }
  if (path === "/api/logout" && request.method === "POST") { await access.logout(request); return json({ signedOut: true }, trace.traceId, 200, { "set-cookie": cookie("", url.protocol === "https:", basePath, true) }); }
  if (path === "/api/session" && request.method === "GET") {
    const tenants = [];
    if (user) for (const tenant of distribution.tenants) {
      const membership = await store.get<Membership>(tenant.id, "membership", user.id);
      if (membership?.value.active) {
        const context = await access.context(request, user, tenant.id, trace);
        tenants.push({ ...tenant, roles: membership.value.roles, allowedActions: actions.filter(action => allowed(context, action)) });
      }
    }
    return json({ user, tenants }, trace.traceId);
  }
  const infrastructure = Layer.mergeAll(Layer.succeed(Store, store), Layer.succeed(Artifacts, artifacts), Layer.succeed(RenderedPages, rendering), CompilerLive(distribution));
  const management = ManagementLive(distribution).pipe(Layer.provide(infrastructure));
  const execute = <A>(effect: Effect.Effect<A, DomainError, Management>) => run(effect.pipe(Effect.provide(management)));
  const api = /^\/api\/t\/([a-z][a-z0-9-]*)\/(.+)$/.exec(path);
  if (api) {
    const context = await access.context(request, user, api[1], trace);
    if (!distribution.tenants.some(tenant => tenant.id === context.tenantId)) throw new DomainError("NOT_FOUND", "Unknown workspace", 404);
    const route = api[2], method = request.method;
    const input = method === "GET" ? {} : await readJson(request);
    context.requestDigest = await sha256(canonicalJson({ method, path, input }));
    let output: unknown;
    if (route === "cells" && method === "GET") output = await execute(Effect.flatMap(Management, service => service.cells(context)));
    else if (route === "cells" && method === "POST") output = await execute(Effect.flatMap(Management, service => service.createCell(context, cellInput(input))));
    else if (/^cells\/[^/]+$/.test(route) && method === "PATCH") {
      object(input, ["revision", "definition"], "Cell update");
      const revision = integer(input.revision)!;
      output = await execute(Effect.flatMap(Management, service => service.updateCell(context, decodeURIComponent(route.split("/")[1]), revision, cellInput(input.definition))));
    } else if (/^cells\/[^/]+\/releases$/.test(route) && method === "POST") output = await execute(Effect.flatMap(Management, service => service.release(context, decodeURIComponent(route.split("/")[1]))));
    else if (route === "releases" && method === "GET") output = await execute(Effect.flatMap(Management, service => service.releases(context)));
    else if (route === "compositions" && method === "GET") output = await execute(Effect.flatMap(Management, service => service.compositions(context)));
    else if (route === "compositions" && method === "POST") output = await execute(Effect.flatMap(Management, service => service.compose(context, compositionInput(input))));
    else if (/^compositions\/[^/]+\/compile$/.test(route) && method === "POST") output = await execute(Effect.flatMap(Management, service => service.compile(context, decodeURIComponent(route.split("/")[1]))));
    else if (route === "snapshots" && method === "GET") output = await execute(Effect.flatMap(Management, service => service.snapshots(context)));
    else if (/^snapshots\/[^/]+\/approve$/.test(route) && method === "POST") output = await execute(Effect.flatMap(Management, service => service.approve(context, decodeURIComponent(route.split("/")[1]))));
    else if (/^snapshots\/[^/]+\/publish$/.test(route) && method === "POST") {
      object(input, ["expectedRevision"], "Publication"); const revision = integer(input.expectedRevision, true);
      output = await execute(Effect.flatMap(Management, service => service.publish(context, decodeURIComponent(route.split("/")[1]), revision)));
    } else if (route === "publication" && method === "GET") output = await execute(Effect.flatMap(Management, service => service.publication(context)));
    else if (route === "rollback" && method === "POST") {
      object(input, ["expectedRevision"], "Rollback"); const revision = integer(input.expectedRevision)!;
      output = await execute(Effect.flatMap(Management, service => service.rollback(context, revision)));
    } else if (route === "audit" && method === "GET") output = await execute(Effect.flatMap(Management, service => service.audits(context)));
    else if (route === "traces" && method === "GET") {
      if (!allowed(context, "audit.read")) throw new DomainError("FORBIDDEN", "Your role cannot inspect traces", 403);
      output = (await env.DB.prepare("SELECT trace_id,span_id,parent_span_id,actor_id,method,path,status,duration_ms,release_digest,created_at FROM request_spans WHERE tenant_id=? ORDER BY created_at DESC LIMIT 100").bind(context.tenantId).all()).results;
    } else if (route === "agents" && method === "GET") {
      if (!allowed(context, "agent.run")) throw new DomainError("FORBIDDEN", "Your role cannot inspect agent runs", 403);
      output = (await store.list<AgentRun>(context.tenantId, "agent-run")).filter(record => context.roles.includes("admin") || record.value.initiatedBy === context.initiatorId).map(record => ({ ...record, value: { prompt: record.value.prompt, status: record.value.status, model: record.value.model, initiatedBy: record.value.initiatedBy, steps: record.value.steps, output: record.value.output, createdAt: record.value.createdAt } }));
    } else if (route === "agents" && method === "POST") {
      if (!distribution.features.agents) throw new DomainError("FEATURE_DISABLED", "Agents are disabled", 409);
      object(input, ["prompt"], "Agent instruction"); text(input.prompt, "Instruction", 2000);
      const prompt = input.prompt;
      const model = WorkersModelLive(env.AI, { model: distribution.ai.model, traceId: trace.traceId });
      const agents = AgentsLive.pipe(Layer.provide(Layer.mergeAll(infrastructure, management, model)));
      output = await run(Effect.flatMap(Agents, service => service.run(context, prompt)).pipe(Effect.provide(agents)));
    } else throw new DomainError("NOT_FOUND", "This operation is not available", 404);
    return json(output, trace.traceId, method === "POST" ? 201 : 200);
  }
  const page = /^\/(sites|preview)\/([a-z][a-z0-9-]*)\/(.+)$/.exec(path);
  if (page && (request.method === "GET" || request.method === "HEAD")) {
    const tenantId = page[2];
    if (!distribution.tenants.some(tenant => tenant.id === tenantId)) throw new DomainError("NOT_FOUND", "Unknown site", 404);
    let snapshotId: string;
    let localeValue: string;
    if (page[1] === "preview") {
      const context = await access.context(request, user, tenantId, trace);
      if (!allowed(context, "cell.read")) throw new DomainError("FORBIDDEN", "Preview is not permitted", 403);
      const segments = page[3].split("/"); snapshotId = decodeURIComponent(segments[0]); localeValue = segments[1];
    } else {
      const publication = await store.get<Publication>(tenantId, "publication", "active");
      if (!publication) throw new DomainError("NOT_PUBLISHED", "This site has not been published", 404);
      snapshotId = publication.value.snapshotId; localeValue = page[3];
    }
    if (localeValue !== "en" && localeValue !== "zh-CN" && localeValue !== "ja") throw new DomainError("NOT_FOUND", "This locale is not available", 404);
    const snapshot = await store.get<CompositionSnapshot>(tenantId, "snapshot", snapshotId);
    const locale: Locale = localeValue;
    if (!snapshot || snapshot.value.tenantId !== tenantId || !snapshot.value.pages[locale]) throw new DomainError("NOT_FOUND", "This page is unavailable", 404);
    if (snapshot.value.digest !== await snapshotDigest(snapshot.value) || await artifacts.get(tenantId, snapshot.value.digest) !== canonicalJson(snapshot.value)) throw new DomainError("INTEGRITY_ERROR", "The published snapshot could not be verified", 503);
    const model = snapshot.value.pages[locale]!;
    let html: string;
    const runtimeDigest = snapshot.value.rendering?.runtimeDigest ?? buildInfo.sourceDigest;
    if (snapshot.value.rendering) html = (await rendering.read(snapshot.value)).pages[locale]!;
    else {
      const documentRenderer = renderers[snapshot.value.renderer];
      const fragments = await Promise.all(model.cells.map(cell => renderers[cell.renderer ?? snapshot.value.renderer].renderCell(cell, locale)));
      html = await documentRenderer.renderPage(model, fragments);
    }
    const etag = `W/"${tenantId}:${locale}:${model.releaseDigest}:${runtimeDigest}${basePath ? `:${basePath}` : ""}"`;
    const headers = { "content-type": "text/html; charset=utf-8", "content-language": locale, "cache-control": page[1] === "preview" ? "private, no-store" : "public, max-age=0, must-revalidate", "etag": etag, "x-release-digest": model.releaseDigest, "x-document-renderer": snapshot.value.renderer, "x-runtime-digest": runtimeDigest, "x-render-mode": snapshot.value.rendering ? "ssg" : "ssr", "vary": "Accept-Encoding" };
    const previousTags = (request.headers.get("if-none-match") ?? "").split(",").map(value => value.trim().replace(/^W\//, ""));
    if (page[1] !== "preview" && (previousTags.includes("*") || previousTags.includes(etag.replace(/^W\//, "")))) return new Response(null, { status: 304, headers });
    const response = new Response(request.method === "HEAD" ? null : html, { headers });
    if (!basePath || request.method === "HEAD") return response;
    return new HTMLRewriter().on("a[href],link[href],script[src],form[action]", {
      element(element) {
        for (const attribute of ["href", "src", "action"]) {
          const value = element.getAttribute(attribute);
          if (value !== null) element.setAttribute(attribute, mountedPageUrl(value, basePath));
        }
      },
    }).transform(response);
  }
  throw new DomainError("NOT_FOUND", "The requested page does not exist", 404);
}

export default {
  async fetch(request: Request, env: EnterpriseBindings, execution: ExecutionContext): Promise<Response> {
    const start = performance.now();
    const trace: RequestTrace = traceContext(request);
    const url = new URL(request.url);
    const mount = resolveMount(url, distribution.mounts);
    let response: Response;
    try { response = await handle(request, env, trace, mount); }
    catch (error) {
      let failure = domainError(error);
      const deniedTenant = /^\/api\/t\/([a-z][a-z0-9-]*)\//.exec(mount?.path ?? "")?.[1];
      if ((failure.status === 401 || failure.status === 403) && trace.actorId && distribution.tenants.some(tenant => tenant.id === deniedTenant)) {
        try {
          await createD1Store(env.DB).audit({ id: crypto.randomUUID(), tenantId: deniedTenant!, actorId: trace.actorId, actorKind: "human", initiatorId: trace.actorId, action: "request.denied", resourceId: new URL(request.url).pathname, outcome: "denied", traceId: trace.traceId, operationId: trace.traceId, details: { code: failure.code, method: request.method }, createdAt: new Date().toISOString() });
        } catch {
          console.error(JSON.stringify({ event: "audit.persistence.failed", traceId: trace.traceId }));
          failure = new DomainError("AUDIT_UNAVAILABLE", "Audit evidence could not be persisted", 503);
        }
      }
      if (failure.status >= 500) console.error(JSON.stringify({ event: "request.failed", traceId: trace.traceId, code: failure.code, error: error instanceof Error ? error.message : "unknown" }));
      response = Response.json({ error: { code: failure.code, message: failure.message }, traceId: trace.traceId }, { status: failure.status, headers: { "cache-control": "no-store" } });
    }
    const duration = performance.now() - start;
    const headers = new Headers(response.headers);
    if (headers.get("content-type")?.startsWith("text/html")) headers.append("cache-control", "no-transform");
    headers.set("x-trace-id", trace.traceId);
    headers.set("traceparent", `00-${trace.traceId}-${trace.spanId}-01`);
    headers.set("server-timing", `request;dur=${duration.toFixed(2)}`);
    headers.set("x-content-type-options", "nosniff");
    headers.set("referrer-policy", mount?.path === "/register" ? "no-referrer" : "same-origin");
    headers.set("content-security-policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    const path = url.pathname;
    const tenantId = /^\/(?:api\/t|sites|preview)\/([a-z][a-z0-9-]*)/.exec(mount?.path ?? "")?.[1] ?? "_system";
    console.log(JSON.stringify({ event: "request.completed", traceId: trace.traceId, spanId: trace.spanId, tenantId, method: request.method, path, status: response.status, durationMs: Number(duration.toFixed(2)), releaseDigest: response.headers.get("x-release-digest") }));
    if (!mount?.path.startsWith("/assets/")) execution.waitUntil(env.DB.prepare("INSERT INTO request_spans(id,tenant_id,trace_id,span_id,parent_span_id,actor_id,method,path,status,duration_ms,release_digest,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(), tenantId, trace.traceId, trace.spanId, trace.parentSpanId ?? null, trace.actorId ?? null, request.method, path, response.status, duration, response.headers.get("x-release-digest"), new Date().toISOString()).run().catch(() => console.error(JSON.stringify({ event: "trace.persistence.failed", traceId: trace.traceId }))));
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
};
