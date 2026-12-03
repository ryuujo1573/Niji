# Enterprise distribution

The default FCMS distribution assembles real components into one Cloudflare Worker, a D1 database, an R2 bucket, browser assets, Workers AI and native email sending bindings. A package owns reusable code and contracts; the distribution owns the process and infrastructure boundaries.

Open [Enterprise Studio](https://zako.tv/pub/). The [original workers.dev address](https://pub-enterprise.me-0bb.workers.dev/) remains available for existing invitations and hostname-bound passkeys.

`deploy/enterprise/distribution.json` is the versioned deployment input. Its component selection, runtime policy and infrastructure definitions are validated before building or planning. `bun.lock` pins dependencies. The build records source, configuration, dependency and output digests alongside the resolved component graph in `dist/distribution.lock.json`. Secrets are external inputs and never belong in the manifest.

## Ownership

| Domain | Actual implementation |
| --- | --- |
| 业务 | `shared/composition` compiles immutable localized snapshots; `services/management` owns cell, release, composition, approval, publication and rollback commands. |
| 体验 | `apps/studio`, `services/browser` and the independent native renderer packages under `services/renderers`. |
| 接入 | `services/access` issues opaque sessions, checks current membership, limits login attempts, protects bootstrap, verifies invitations and manages passkeys; the Worker checks browser origins and bounded JSON inputs. |
| 权限元 | `traits/identity` defines invocation identity; `shared/security` evaluates role and delegated capability intersection; mutation guards recheck the exact membership revision. |
| 分布式RPC | `traits/rpc` defines the response/error contract; `services/http` implements the actual HTTP client consumed by Studio and validation tooling; the Worker dispatches typed domain commands. |
| 智能 | `services/agents` executes structured, bounded tools through the same management commands; `services/inference` provides the real Workers AI model. |
| 运行 | `services/persistence`, the Worker host, Alchemy resource graph and generated Wrangler development configuration. |

These domains express responsibility. They are not seven network hops. The HTTP client can call a single deployment today; a future host can expose a service through another transport while retaining the domain contract.

| Aspect | Enforcement |
| --- | --- |
| 国际化/本土化 | Every configured locale is required at release/compile; native documents, controls, status text and number formatting use their selected locale. |
| a11y可用性 | Semantic landmarks/forms, labels, keyboard focus, independent counter output announcements, responsive layouts and browser axe checks. Automated checks do not establish complete WCAG conformance. |
| 可观测性 | W3C trace identifiers, correlated API response headers, structured request/model events, persisted tenant-scoped spans and native Cloudflare logs/traces. |
| 权限及审计 | Live membership, explicit operation permissions, independent approval, exact snapshot integrity, atomic mutation/audit writes, principal-scoped idempotency and immutable release artifacts. |
| 多租户 | Tenant-bound SQL keys and guards, immutable artifact namespaces, session membership, scoped agent context and locale/tenant/release cache variants. |

## Package boundaries

```text
traits/{frontend,identity,control,agents,rpc,plugins,mail}
shared/{composition,security,inputs,distribution}
services/{access,management,persistence,agents,inference,http,browser,rendering,mail}
services/renderers/{astro,nunjucks}
apps/{enterprise,studio}
deploy/{enterprise,local}
tooling/{build,local,validation}
```

Package roots fit within three authored directory levels. Renderer leaves keep their source files directly in their package roots. Generated output, dependency folders and runtime state are excluded from this layout rule and version control.

Extract a protocol when consumers need an implementation-independent boundary. Extract shared logic when independent implementations need the same invariants. Keep state transitions that must share a transaction in one application service. Add a separately deployable host when scaling, ownership or trust boundaries require it; creating a package alone does not create a remote service.

## Composition and extension

The composition resolver accepts exact component versions and explicit protocol major versions. It rejects unknown components, missing or ambiguous providers, disabled dependencies, incompatible protocols and cycles. Domain/aspect annotations are descriptive metadata and do not manufacture runtime behavior. The enterprise host binds selected implementations with Effect layers; Alchemy provisions their real infrastructure dependencies.

To install an extension:

1. Define its protocol in `traits` only when it introduces a new capability boundary.
2. Implement and test the concrete service, or an adapter for an existing protocol.
3. Register its actual package, source entrypoint and required/provided protocols in the distribution catalog.
4. Add an explicit host binding factory and select its exact version in the deployment manifest.
5. Build, validate its dependency graph and run the affected real application journey before deploying the generated unit.

The build performs no remote plugin discovery. Adding catalog metadata without an installed binding factory does not make a component available. Astro and Nunjucks are supported native implementations; Next.js and Qwik are not registered until their build, activation and hosting contracts exist.

## Register and sign in

Passkeys belong to the hostname where they were created. A workers.dev passkey continues to work at the original address, not at `zako.tv`. Existing password users can sign in at either address and add a separate passkey for each hostname. New invitations issued from the `/pub/` app point to `/pub/register` on `zako.tv`; previously emailed links retain their original address and expiry.

Open your email invitation and choose **Verify email & create account**. Confirm your name and optionally set a recovery password of at least 16 characters. Email verification activates exactly the workspace roles recorded in the invitation. The link expires after 48 hours and grants access once. If passwordless setup is interrupted before you create any credential, reopen the same email link and choose **Continue passkey setup**. That continuation stops after your first passkey is registered or the original invitation expires.

The next screen is **Account & access**. Give the passkey a name, choose **Create a passkey**, and complete your device's fingerprint, face, PIN or security-key prompt. On later visits choose **Sign in with a passkey**. Existing password users keep the same sign-in form and may add a passkey from **Account & access** without changing their password or memberships.

Keep a second passkey or a recovery password. Passkey changes require a sign-in within ten minutes. A passwordless account cannot remove its final passkey. Lost-all-credentials recovery and password reset are not yet available.

Administrators can invite a new email address from **Account & access**. Select only workspaces where you currently hold administrator access and choose the new account's role; viewer is the default. Existing accounts cannot be replaced or have their passwords reset by an invitation. A replacement invitation revokes earlier unused links for that email.

The versioned `identity` policy fixes the permitted origins, RP name, sender and expiry periods. The deployed provider uses the already-onboarded `zako.tv` domain and an `EMAIL` binding restricted to `invites@zako.tv`. `traits/mail` owns the transport-independent contract; `services/mail` implements Cloudflare delivery. Provider acceptance is recorded separately from the recipient's email verification.

API paths are application-relative: `/api/invitations` is exposed as `https://zako.tv/pub/api/invitations`, or `/api/invitations` at the original root-hosted address. `POST /api/invitations` accepts `{ email, memberships: [{ tenantId, roles }] }` from a current administrator in every selected workspace. The existing operator secret can issue initial invitations through `x-bootstrap-token`. Operator-only `{ delivery: "manual" }` returns a link for synthetic validation without sending email; normal invitations return a receipt, never the token. Do not put invitation links or session cookies in logs.

```sh
bun tooling/validation/identity.ts http://localhost:8787 \
  deploy/local/.local/secrets.json \
  deploy/local/.local/validation/local.credentials.json \
  docs/evidence/identity-local
```

This journey uses Chrome's native CTAP2 virtual authenticator to enroll and authenticate a synthetic identity, checks both tenant grants and replay rejection, and signs into the original password account. It never consumes a real recipient's invitation or sends to synthetic addresses. The cloud form takes the application URL, including `/pub/`, and the corresponding private cloud secret/credential files. The harness uses an explicitly configured environment proxy for remote browser traffic when required. Use `localhost`, not the numeric loopback address, for browser WebAuthn enrollment.

## Local validation

```sh
bun install --frozen-lockfile
bun run enterprise:build
bun deploy/local/generate.ts --types
bun run check
bun test traits shared services apps
bun run enterprise:dev
```

The development command applies migrations to its isolated local D1 state and starts the Worker at `http://127.0.0.1:8787`. D1/R2 and email sending are local; Workers AI is an actual remote binding. Native email delivery is validated on the deployed Worker. The launcher uses the selected authorized Alchemy profile only in the child process environment. Bootstrap/session secrets are generated into ignored private local files.

```sh
bun tooling/validation/journey.ts http://127.0.0.1:8787
bun tooling/validation/journey.ts http://127.0.0.1:8787 --ai
bun tooling/validation/browser.ts http://127.0.0.1:8787 \
  deploy/local/.local/validation/local.credentials.json \
  docs/evidence/local.fixture.json docs/evidence/local-browser
```

Browser validation uses `PLAYWRIGHT_MODULE_PATH` and `CHROME_EXECUTABLE_PATH`; the defaults match this workspace's bundled Playwright and Chrome installation. Evidence contains synthetic fixture data, hashes, public URLs and trace identifiers. Credentials stay in ignored private files. The journey creates content; run it against the PoC tenants rather than an unrelated production application.

## Deployment

```sh
bun run enterprise:build
bun deploy/enterprise/run.ts plan --secrets-file /private/path/secrets.json
bun deploy/enterprise/run.ts deploy --secrets-file /private/path/secrets.json
bun deploy/enterprise/verify.ts
```

The secret JSON object must contain distinct `SESSION_SECRET` and `BOOTSTRAP_SECRET` strings, each at least 32 bytes. The wrapper passes values directly to the Alchemy child environment. It protects ignored local state because IaC state can contain sensitive provider inputs. Preserve that state for subsequent updates; CI currently builds and validates artifacts, while deployment uses this protected local state. A shared protected state backend is required before enabling concurrent CI deployments.

Alchemy owns dedicated `pub-enterprise` resources, workers.dev exposure and the two configured Worker routes `zako.tv/pub` and `zako.tv/pub/*`. Existing API Explorer routes and DNS are untouched. Alchemy tracks migration filenames/checksums in `__alchemy_migrations`: keep the deployed baseline SQL immutable and add later migration files.

### Mount an application without rebuilding its releases

The manifest's `infrastructure.routes` declares Cloudflare routing; `runtime.mounts` declares approved origin/base-path pairs. Configuration validation checks that each route matches an application mount. The host resolves the longest segment-safe prefix, strips it for internal dispatch and preserves the external request path in audit and trace evidence. `/pub` redirects to `/pub/`; use the trailing-slash URL when adding query parameters. No broad `zako.tv/pub*` route claims sibling paths such as `/public`.

Studio assets, navigation, previews, API calls and newly issued invitation links use the active mount. Session cookies use `/pub/`; WebAuthn binding cookies use `/pub/api/passkeys`. Root-hosted callers retain their original URLs and cookie paths. The HTTP client accepts an optional `basePath` while keeping logical RPC paths under `/api/`.

Published bundles remain immutable. After verifying the original archived document, delivery rewrites only owned root-relative links/assets for the active mount and gives that representation a mount-specific ETag. Archived HTML and assets are not republished or modified. FCMS HTML includes `Cache-Control: no-transform` to prevent the zone's automatic analytics injection from changing its payload or conflicting with its self-only CSP. This is scoped to FCMS responses; zone-wide analytics settings are unchanged. See [Cloudflare's automatic-injection behavior](https://developers.cloudflare.com/web-analytics/get-started/).

Validate the custom-domain mount using the existing browser and identity harnesses:

```sh
bun tooling/validation/identity.ts https://zako.tv/pub/ \
  deploy/local/.local/cloud.secrets.json \
  deploy/local/.local/validation/cloud.credentials.json \
  docs/evidence/routes-cloud-identity
bun tooling/validation/browser.ts https://zako.tv/pub/ \
  deploy/local/.local/validation/cloud.credentials.json \
  docs/evidence/cloud.fixture.json docs/evidence/routes-cloud-browser
```

## Application journey

```mermaid
flowchart LR
  Author[Author session] --> Cell[Localized FC definition]
  Cell --> Release[Immutable FC release]
  Release --> Composition[Page and fragment selection]
  Composition --> Compile[Native rendering and snapshot compilation]
  Compile --> Preview[Authenticated preview]
  Preview --> Reviewer[Independent reviewer]
  Reviewer --> Publish[Atomic publication]
  Publish --> Public[Localized public page and isolated browser cells]
  Publish --> Rollback[Exact prior release]
  Agent[Agent plus initiating identity] --> Commands[Authorized domain commands]
  Commands --> Cell
  Commands --> Composition
```

An author creates localized content and registers an immutable release. A composition chooses one document owner and can reuse one release in several independently rendered instances. A different identity approves the exact compiled snapshot. Publication uses optimistic revisions and current approver authority; rollback returns to the prior sealed release while current authorization remains enforced.

Compilation performs native server rendering and archives the resulting documents as a static publication bundle. Each bundle pins the compiler runtime, complete localized HTML, JavaScript, stylesheet, favicon and tenant theme by digest. Root-hosted public pages serve those archived bytes and immutable asset URLs; mounted delivery applies the URL-only representation change described above. A newer platform runtime can verify and serve an older bundle without invoking its current renderer. Snapshot content identity excludes the rendering attestation to avoid a digest/HTML cycle; the immutable canonical snapshot artifact seals that attestation. Recompiling the same composition retains its original bundle. Create a new composition/revision to adopt a newer renderer runtime.

Existing exploratory snapshots created before rendering attestations were introduced remain readable through a legacy server-rendering path, but cannot be newly approved or published. New default-distribution journeys use sealed bundles. Dynamic per-request personalization and arbitrary module-federation remote execution are future providers, not implemented capabilities of this release.

Agent execution is durable and principal-scoped. Structured plans can inspect cells, create localized definitions, compose known release IDs or compile known compositions. They cannot acquire approval or publication authority from prompts. The implementation permits one correction attempt for malformed JSON or DTO shape within one 30-second planning budget. Authorization, resource and post-execution failures do not trigger replanning. All validation finishes before one tool executes, with replay protection and explicit tool/audit evidence.

For the current baseline, design decisions and next implementation assignment, see the [30 November 2026 engineering handoff](handoff/2026-11-30.md). The [October investigation](investigation.md) records the original deployments and acceptance journeys.
