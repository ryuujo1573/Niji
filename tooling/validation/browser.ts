import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

export interface BrowserFixture {
  tenantId: string;
  publicPath: string;
  previewPath?: string;
  counterIds: [string, string];
}

export interface BrowserAcceptanceOptions {
  baseURL: string;
  credentials: { email: string; password: string };
  fixture: BrowserFixture;
  artifactDirectory?: string;
}

export async function runBrowserAcceptance(options: BrowserAcceptanceOptions) {
  const application = new URL(options.baseURL);
  const basePath = application.pathname.replace(/\/$/, "");
  const applicationURL = (path: string) => new URL(basePath + path, application.origin).href;
  const require = createRequire(import.meta.url);
  const playwrightModule = process.env.PLAYWRIGHT_MODULE_PATH ?? "/Users/ryuu/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs";
  const { chromium } = await import(playwrightModule);
  const axeSource = await readFile(require.resolve("axe-core/axe.min.js"), "utf8");
  const artifactDirectory = resolve(options.artifactDirectory ?? ".local/validation/browser");
  await mkdir(artifactDirectory, { recursive: true });
  const remote = !["127.0.0.1", "localhost"].includes(application.hostname);
  const proxyValue = remote ? process.env.HTTPS_PROXY ?? process.env.https_proxy ?? process.env.HTTP_PROXY ?? process.env.http_proxy : undefined;
  const proxy = proxyValue ? new URL(proxyValue) : null;
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_EXECUTABLE_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    ...(proxy ? { proxy: { server: `${proxy.protocol}//${proxy.host}`, ...(proxy.username ? { username: decodeURIComponent(proxy.username), password: decodeURIComponent(proxy.password) } : {}) } } : {}),
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, locale: "en-US" });
  const page = await context.newPage();
  const errors: string[] = [];
  const checks: string[] = [];
  let health: unknown = null;
  const accessibility: { page: string; violations: unknown[]; incomplete: number }[] = [];
  page.on("pageerror", (error: Error) => errors.push(error.message));
  page.on("console", (message: { type(): string; text(): string }) => { if (message.type() === "error") errors.push(message.text()); });
  const check = (condition: unknown, label: string) => {
    if (!condition) throw new Error(`Browser acceptance failed: ${label}`);
    checks.push(label);
  };
  const inspectAccessibility = async (label: string) => {
    await page.evaluate(axeSource);
    const result = await page.evaluate(async () => {
      const axe = (globalThis as unknown as { axe: { run(root: Document, options: unknown): Promise<{ violations: { id: string; impact: string; description: string; nodes: { target: string[]; failureSummary?: string }[] }[]; incomplete: unknown[] }> } }).axe;
      return axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa"] } });
    });
    accessibility.push({ page: label, violations: result.violations, incomplete: result.incomplete.length });
    check(result.violations.length === 0, `${label}: axe WCAG A/AA checks`);
  };
  const screenshot = async (name: string) => {
    await page.evaluate(async () => {
      (document.activeElement as HTMLElement | null)?.blur();
      window.scrollTo(0, 0);
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await page.screenshot({ path: join(artifactDirectory, name), fullPage: true });
  };
  try {
    const healthResponse = await context.request.get(applicationURL("/api/health"));
    health = (await healthResponse.json()).data;
    const loginResponse = await page.goto(options.baseURL, { waitUntil: "networkidle" });
    check(loginResponse?.ok(), "studio document loads");
    await page.getByRole("heading", { name: "Sign in", exact: true }).waitFor();
    await inspectAccessibility("login");
    await page.getByLabel("Email address", { exact: true }).fill(options.credentials.email);
    try { await page.getByLabel("Password", { exact: true }).fill(options.credentials.password); }
    catch { throw new Error("The password input was unavailable during login"); }
    await page.getByLabel("Password", { exact: true }).press("Enter");
    await page.locator(".studio-shell").waitFor();
    const tenantSelect = page.locator('select[data-setting="tenant"]');
    if (await tenantSelect.inputValue() !== options.fixture.tenantId) {
      await tenantSelect.selectOption(options.fixture.tenantId);
      await page.waitForFunction(() => !document.querySelector<HTMLSelectElement>('select[data-setting="tenant"]')?.disabled);
    }
    check(await tenantSelect.inputValue() === options.fixture.tenantId, "authenticated tenant selection");
    const draftName = `browser-${crypto.randomUUID().slice(0, 8)}`;
    const cellForm = page.locator('form[data-form="cell"]');
    await cellForm.locator('[name="name"]').fill(draftName);
    check(!await cellForm.locator('[name="initialValue"]').isVisible(), "Hero authoring hides irrelevant counter configuration");
    for (const locale of ["en", "zh-CN", "ja"]) {
      await cellForm.locator(`[name="${locale}.title"]`).fill(`${draftName} ${locale}`);
      await cellForm.locator(`[name="${locale}.body"]`).fill(`Browser acceptance content ${locale}`);
    }
    await cellForm.locator('button[type="submit"]').click();
    const cellRecord = page.locator(".record").filter({ has: page.getByRole("heading", { name: draftName, exact: true }) });
    await cellRecord.waitFor();
    check(await cellRecord.count() === 1, "Studio creates a localized front cell through the RPC adapter");
    await cellRecord.locator('[data-action="edit"]').click();
    await cellForm.locator('[name="kind"]').selectOption("counter");
    await cellForm.locator('[name="initialValue"]').fill("9");
    await cellForm.locator('button[type="submit"]').click();
    await page.getByText("Saved successfully.", { exact: true }).waitFor();
    check((await cellRecord.locator("small").innerText()).includes("Revision 2"), "Studio edits the expected definition revision");
    await cellRecord.locator('[data-action="release"]').click();
    await page.getByText("Cell release created.", { exact: true }).waitFor();
    await page.locator('[data-view="compositions"]').click();
    await page.waitForFunction(() => { const control = document.querySelector<HTMLSelectElement>('select[data-setting="tenant"]'); return control && !control.disabled; });
    const compositionForm = page.locator('form[data-form="composition"]');
    await compositionForm.locator('[name="name"]').fill(`${draftName}-page`);
    for (const locale of ["en", "zh-CN", "ja"]) {
      await compositionForm.locator(`[name="${locale}.title"]`).fill(`${draftName} page ${locale}`);
      await compositionForm.locator(`[name="${locale}.description"]`).fill(`Browser composition ${locale}`);
    }
    const releasedCell = page.locator(".release-option").filter({ has: page.getByText(draftName, { exact: true }) });
    await releasedCell.locator('input[type="checkbox"]').check();
    await releasedCell.locator('input[name^="instance-"]').fill("browser-counter");
    await releasedCell.locator('select[name^="renderer-"]').selectOption("nunjucks");
    await releasedCell.locator('[data-action="duplicate-instance"]').click();
    const repeatedCells = page.locator(".release-option").filter({ has: page.getByText(draftName, { exact: true }) });
    check(await repeatedCells.count() === 2, "Studio can reuse the same immutable cell release in two instances");
    await repeatedCells.nth(1).locator('select[name^="renderer-"]').selectOption("astro");
    check(await repeatedCells.nth(1).locator('input[name^="instance-"]').inputValue() === "browser-counter-2", "Studio assigns a unique repeated instance ID");
    await compositionForm.locator('button[type="submit"]').click();
    const compositionRecord = page.locator(".record").filter({ has: page.getByRole("heading", { name: `${draftName}-page`, exact: true }) });
    await compositionRecord.waitFor();
    await compositionRecord.locator('[data-action="compile"]').click();
    await page.getByText("Snapshot ready for review.", { exact: true }).waitFor();
    const snapshot = page.locator(".snapshot").filter({ has: page.getByRole("heading", { name: `${draftName} page en`, exact: true }) });
    check(await snapshot.locator('.preview-links a').count() === 3, "Studio releases, composes and compiles all three localized previews");
    const authoredPreview = await snapshot.locator('.preview-links a').first().getAttribute("href");
    check(authoredPreview?.startsWith(`${basePath}/preview/`), "Studio preview links retain the application mount");
    const authoredResponse = authoredPreview ? await context.request.get(new URL(authoredPreview, options.baseURL).href) : null;
    check(authoredResponse?.ok(), "Studio authored snapshot is available to authenticated preview");
    const authoredHtml = await authoredResponse!.text();
    check(authoredHtml.includes('data-fc-id="browser-counter"') && authoredHtml.includes('data-fc-id="browser-counter-2"') && authoredHtml.includes('data-fc-renderer="astro"') && authoredHtml.includes('data-fc-renderer="nunjucks"'), "Studio compiled both repeated instances with independently selected native renderers");
    await page.locator('[data-view="cells"]').click();
    await inspectAccessibility("studio-en");
    await screenshot("studio-en.png");
    await page.locator('select[data-setting="locale"]').selectOption("zh-CN");
    check(await page.locator("html").getAttribute("lang") === "zh-CN", "Chinese document locale");
    check(await page.getByRole("heading", { name: "前端单元", exact: true, level: 1 }).count() === 1, "Chinese management labels");
    await page.locator('select[data-setting="locale"]').selectOption("ja");
    check(await page.getByRole("heading", { name: "フロントセル", exact: true, level: 1 }).count() === 1, "Japanese management labels");
    await page.locator('select[data-setting="locale"]').selectOption("en");
    await page.locator('select[data-setting="locale"]').focus();
    await page.keyboard.press("Tab");
    check(await page.evaluate(() => document.activeElement?.tagName === "BUTTON"), "management keyboard focus reaches the next control");
    await page.setViewportSize({ width: 390, height: 844 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "mobile studio has no horizontal overflow");
    check(await page.locator(".mobile-signout").isVisible(), "mobile session has a sign-out control");
    await screenshot("studio-mobile.png");
    await page.setViewportSize({ width: 1440, height: 1080 });

    const response = await page.goto(applicationURL(options.fixture.publicPath), { waitUntil: "networkidle" });
    check(response?.ok(), "published composition loads");
    const html = await response.text();
    check((html.match(/<!doctype html>/gi) ?? []).length === 1 && (html.match(/<html(?:\s|>)/gi) ?? []).length === 1, "published composition has one document owner");
    const documentRenderer = await page.locator("body").getAttribute("data-document-renderer");
    const publicationDigest = await page.locator("body").getAttribute("data-release");
    check((await response.headerValue("x-document-renderer")) === documentRenderer, "native document renderer matches the response provenance");
    check((await response.headerValue("x-render-mode")) === "ssg", "published HTML is served from its immutable rendering bundle");
    const publicAssets = await page.locator('script[src], link[rel="stylesheet"], link[rel="icon"]').evaluateAll((elements: Element[]) => elements.map((element) => element.getAttribute("src") ?? element.getAttribute("href")!));
    check(publicAssets.length === 4 && publicAssets.every((url: string) => url.startsWith(`${basePath}/published/`) && /^\/published\/[a-z][a-z0-9-]*\/assets\/[a-f0-9]{64}\/(composer\.js|style\.css|theme\.css|favicon\.svg)$/.test(url.slice(basePath.length))), "published scripts, styles, theme and icon use mounted archived asset URLs");
    check(await page.locator(".site-header .brand").getAttribute("href") === `${basePath}/`, "published home link stays in the application mount");
    const assetResponses = await Promise.all(publicAssets.map((path: string) => context.request.head(new URL(path, options.baseURL).href)));
    check(assetResponses.every((asset: { ok(): boolean; headers(): Record<string, string> }) => asset.ok() && asset.headers()["cache-control"]?.includes("immutable")), "all archived browser assets are available with immutable caching");
    const first = page.locator(`[data-fc-id="${options.fixture.counterIds[0]}"]`);
    const second = page.locator(`[data-fc-id="${options.fixture.counterIds[1]}"]`);
    await first.locator('[data-fc-increment]').waitFor();
    check(await first.getAttribute("data-fc-mounted") === "true" && await second.getAttribute("data-fc-mounted") === "true", "both counter instances mount");
    const firstInitial = Number(await first.getAttribute("data-fc-initial"));
    const secondInitial = await second.locator('[data-fc-value]').innerText();
    const firstRenderer = await first.getAttribute("data-fc-renderer");
    const secondRenderer = await second.getAttribute("data-fc-renderer");
    check(new Set([firstRenderer, secondRenderer]).size === 2, "both native renderer fragment providers are present");
    await first.locator('[data-fc-increment]').focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    check(await first.locator('[data-fc-value]').innerText() === new Intl.NumberFormat("en").format(firstInitial + 2), "counter supports native keyboard activation");
    check(await second.locator('[data-fc-value]').innerText() === secondInitial, "counter instances keep independent state");
    await page.evaluate((instanceId: string) => {
      document.dispatchEvent(new CustomEvent("cell:update", { detail: { instanceId, props: { initialValue: 1234, locale: "ja", actionLabel: "追加" } } }));
    }, options.fixture.counterIds[0]);
    check(await first.locator('[data-fc-value]').innerText() === "1,234", "instance update formats with Intl");
    check(await first.locator('[data-fc-increment]').innerText() === "追加", "instance update applies localized button text");
    await page.evaluate((instanceId: string) => document.dispatchEvent(new CustomEvent("cell:unmount", { detail: { instanceId } })), options.fixture.counterIds[0]);
    await first.locator('[data-fc-increment]').click();
    check(await first.locator('[data-fc-value]').innerText() === "1,234" && await first.getAttribute("data-fc-mounted") === null, "unmount removes the instance listener");
    await page.evaluate((instanceId: string) => document.dispatchEvent(new CustomEvent("cell:mount", { detail: { instanceId } })), options.fixture.counterIds[0]);
    await first.locator('[data-fc-increment]').click();
    check(await first.locator('[data-fc-value]').innerText() === new Intl.NumberFormat("en").format(firstInitial + 1), "remount creates one listener without duplicating activation");
    await page.evaluate((instanceId: string) => {
      document.dispatchEvent(new CustomEvent("cell:update", { detail: { instanceId, props: { locale: "en", actionLabel: "Add one" } } }));
    }, options.fixture.counterIds[0]);
    await inspectAccessibility("public-en");
    await screenshot("public-en.png");
    await page.setViewportSize({ width: 390, height: 844 });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "mobile public page has no horizontal overflow");
    await screenshot("public-mobile.png");
    await page.setViewportSize({ width: 1440, height: 1080 });
    const chinesePath = options.fixture.publicPath.replace(/\/en$/, "/zh-CN");
    const chineseResponse = await page.goto(applicationURL(chinesePath), { waitUntil: "networkidle" });
    check(chineseResponse?.ok() && await page.locator("html").getAttribute("lang") === "zh-CN", "published Chinese locale renders");
    check(await page.locator('[data-fc-value]').first().getAttribute("aria-label") === "当前计数", "published Chinese counter has localized accessible text");
    await inspectAccessibility("public-zh-CN");
    if (options.fixture.previewPath) {
      const previewResponse = await page.goto(applicationURL(options.fixture.previewPath), { waitUntil: "networkidle" });
      check(previewResponse?.ok(), "authenticated snapshot preview loads");
    }
    check(errors.length === 0, "browser has no console or uncaught runtime errors");
    const report = { passed: true, baseURL: options.baseURL, verifiedAt: new Date().toISOString(), health, publicationDigest, checks, accessibility, consoleErrors: errors };
    await writeFile(join(artifactDirectory, "browser-report.json"), `${JSON.stringify(report, null, 2)}\n`);
    return report;
  } catch (error) {
    await page.screenshot({ path: join(artifactDirectory, "failure.png"), fullPage: true }).catch(() => {});
    await writeFile(join(artifactDirectory, "browser-report.json"), `${JSON.stringify({ passed: false, baseURL: options.baseURL, verifiedAt: new Date().toISOString(), health, checks, accessibility, consoleErrors: errors, error: error instanceof Error ? error.message : "Unknown browser error" }, null, 2)}\n`);
    throw error;
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const [baseURL, credentialsPath, fixturePath, artifactDirectory] = process.argv.slice(2);
  if (!baseURL || !credentialsPath || !fixturePath) throw new Error("Usage: browser.ts <baseURL> <credentials.json> <fixture.json> [artifact-directory]");
  const credentials = JSON.parse(await readFile(credentialsPath, "utf8")) as BrowserAcceptanceOptions["credentials"];
  const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as BrowserFixture;
  const report = await runBrowserAcceptance({ baseURL, credentials, fixture, artifactDirectory });
  process.stdout.write(`${JSON.stringify({ passed: report.passed, checks: report.checks.length, accessibilityPages: report.accessibility.length })}\n`);
}
