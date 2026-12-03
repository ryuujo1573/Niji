import { startRegistration, startAuthentication, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import type { CellDefinition, CellRelease, Composition, CompositionSnapshot, Locale, Publication, RecordEnvelope } from "@zako.tv/frontend-protocol";
import { createHttpClient, RpcError as ApiError } from "@zako.tv/http";
import { messages } from "./messages";

type Session = { user: { id: string; email: string; name?: string; displayName?: string }; tenants: { id: string; name: string; brandColor: string; locales: Locale[]; roles: string[]; allowedActions?: string[] }[] };
type View = "cells" | "compositions" | "releases" | "activity" | "account";
type Invitation = { enrollmentPending?: boolean; id: string; email: string; memberships: { tenantId: string; roles: string[] }[]; expiresAt: string; acceptedAt: string | null; revokedAt: string | null; deliveryStatus: string };
type PasskeyState = { passkeys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[]; hasPassword: boolean; emailVerifiedAt: string | null };
const basePath = document.querySelector<HTMLMetaElement>('meta[name="application-base"]')?.content ?? "";
const appPath = (path: string) => basePath + path;
let invitationToken = window.location.pathname === appPath("/register") ? new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "" : "";
if (window.location.pathname === appPath("/register")) history.replaceState(null, "", appPath("/register"));
type Activity = Record<string, unknown>;
const locales: Locale[] = ["en", "zh-CN", "ja"];
const localeNames: Record<Locale, string> = { en: "English", "zh-CN": "简体中文", ja: "日本語" };
const state = {
  locale: (localStorage.getItem("fcms.locale") || "en") as Locale,
  session: null as Session | null,
  tenantId: "",
  view: "cells" as View,
  cells: [] as RecordEnvelope<CellDefinition>[],
  releases: [] as RecordEnvelope<CellRelease>[],
  compositions: [] as RecordEnvelope<Composition>[],
  snapshots: [] as RecordEnvelope<CompositionSnapshot>[],
  publication: null as RecordEnvelope<Publication> | null,
  audit: [] as Activity[], traces: [] as Activity[], agents: [] as Activity[],
  invitation: null as Invitation | null,
  passkeys: { passkeys: [], hasPassword: false, emailVerifiedAt: null } as PasskeyState,
  invitations: [] as Invitation[],
  editingId: "",
  message: "",
  isError: false,
  traceId: "",
};
if (!locales.includes(state.locale)) state.locale = "en";
const root = document.querySelector<HTMLElement>("#studio")!;
const text = () => messages[state.locale];
const escape = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
const tenantPath = () => `/api/t/${encodeURIComponent(state.tenantId)}`;
const can = (action: string) => state.session?.tenants.find((tenant) => tenant.id === state.tenantId)?.allowedActions?.includes(action) ?? true;
const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const time = (input: unknown) => {
  const date = new Date(String(input ?? ""));
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(state.locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
};

const http = createHttpClient({ baseURL: window.location.origin, basePath });

async function api<T>(path: string, method: "GET" | "POST" | "PATCH" = "GET", body?: unknown): Promise<T> {
  return (await http.request<T>({ path, method, body })).data;
}

async function session(): Promise<Session | null> {
  const result = await api<Session | { user: null; tenants: [] }>("/api/session");
  return result.user ? result as Session : null;
}

async function optionalActivity(path: string, permitted: boolean): Promise<Activity[]> {
  if (!permitted) return [];
  try { return await api<Activity[]>(path); }
  catch (error) { if (error instanceof ApiError && error.status === 403) return []; throw error; }
}

function localeSelect() {
  return `<label class="compact-field">${text().language}<select data-setting="locale">${locales.map((locale) => `<option value="${locale}" ${state.locale === locale ? "selected" : ""}>${localeNames[locale]}</option>`).join("")}</select></label>`;
}

function field(label: string, name: string, current: unknown = "", options: { required?: boolean; type?: string; multiline?: boolean; min?: string } = {}) {
  const attrs = `name="${escape(name)}" ${options.required === false ? "" : "required"}`;
  return `<label class="field"><span>${escape(label)}</span>${options.multiline
    ? `<textarea ${attrs} rows="3">${escape(current)}</textarea>`
    : `<input ${attrs} type="${options.type ?? "text"}" value="${escape(current)}" ${options.min !== undefined ? `min="${options.min}"` : ""}>`}</label>`;
}

function button(label: string, action: string, id = "", secondary = false) {
  return `<button type="button" class="button ${secondary ? "secondary" : ""}" data-action="${action}" data-id="${escape(id)}">${escape(label)}</button>`;
}

function messageHtml() {
  return `<div id="message" class="feedback ${state.isError ? "error" : ""} ${state.message ? "visible" : ""}" role="${state.isError ? "alert" : "status"}" tabindex="-1">${escape(state.message)}${state.traceId ? `<small>${text().traceId}: ${escape(state.traceId)}</small>` : ""}</div>`;
}

function renderLogin() {
  const t = text();
  root.innerHTML = `<div class="login-language">${localeSelect()}</div><main id="studio-main" class="login-layout" tabindex="-1"><div class="login-story"><div class="wordmark">FCMS<span>STUDIO</span></div><p class="eyebrow">${t.studio}</p><h1>${t.welcome}</h1><p class="lede">${t.subtitle}</p><p class="lifecycle">${t.lifecycle}</p></div><section class="login-card" aria-labelledby="sign-in-title"><h2 id="sign-in-title">${t.signIn}</h2><p>${t.secure}</p>${messageHtml()}<form data-form="login">${field(t.email, "email", "", { type: "email" })}${field(t.password, "password", "", { type: "password" })}<button class="button full" type="submit">${t.signIn}</button></form><div class="login-alternative">${button(t.passkeySignIn, "passkey-login", "", true)}<p>${t.inviteOnly}</p></div></section></main>`;
  root.querySelector<HTMLInputElement>('[name="email"]')?.setAttribute("autocomplete", "username");
  root.querySelector<HTMLInputElement>('[name="password"]')?.setAttribute("autocomplete", "current-password");
}

function renderRegistration() {
  const t = text(), invitation = state.invitation;
  root.innerHTML = `<div class="login-language">${localeSelect()}</div><main id="studio-main" class="login-layout" tabindex="-1"><div class="login-story"><div class="wordmark">FCMS<span>STUDIO</span></div><p class="eyebrow">${t.invitation}</p><h1>${t.welcome}</h1><p class="lede">${invitation?.enrollmentPending ? t.continueHelp : t.invitationHelp}</p></div><section class="login-card" aria-labelledby="registration-title"><h2 id="registration-title">${invitation?.enrollmentPending ? t.continueEnrollment : t.register}</h2>${messageHtml()}${invitation ? `<p class="invited-email">${escape(invitation.email)}</p><ul>${invitation.memberships.map(grant => `<li>${escape(grant.tenantId)} · ${escape(grant.roles.join(", "))}</li>`).join("")}</ul><p>${t.expires}: ${escape(time(invitation.expiresAt))}</p><form data-form="registration">${invitation.enrollmentPending ? "" : `${field(t.displayName, "displayName")}${field(t.recoveryPassword, "password", "", { type: "password", required: false })}<p class="field-help">${t.recoveryHelp}</p>`}<button class="button full" type="submit">${invitation.enrollmentPending ? t.continueEnrollment : t.register}</button></form>` : `<p>${invitationToken && !state.message ? t.loading : t.invitationMissing}</p>`}<p><a href="${appPath("/")}">${t.backToSignIn}</a></p></section></main>`;
  root.querySelector<HTMLInputElement>('[name="displayName"]')?.setAttribute("autocomplete", "name");
  const password = root.querySelector<HTMLInputElement>('[name="password"]');
  password?.setAttribute("autocomplete", "new-password"); password?.setAttribute("minlength", "16");
}
function accountView() {
  const t = text(), account = state.passkeys;
  const admins = state.session!.tenants.filter(tenant => tenant.roles.includes("admin"));
  return `<section class="panel"><div class="section-heading"><div><h2>${t.passkeys}</h2><p>${t.passkeyHelp}</p></div><span class="pill">${account.emailVerifiedAt ? t.emailVerified : t.legacyAccount}</span></div><p>${escape(state.session!.user.email)}</p><form data-form="passkey" class="passkey-form">${field(t.passkeyName, "passkeyName")}<div class="form-actions"><button class="button" type="submit">${t.addPasskey}</button></div></form>${account.passkeys.length ? `<div class="record-list">${account.passkeys.map(key => `<article class="record"><div><h3>${escape(key.name)}</h3><small>${t.created}: ${escape(time(key.createdAt))}</small>${account.passkeys.length === 1 && !account.hasPassword ? `<p>${t.lastPasskey}</p>` : ""}</div><div class="actions">${account.passkeys.length > 1 || account.hasPassword ? button(t.removePasskey, "passkey-revoke", key.id, true) : ""}</div></article>`).join("")}</div>` : `<p class="empty">${t.noPasskeys}</p>`}</section>${admins.length ? `<section class="panel"><div class="section-heading"><div><h2>${t.invitations}</h2><p>${t.invitationAdminHelp}</p></div></div><form data-form="invitation">${field(t.email, "email", "", { type: "email" })}<fieldset class="invitation-workspaces"><legend>${t.inviteWorkspaces}</legend>${admins.map(tenant => `<label><input type="checkbox" name="invitedTenant" value="${escape(tenant.id)}"> ${escape(tenant.name)}</label>`).join("")}</fieldset><label class="field"><span>${t.inviteRole}</span><select name="inviteRole">${["viewer", "author", "reviewer", "admin"].map(role => `<option value="${role}">${role}</option>`).join("")}</select></label><button class="button" type="submit">${t.inviteEmail}</button></form>${state.invitations.length ? `<div class="record-list">${state.invitations.map(invite => `<article class="record"><div><h3>${escape(invite.email)}</h3><p>${escape(invite.memberships.map(grant => `${grant.tenantId}: ${grant.roles.join(", ")}`).join(" · "))}</p><small>${escape(invite.deliveryStatus)} · ${t.expires}: ${escape(time(invite.expiresAt))}</small></div><div class="actions">${!invite.acceptedAt && !invite.revokedAt ? button(t.revokeInvitation, "invitation-revoke", invite.id, true) : ""}</div></article>`).join("")}</div>` : `<p class="empty">${t.noInvitations}</p>`}</section>` : ""}`;
}

function cellsView() {
  const t = text();
  const editing = state.cells.find((cell) => cell.id === state.editingId);
  const definition = editing?.value;
  return `<section class="panel"><div class="section-heading"><div><h2>${editing ? t.editCell : t.newCell}</h2><p>${t.cellHelp}</p></div>${editing ? button(t.cancel, "cancel", "", true) : ""}</div><form data-form="cell"><div class="form-row">${field(t.name, "name", definition?.name)}<label class="field"><span>${t.kind}</span><select name="kind">${["hero", "counter", "notice"].map((kind) => `<option value="${kind}" ${definition?.kind === kind ? "selected" : ""}>${t[kind as "hero"]}</option>`).join("")}</select></label><div data-counter-field ${definition?.kind === "counter" ? "" : "hidden"}>${field(t.initialValue, "initialValue", definition?.initialValue ?? 0, { type: "number", required: false })}</div></div><h3>${t.localized}</h3><div class="locale-grid">${locales.map((locale) => `<fieldset><legend>${localeNames[locale]}</legend>${field(t.title, `${locale}.title`, definition?.content[locale]?.title)}${field(t.body, `${locale}.body`, definition?.content[locale]?.body, { multiline: true })}${field(`${t.actionLabel} (${t.optional})`, `${locale}.actionLabel`, definition?.content[locale]?.actionLabel, { required: false })}</fieldset>`).join("")}</div><div class="form-actions"><button class="button" type="submit">${t.save}</button></div></form></section><section class="panel"><div class="section-heading"><h2>${t.cells}</h2><span class="count">${state.cells.length}</span></div>${state.cells.length ? `<div class="record-list">${state.cells.map((cell) => `<article class="record"><div><span class="pill">${t[cell.value.kind]}</span><h3>${escape(cell.value.name)}</h3><p>${escape(cell.value.content[state.locale]?.title ?? cell.value.content.en?.title)}</p><small>${t.revision} ${cell.revision} · ${escape(time(cell.updatedAt))}</small></div><div class="actions">${button(t.edit, "edit", cell.id, true)}${button(t.release, "release", cell.id)}</div></article>`).join("")}</div>` : `<p class="empty">${t.noCells}</p>`}</section>`;
}

function compositionsView() {
  const t = text();
  return `<section class="panel"><div class="section-heading"><div><h2>${t.newComposition}</h2><p>${t.compositionHelp}</p></div></div><form data-form="composition"><div class="form-row">${field(t.name, "name")}<label class="field"><span>${t.documentRenderer}</span><select name="renderer"><option value="astro">Astro</option><option value="nunjucks">Nunjucks</option></select></label></div><div class="locale-grid">${locales.map((locale) => `<fieldset><legend>${localeNames[locale]}</legend>${field(t.title, `${locale}.title`)}${field(t.description, `${locale}.description`, "", { multiline: true })}</fieldset>`).join("")}</div><h3>${t.selectCells}</h3>${state.releases.length ? `<div class="release-picker">${state.releases.map((release, index) => `<div class="release-option"><label class="check-field"><input type="checkbox" name="releaseId" value="${escape(release.id)}"><span><strong>${escape(release.value.definition.name)}</strong><small>${t.revision} ${release.value.definitionRevision} · ${escape(release.value.digest.slice(0, 12))}</small></span></label>${field(t.instanceId, `instance-${release.id}`, `cell-${index + 1}`, { required: false })}<label class="field"><span>${t.renderer}</span><select name="renderer-${escape(release.id)}"><option value="">${t.inherit}</option><option value="astro">Astro</option><option value="nunjucks">Nunjucks</option></select></label><div class="instance-actions">${button(t.addInstance, "duplicate-instance", release.id, true)}</div></div>`).join("")}</div>` : `<p class="empty">${t.noReleases}</p>`}<div class="form-actions"><button class="button" type="submit" ${state.releases.length ? "" : "disabled"}>${t.createComposition}</button></div></form></section><section class="panel"><div class="section-heading"><h2>${t.compositions}</h2><span class="count">${state.compositions.length}</span></div>${state.compositions.length ? state.compositions.map((composition) => `<article class="record"><div><span class="pill">${escape(composition.value.renderer)}</span><h3>${escape(composition.value.name)}</h3><p>${escape(composition.value.title[state.locale] ?? composition.value.title.en)}</p><small>${composition.value.instances.length} ${t.cells} · ${t.revision} ${composition.revision}</small></div>${button(t.compile, "compile", composition.id)}</article>`).join("") : `<p class="empty">${t.noCompositions}</p>`}</section>`;
}

function releasesView() {
  const t = text();
  const publication = state.publication;
  return `<section class="panel publication-panel"><div><p class="eyebrow">${t.publication}</p><h2>${publication ? t.live : t.notPublished}</h2>${publication ? `<code>${escape(publication.value.digest.slice(0, 20))}</code><p>${t.publishedAt} ${escape(time(publication.value.publishedAt))}</p>` : ""}</div><div class="actions">${publication ? `<a class="button" href="${basePath}/sites/${encodeURIComponent(state.tenantId)}/${state.locale}" target="_blank" rel="noopener">${t.publicSite}</a>` : ""}${publication?.value.previousSnapshotId ? button(t.rollback, "rollback", "", true) : ""}</div></section><section class="panel"><div class="section-heading"><div><h2>${t.snapshots}</h2><p>${t.snapshotHelp}</p></div><span class="count">${state.snapshots.length}</span></div>${state.snapshots.length ? state.snapshots.map((snapshot) => `<article class="snapshot"><div class="snapshot-heading"><div><span class="pill">${escape(snapshot.value.renderer)}</span>${publication?.value.snapshotId === snapshot.id ? `<span class="pill live">${t.live}</span>` : ""}<h3>${escape(snapshot.value.pages[state.locale]?.title ?? snapshot.value.pages.en?.title ?? snapshot.value.compositionId)}</h3><small>${escape(time(snapshot.createdAt))}</small></div><code>${escape(snapshot.value.digest.slice(0, 16))}</code></div><div class="snapshot-actions"><div class="preview-links"><span>${t.preview}</span>${locales.filter((locale) => snapshot.value.pages[locale]).map((locale) => `<a href="${basePath}/preview/${encodeURIComponent(state.tenantId)}/${encodeURIComponent(snapshot.id)}/${locale}" target="_blank" rel="noopener">${localeNames[locale]}</a>`).join("")}</div><div class="actions">${button(t.approve, "approve", snapshot.id, true)}${button(t.publish, "publish", snapshot.id)}</div></div></article>`).join("") : `<p class="empty">${t.noSnapshots}</p>`}</section><section class="panel"><h2>${t.versions}</h2>${state.releases.length ? state.releases.map((release) => `<article class="record"><div><h3>${escape(release.value.definition.name)}</h3><small>${t.revision} ${release.value.definitionRevision} · ${escape(time(release.createdAt))}</small></div><code>${escape(release.value.digest.slice(0, 16))}</code></article>`).join("") : `<p class="empty">${t.noReleases}</p>`}</section>`;
}

function activityList(records: Activity[]) {
  if (!records.length) return `<p class="empty">${text().noActivity}</p>`;
  return `<div class="activity-list">${records.slice(0, 30).map((record) => {
    const entry = (record.value && typeof record.value === "object" ? record.value : record) as Activity;
    return `<details><summary><span><strong>${escape(entry.action ?? entry.operation ?? entry.name ?? entry.status ?? entry.prompt ?? record.id ?? "—")}</strong><small>${escape(entry.actorId ?? entry.actor ?? entry.userId ?? "")}</small></span><time>${escape(time(entry.createdAt ?? entry.timestamp ?? record.createdAt))}</time></summary><pre>${escape(JSON.stringify(record, null, 2))}</pre></details>`;
  }).join("")}</div>`;
}

function activityView() {
  const t = text();
  return `<section class="panel"><div class="section-heading"><div><h2>${t.agents}</h2><p>${t.agentHelp}</p></div></div><form data-form="agent">${field(t.prompt, "prompt", "", { multiline: true })}<div class="form-actions"><button class="button" type="submit">${t.runAgent}</button></div></form>${activityList(state.agents)}</section><section class="panel"><h2>${t.audit}</h2>${activityList(state.audit)}</section><section class="panel"><h2>${t.traces}</h2>${activityList(state.traces)}</section>`;
}

function render() {
  document.documentElement.lang = state.locale;
  const skip = document.querySelector<HTMLAnchorElement>(".skip-link");
  if (skip) skip.textContent = text().skip;
  if (window.location.pathname === appPath("/register")) return renderRegistration();
  if (!state.session) return renderLogin();
  const t = text();
  const tenant = state.session.tenants.find((item) => item.id === state.tenantId);
  root.innerHTML = `<div class="studio-shell"><aside class="sidebar"><a class="wordmark" href="${appPath("/")}">FCMS<span>STUDIO</span></a><p class="sidebar-caption">${t.studio}</p><nav aria-label="${t.studio}">${(["cells", "compositions", "releases", "activity", "account"] as View[]).map((view, index) => `<button type="button" data-view="${view}" ${view === state.view ? 'aria-current="page"' : ""}><span class="nav-number">0${index + 1}</span>${t[view]}</button>`).join("")}</nav><div class="sidebar-bottom"><p>${t.identity}</p><strong>${escape(state.session.user.name ?? state.session.user.email)}</strong><small>${escape(state.session.user.email)}</small>${button(t.signOut, "logout", "", true)}</div></aside><div class="studio-content"><header class="topbar"><label class="compact-field">${t.tenant}<select data-setting="tenant">${state.session.tenants.map((item) => `<option value="${escape(item.id)}" ${item.id === state.tenantId ? "selected" : ""}>${escape(item.name)}</option>`).join("")}</select></label><div class="topbar-right">${localeSelect()}${button(t.refresh, "refresh", "", true)}<button type="button" class="button secondary mobile-signout" data-action="logout">${t.signOut}</button></div></header><main id="studio-main" tabindex="-1"><div class="workspace-heading"><div><p class="eyebrow">${escape(tenant?.name ?? t.studio)}</p><h1>${t[state.view]}</h1>${state.view === "account" ? "" : `<p>${t.overview}</p>`}</div><span class="role-tag">${escape(tenant?.roles?.join(" · ") ?? "")}</span></div><div class="stats" ${state.view === "account" ? "hidden" : ""}><div><strong>${state.cells.length}</strong><span>${t.cellCount}</span></div><div><strong>${state.compositions.length}</strong><span>${t.compositionCount}</span></div><div><strong>${state.snapshots.length}</strong><span>${t.snapshotCount}</span></div><div><strong class="status-dot ${state.publication ? "is-live" : ""}">${state.publication ? t.live : "—"}</strong><span>${t.publication}</span></div></div>${messageHtml()}${state.view === "account" ? accountView() : tenant ? ({ cells: cellsView, compositions: compositionsView, releases: releasesView, activity: activityView })[state.view]() : `<section class="panel"><p>${t.emptyTenant}</p></section>`}</main><footer class="studio-footer">${t.lifecycle}</footer></div></div>`;
  const actions: Record<string, string> = { edit: "cell.write", release: "release.create", compile: "composition.write", approve: "publication.approve", publish: "publication.publish", rollback: "publication.rollback" };
  for (const button of root.querySelectorAll<HTMLButtonElement>("button[data-action]")) {
    const action = actions[button.dataset.action ?? ""];
    if (action && !can(action)) button.disabled = true;
  }
  for (const [form, permission] of [["cell", "cell.write"], ["composition", "composition.write"], ["agent", "agent.run"]]) {
    if (!can(permission!)) root.querySelectorAll<HTMLInputElement>(`form[data-form="${form}"] input, form[data-form="${form}"] select, form[data-form="${form}"] textarea, form[data-form="${form}"] button`).forEach((control) => { control.disabled = true; });
  }
}

async function loadData() {
  if (!state.session) return;
  if (state.view === "account") {
    const [keys, invitations] = await Promise.all([api<PasskeyState>("/api/passkeys"), state.session.tenants.some(tenant => tenant.roles.includes("admin")) ? api<Invitation[]>("/api/invitations") : []]);
    state.passkeys = keys; state.invitations = invitations;
    return;
  }
  if (!state.tenantId) return;
  const tenantId = state.tenantId;
  const path = tenantPath();
  const [cells, releases, compositions, snapshots, publication, audit, traces, agents] = await Promise.all([
    api<RecordEnvelope<CellDefinition>[]>(`${path}/cells`), api<RecordEnvelope<CellRelease>[]>(`${path}/releases`),
    api<RecordEnvelope<Composition>[]>(`${path}/compositions`), api<RecordEnvelope<CompositionSnapshot>[]>(`${path}/snapshots`),
    api<RecordEnvelope<Publication> | null>(`${path}/publication`), optionalActivity(`${path}/audit`, can("audit.read")), optionalActivity(`${path}/traces`, can("audit.read")), optionalActivity(`${path}/agents`, can("agent.run")),
  ]);
  if (tenantId === state.tenantId) Object.assign(state, { cells, releases, compositions, snapshots, publication, audit, traces, agents });

}

async function perform(task: () => Promise<unknown>, success?: string) {
  const sessionBefore = state.session;
  let failed = false;
  state.message = text().working; state.isError = false; state.traceId = "";
  const message = root.querySelector("#message");
  if (message) message.outerHTML = messageHtml();
  const controls = Array.from(root.querySelectorAll<HTMLButtonElement | HTMLSelectElement>('button[type="submit"], button[data-action], select[data-setting]'), (control) => ({ control, disabled: control.disabled }));
  controls.forEach(({ control }) => { control.disabled = true; });
  try {
    await task();
    if (state.session) await loadData();
    state.message = success ?? "";
  } catch (error) {
    failed = true;
    state.isError = true;
    state.message = error instanceof Error ? error.message : text().error;
    state.traceId = error instanceof ApiError ? error.traceId : "";
    if (error instanceof ApiError && error.status === 401) state.session = null;
  }
  if (failed && state.session === sessionBefore) {
    const message = root.querySelector("#message");
    if (message) message.outerHTML = messageHtml();
    controls.forEach(({ control, disabled }) => { control.disabled = disabled; });
  } else render();
  if (state.message) root.querySelector<HTMLElement>("#message")?.focus({ preventScroll: true });
}

root.addEventListener("submit", (event) => {
  const form = event.target as HTMLFormElement;
  if (!form.dataset.form) return;
  event.preventDefault();
  const fields = new FormData(form);
  const t = text();
  if (form.dataset.form === "login") {
    void perform(async () => {
      await api("/api/login", "POST", { email: value(fields, "email"), password: String(fields.get("password") ?? "") });
      state.session = await session();
      if (!state.session) throw new Error(t.loginFailed);
      state.tenantId = state.session.tenants[0]?.id ?? "";
    });
  } else if (form.dataset.form === "registration") {
    void perform(async () => {
      const password = String(fields.get("password") ?? "");
      if (state.invitation?.enrollmentPending) await api("/api/registration/resume", "POST", { token: invitationToken });
      else await api("/api/registration/verify", "POST", { token: invitationToken, displayName: value(fields, "displayName"), ...(password ? { password } : {}) });
      invitationToken = ""; state.invitation = null;
      history.replaceState(null, "", appPath("/"));
      state.session = await session(); state.tenantId = state.session?.tenants[0]?.id ?? ""; state.view = "account";
    }, t.emailVerified);
  } else if (form.dataset.form === "passkey") {
    void perform(async () => {
      if (!browserSupportsWebAuthn()) throw new Error(t.noPasskeySupport);
      const options = await api<{ requestId: string; optionsJSON: Parameters<typeof startRegistration>[0]["optionsJSON"] }>("/api/passkeys/registration/options", "POST", { name: value(fields, "passkeyName") });
      const response = await startRegistration({ optionsJSON: options.optionsJSON });
      await api("/api/passkeys/registration/verify", "POST", { requestId: options.requestId, response });
    }, t.passkeyAdded);
  } else if (form.dataset.form === "invitation") {
    void perform(async () => {
      const memberships = fields.getAll("invitedTenant").map(tenantId => ({ tenantId, roles: [value(fields, "inviteRole")] }));
      await api("/api/invitations", "POST", { email: value(fields, "email"), memberships });
    }, t.invitationSent);
  } else if (form.dataset.form === "cell") {
    const kind = value(fields, "kind") as CellDefinition["kind"];
    const definition: CellDefinition = {
      name: value(fields, "name"), kind,
      ...(kind === "counter" ? { initialValue: Number(value(fields, "initialValue") || 0) } : {}),
      content: Object.fromEntries(locales.map((locale) => [locale, {
        title: value(fields, `${locale}.title`), body: value(fields, `${locale}.body`),
        ...(value(fields, `${locale}.actionLabel`) ? { actionLabel: value(fields, `${locale}.actionLabel`) } : {}),
      }])),
    };
    const editing = state.cells.find((cell) => cell.id === state.editingId);
    void perform(async () => {
      await api(`${tenantPath()}/cells${editing ? `/${encodeURIComponent(editing.id)}` : ""}`, editing ? "PATCH" : "POST", editing ? { revision: editing.revision, definition } : definition);
      state.editingId = "";
    }, t.saved);
  } else if (form.dataset.form === "composition") {
    const selected = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="releaseId"]:checked'), (input) => {
      const row = input.closest(".release-option")!;
      const renderer = row.querySelector<HTMLSelectElement>('select[name^="renderer-"]')!.value;
      return {
        releaseId: input.value,
        instanceId: row.querySelector<HTMLInputElement>('input[name^="instance-"]')!.value.trim(),
        ...(renderer ? { renderer } : {}),
      };
    });
    if (!selected.length) { state.message = t.selectOne; state.isError = true; render(); root.querySelector<HTMLElement>("#message")?.focus(); return; }
    const composition = {
      name: value(fields, "name"), renderer: value(fields, "renderer"),
      title: Object.fromEntries(locales.map((locale) => [locale, value(fields, `${locale}.title`)])),
      description: Object.fromEntries(locales.map((locale) => [locale, value(fields, `${locale}.description`)])),
      instances: selected,
    };
    void perform(() => api(`${tenantPath()}/compositions`, "POST", composition), t.saved);
  } else if (form.dataset.form === "agent") {
    void perform(() => api(`${tenantPath()}/agents`, "POST", { prompt: value(fields, "prompt") }), t.agentCreated);
  }
});

root.addEventListener("click", (event) => {
  const target = (event.target as Element).closest<HTMLButtonElement>("button");
  if (!target) return;
  if (target.dataset.view) { state.view = target.dataset.view as View; state.message = ""; render(); void perform(async () => {}); root.querySelector<HTMLElement>("#studio-main")?.focus(); return; }
  const action = target.dataset.action;
  const id = encodeURIComponent(target.dataset.id ?? "");
  const path = tenantPath();
  const t = text();
  if (action === "duplicate-instance") {
    const row = target.closest<HTMLElement>(".release-option")!;
    row.querySelector<HTMLInputElement>('input[name="releaseId"]')!.checked = true;
    const copy = row.cloneNode(true) as HTMLElement;
    const instance = copy.querySelector<HTMLInputElement>('input[name^="instance-"]')!;
    const existing = new Set(Array.from(root.querySelectorAll<HTMLInputElement>('input[name^="instance-"]'), (input) => input.value));
    const base = instance.value.slice(0, 54) || "cell";
    let suffix = 2;
    while (existing.has(`${base}-${suffix}`)) suffix += 1;
    instance.value = `${base}-${suffix}`;
    copy.querySelector<HTMLInputElement>('input[name="releaseId"]')!.checked = true;
    copy.querySelector('[data-action="remove-instance"]')?.remove();
    copy.querySelector(".instance-actions")!.insertAdjacentHTML("beforeend", button(t.removeInstance, "remove-instance", "", true));
    row.after(copy);
    instance.focus();
    return;
  }
  if (action === "remove-instance") {
    const row = target.closest<HTMLElement>(".release-option")!;
    const next = row.previousElementSibling ?? row.nextElementSibling;
    row.remove();
    next?.querySelector<HTMLInputElement>('input[name="releaseId"]')?.focus();
    return;
  }
  if (action === "passkey-login") void perform(async () => {
    if (!browserSupportsWebAuthn()) throw new Error(t.noPasskeySupport);
    const options = await api<{ requestId: string; optionsJSON: Parameters<typeof startAuthentication>[0]["optionsJSON"] }>("/api/passkeys/authentication/options", "POST", {});
    const response = await startAuthentication({ optionsJSON: options.optionsJSON });
    await api("/api/passkeys/authentication/verify", "POST", { requestId: options.requestId, response });
    state.session = await session(); state.tenantId = state.session?.tenants[0]?.id ?? "";
  });
  if (action === "passkey-revoke") void perform(() => api(`/api/passkeys/${id}/revoke`, "POST", {}), t.passkeyRemoved);
  if (action === "invitation-revoke") void perform(() => api(`/api/invitations/${id}/revoke`, "POST", {}), t.invitationRevoked);
  if (action === "edit") { state.editingId = target.dataset.id ?? ""; render(); root.querySelector<HTMLInputElement>('[name="name"]')?.focus(); }
  if (action === "cancel") { state.editingId = ""; render(); }
  if (action === "refresh") void perform(async () => {});
  if (action === "logout") void perform(async () => { await api("/api/logout", "POST", {}); state.session = null; state.tenantId = ""; }, t.signedOut);
  if (action === "release") void perform(() => api(`${path}/cells/${id}/releases`, "POST", {}), t.released);
  if (action === "compile") void perform(async () => { await api(`${path}/compositions/${id}/compile`, "POST", {}); state.view = "releases"; }, t.compiled);
  if (action === "approve") void perform(() => api(`${path}/snapshots/${id}/approve`, "POST", {}), t.approved);
  if (action === "publish") void perform(() => api(`${path}/snapshots/${id}/publish`, "POST", { expectedRevision: state.publication?.revision ?? null }), t.published);
  if (action === "rollback") void perform(() => api(`${path}/rollback`, "POST", { expectedRevision: state.publication?.revision }), t.rolledBack);
});

root.addEventListener("change", (event) => {
  const select = event.target as HTMLSelectElement;
  if (select.name === "kind") {
    const field = select.closest("form")?.querySelector<HTMLElement>("[data-counter-field]");
    if (field) field.hidden = select.value !== "counter";
  }
  if (select.dataset.setting === "locale") { state.locale = select.value as Locale; localStorage.setItem("fcms.locale", state.locale); state.message = ""; render(); }
  if (select.dataset.setting === "tenant") {
    state.tenantId = select.value;
    state.editingId = "";
    Object.assign(state, { cells: [], releases: [], compositions: [], snapshots: [], publication: null, audit: [], traces: [], agents: [] });
    render();
    void perform(async () => {});
  }
});

render();
try {
  if (invitationToken) state.invitation = await api<Invitation>("/api/registration/inspect", "POST", { token: invitationToken });
  state.session = await session();
  state.tenantId = state.session?.tenants[0]?.id ?? "";
  await loadData();
} catch (error) {
  if (!(error instanceof ApiError && error.status === 401)) {
    state.isError = true;
    state.message = error instanceof Error ? error.message : text().error;
  }
}
render();
