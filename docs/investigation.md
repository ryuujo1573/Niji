# Enterprise distribution investigation

## Objective and acceptance

Build a runnable FCMS enterprise distribution from versioned configuration using Alchemy and Effect. Preserve the existing architecture website. Keep traits, shared logic, and service implementations distinct. Framework renderer packages live under `services/renderers/`; their authored source files stay directly in those package roots to preserve the three-level directory limit.

The selected distribution must have real implementations for every capability it declares. Unsupported optional capabilities must be rejected by configuration validation rather than represented by stubs.

Acceptance journeys:

1. Authenticate, resolve tenant membership, create a Front Cell, build/register an immutable release, compose, preview, approve, publish, view, update, and roll back.
2. Demonstrate independent tenant data and cache variants, including rejected cross-tenant requests and stale/unauthorized mutations.
3. Render localized public pages and accessible authoring workflows; verify keyboard operation and automated accessibility checks.
4. Correlate browser/API/rendering and agent work with request/trace/release identifiers, while persisting mutation audit evidence atomically with state changes.
5. Run an agent using an actual configured model provider and the same authorized business commands. Approval and idempotency remain service-enforced.
6. Rebuild and redeploy the same versioned configuration, verify deployed health and journeys, and preserve existing unrelated Cloudflare resources.

## Work plan

- [x] Inspect repository and existing API Explorer Alchemy deployment configuration.
- [x] Establish versioned traits, implementation contracts, a dependency graph, and executable configuration validation.
- [x] Implement persistence, identity/authorization, management/publication, agents, rendering, browser composition, and an authoring application.
- [x] Implement build/delivery tooling and the Alchemy enterprise distribution.
- [x] Validate unit/integration contracts, local runtime journeys, accessibility, isolation, startup and rollback.
- [x] Deploy the minimum product and capture public-endpoint evidence.

## Confirmed source observations

- 2026-10-17: At initial inspection this repository had the Astro/Starlight architecture site and no FCMS runtime packages. Existing uncommitted files belong to the user and were preserved.
- 2026-10-17: `/Users/ryuu/repo/api-explorer/apps/web/alchemy.run.ts` uses Alchemy `2.0.0-beta.83`, Effect `4.0.5`, Cloudflare providers, and local Alchemy state. Its source records earlier state-store connectivity trouble; this is not current proof of a shared-state outage.
- 2026-10-17: API Explorer owns the existing `zako.tv/api-explorer*` route and an apex DNS record. This distribution must use separate resource identities and must not redeclare or alter those resources.
- 2026-10-17: Alchemy profile credentials may be reused as authorized, but credentials must not appear in repository files, investigation notes, command output, or chat.

## Decisions and open questions

- Alchemy `2.0.0-beta.83`, Effect `4.0.5` and Bun `1.4.3` are pinned through the manifest and frozen lockfile. The authorized profile was verified through real resource reads, deployment and inference.
- The selected deployment uses one Worker, D1 transactional state/audit, immutable R2 artifacts, native Workers AI and secret-gated local identity. Production identity and shared IaC state remain follow-up work below.
- Astro and legacy Nunjucks are the first supported native renderer combination. Next.js/Qwik must only be declared supported after their actual native build/runtime contracts are verified.
- SSG, SSR and CSR are render strategies, independent of document/server-fragment/browser-module boundaries. Framework activation payloads and assets must remain consistent with the published release snapshot.
- A deployment success is not application acceptance. Local, runtime-emulator, cloud deployment, and end-to-end evidence will be recorded separately.

## Initial PoC validation — 2026-10-17

- Native renderer tests: Astro compiler/container SSR and precompiled Nunjucks runtime, escaping, locale landmarks, mixed fragments with one document, and concurrent tenant rendering.
- Domain suite: 26 checks cover deterministic compilation, release/snapshot integrity, live membership and approval revocation, independent approval, tenant ownership, concurrent publication, and exact rollback.
- Persistence suite: 18 checks passed against real Miniflare/workerd D1 and R2. Evidence includes concurrent retry replay, changed-payload rejection, historical response preservation, optimistic revision and membership guards, atomic mutation/audit failure, migration preservation/rollback, and conditional R2 write races.
- The complete Worker and browser bundles build. Build output records source, configuration, lockfile and output digests plus the 14-component dependency graph in `dist/distribution.lock.json`. Two successive builds reproduced all five exact output digests; `docs/evidence/build.json` records the result.
- Final service/native-renderer/storage suite: 90 tests, 393 assertions, zero failures. It includes actual Miniflare/workerd D1/R2 execution, migration rollback, native Astro/Nunjucks SSR, agent delegation, bounded plan correction and component resolution.
- The final sealed build passed 49 local HTTP journey checks. The earlier local browser baseline passed 39 checks with four clean axe scans and zero browser errors; its report retains that earlier build identity. The final build has separate cloud browser acceptance below.
- Cloudflare deployment succeeded with the dedicated Worker, D1 and R2. Actual readback verified build/config identity, native bindings, migration checksums, asset delivery, observability and 30-day R2 object locks. The final build passed all 54 cloud application checks, including actual native Workers AI read/write tools, delegated audit identity, authorization/replay checks, tenant isolation, publication and rollback.
- Final cloud browser acceptance passed 39 checks on source digest `e871fbcc1e20a1f8584e40c71f92d54f7a04564a4a44a2a5bb5639149955e9a4`. Four axe scans reported zero violations and zero incomplete checks; no console/runtime errors were recorded. Desktop/mobile screenshots were visually reviewed. A separate read-only check opened the newly authored protected preview in English, Simplified Chinese and Japanese, verified both native renderer instances, and received 401 for anonymous requests in all three locales.

### Completed PoC release

Verified on 2026-10-17 Asia/Singapore (evidence timestamps use UTC). The live [Studio](https://pub-enterprise.me-0bb.workers.dev) and [published alpha page](https://pub-enterprise.me-0bb.workers.dev/sites/alpha/en) use the dedicated enterprise stack. Synthetic login details are stored only in the ignored private file `deploy/local/.local/validation/cloud.users.json`.

| Evidence | Result |
| --- | --- |
| [Repeated build](evidence/initial.build.json) and [isolated checkout](evidence/clean-build.json) | Source/configuration/lock identity agrees; all five output files reproduce byte-for-byte. |
| [Cloud deployment](evidence/initial.deployment.json) | Final Worker SHA-256 `333be3fe6b592562eca0b7d78fb412d88c0c493440e6855e2c7ab72ce8fdacd4`; real binding/resource/migration readback and native model write passed. |
| [Local journey](evidence/local.journey.json) | 49 checks on the final build. |
| [Cloud journey](evidence/cloud.journey.json) | 54 checks on the final build, including actual model execution. |
| [Cloud browser](evidence/cloud-browser/browser-report.json) | 39 checks, four clean accessibility scans, keyboard and independent instance lifecycle coverage. |
| [Protected locale previews](evidence/cloud-browser/preview-report.json) | Three locales, two native renderers per preview, anonymous access denied. |
| [Upgrade continuity](evidence/cloud.ssg-continuity.json) | Published HTML/assets/ETags and 109 prior audit rows survived the recorded Worker/schema upgrade unchanged; reapplying that exact stack produced no resource updates. |

The default selected distribution is implemented and accepted as a PoC. Future providers and production operational requirements below are intentionally separate from this release's acceptance. No hosted CI run, full WCAG conformance, external module-federation support or production capacity certification is claimed.

## Follow-up investigation

Record unresolved decisions, failures, additional findings and useful commands here throughout implementation. Never include credentials or raw session material.

### Decisions

- The initial deployable unit is one Worker plus D1, R2, static browser assets and a native Workers AI binding. Packages remain separate from this deployment unit. Effect layers bind the selected services; no plugin discovery or network calls happen at import time.
- Authenticated PoC users use secret-gated, one-time bootstrap and opaque signed sessions. Enterprise OIDC federation is an optional future provider and is not declared implemented by this distribution.
- Only Astro and Nunjucks are enabled. Next.js and Qwik require native build/activation and deployment adapters before registration. Browser composition currently uses explicit mount/update/unmount and per-instance state, rather than claiming an unimplemented module-federation remote loader.
- Localization is required for every configured tenant locale at release/compile boundaries. The default locales are English, Simplified Chinese and Japanese. Unsupported or incomplete localized definitions fail validation.
- All actual mutations share live authorization and transactional audit. Human and agent identities carry initiator, tenant, trace and operation identifiers. Agents cannot approve or publish using their delegated capabilities.
- Cloud resources have unique `pub-enterprise` identities. The stack now owns the explicit `/pub/` routes alongside workers.dev; existing API Explorer routes, DNS and resources remain outside this stack.

### Findings and unresolved work

- Wrangler AI has no local inference emulator. The launcher now sets `remote:true` and obtains the authorized Alchemy profile only in the Wrangler child environment. The profile works for model catalog lookup, real REST inference and deployed native Worker inference. The fresh local AI proxy still returns `InferenceUpstreamError`/network connection lost, mapped to typed HTTP 502 `MODEL_UNAVAILABLE`; an independent `getPlatformProxy` probe reproduces it even without inherited proxy variables. No fake local model is used for acceptance.
- Wrangler 4.151 requires `migrations_pattern` to include its configured relative migrations directory. The generated configuration now follows that rule.
- A fresh local runtime uses an isolated persistence directory because an earlier schema smoke test had created tables without recording a migration. Existing smoke-test state was preserved.
- The client calendar date can exceed the workerd/Cloudflare UTC compatibility date. Compatibility is pinned to a supported date in the SSOT rather than generated from the wall clock.
- Removing the complete `dist` directory during builds broke Wrangler's directory watch and left an older Worker serving despite reload messages. The build now replaces output files atomically while preserving the directory. HTTP journeys compare observed health identity to the exact build lock before proceeding. Earlier local native-AI diagnostics are explicitly distinguished from the fresh-build probe.
- Cloudflare weakens ETags when transforming transport encoding. Conditional requests now use semantic weak comparison and include the rendering runtime digest, rather than strict string equality against a strong tag.
- A content-only snapshot did not preserve renderer or browser-runtime behavior across platform updates. New snapshots seal a rendering attestation in their immutable canonical manifest. Native SSR runs during compilation; public delivery serves archived localized HTML and digest-addressed composer/style/favicon/theme assets. Tests replace the current renderer and asset catalog and still obtain identical old output. Legacy exploratory snapshots need a new composition before new approval/publication.
- The combined localized rendering bundle and each artifact are bounded to 256 KiB; large otherwise valid content can return `ARTIFACT_TOO_LARGE` (413) at compilation. Future larger-cell distributions need per-locale chunked artifacts or an explicit increased storage policy.
- Audit review found that the initial SQL uniqueness key could collide across initiating principals or suppress distinct denied attempts. The append-only `v0002-audit-identity.sql` migration is now applied. Native storage tests cover row/index preservation and injected-failure rollback. Cloud readback proved all 109 prior audit rows remained byte-for-byte identical through migration; the deployed baseline remains immutable.
- The deployed Worker/schema upgrade changed platform build identity from `9a005ad...` to `3b732724...`. All six published tenant/locale documents, their ETags and eight tenant-scoped asset URLs retained identical bytes and original runtime provenance. Conditional requests remained 304. Reapplying the exact stack produced no changes and zero resource updates. See `docs/evidence/cloud.ssg-continuity.json`.
- Independent clean-checkout installation and build reproduced all five exact output digests, including the Worker. Astro compiler filenames now use stable logical paths rather than absolute workspace paths. Authored `.generated.d.mts` declaration stubs belong in source; only compiled `.generated.mjs` outputs are ignored.
- Playwright did not inherit this host's HTTP proxy automatically and initially failed before application checks. Final cloud browser acceptance used an explicit proxy in a temporary launcher outside repository source; no runtime/build input changed. On similarly restricted hosts, supply the environment's transport proxy explicitly when launching the browser harness.
- CI workflow definition validates frozen installation, reproducible bundles, generated bindings, TypeScript and tests and uploads the built distribution. Its actual hosted CI run is not claimed; no repository remote/pipeline was configured in this task.
- A real cloud agent read-tool run passed, but a real write-tool request produced an input with unsupported fields and was correctly rejected before mutation. The old pseudo-JSON tool-union example was ambiguous. The planning contract now uses concrete valid JSON and permits one bounded correction attempt for invalid JSON/DTO shape within one total 30-second budget. Tests prove two model calls can lead to only one authorized mutation, persistent invalid plans lead to zero mutations, and forbidden/resource/provider or post-execution failures never replan. Native cloud write acceptance on build `e871fbcc...` now passes: an actual `create_cell` tool stored the requested three-locale notice in `alpha`, with exactly one delegated `cell.create` audit retaining the initiating human, run and trace. No release or publication was executed by that agent.
- The default Studio and model prompt target the three supported languages and current renderer set. Custom distributions with locale subsets, new locales or a different renderer set need their own end-to-end authoring acceptance; graph resolution alone does not prove UI compatibility.
- Durable production operation still needs a shared protected IaC state backend, backup/restore exercises, SSO provider, tenant administration, retention/export policy, capacity/load testing and support procedures. These are tracked work, not claims established by the PoC.

### Valuable next investigations

1. Extend the FC manifest/SDK from the three bounded built-in cell kinds to signed external framework artifacts, while keeping server fragments, browser modules and whole-route delegation distinct. A module-federation provider needs an actual remote loader, activation/assets contract, failure handling and compatibility tests.
2. Add native Next.js/Qwik adapters only after proving their output and hydration behavior; keep every framework implementation under `services/renderers`.
3. Exercise a second deployable distribution, including agent removal and renderer/locale subsets, so customization is proven at build, authoring, deployment and browser boundaries rather than only by dependency-graph tests.
4. Profile the public rendering read path under geographic/load variation. It currently verifies the sealed manifest, bundle and archived assets on each response. An immutable edge cache can reduce repeated storage reads while retaining tenant/bundle keys and validation on cache fill.
5. Add pagination to the bounded 200-record lists, an explicit per-tenant retention/export policy and resumable backup/restore. Define maximum supported bundle and model-context sizes from measured workloads.
6. Decide external plugin trust/signature policy, provider upgrade compatibility, cancellation/recovery for interrupted agent runs and the shared IaC state/lock backend before multi-operator deployments.
7. Specify whether withdrawing a reviewer's authority affects only future approvals/publications or also invalidates previously published rollback targets. The current rollback action checks the caller's current authority and the prior sealed artifact; it does not recreate old IAM grants. Add workload identity and signed CI release-ingestion providers before exposing automated publication beyond the current authenticated PoC control plane.


## Invite-only registration and passkeys — 2026-10-19

### Decisions

- Preserve `/api/login`, existing PBKDF2 password hashes, sessions and memberships. New users may choose an optional recovery password; a passkey-only account has a disabled password marker rather than a generated shared password.
- Use the maintained SimpleWebAuthn server/browser packages for native WebAuthn. Require user verification and a discoverable credential. Pin exact allowed origins in the versioned distribution; the RP ID is that selected origin's hostname.
- Invitation links expire after 48 hours, carry a 256-bit enrollment token in the URL fragment, and store only its hash in D1. The registration page removes the fragment immediately. GET/opening a link never grants access; explicit confirmation POST verifies email and atomically creates the identity, grants, session and audit evidence. Account creation and grants are single-use. If a passwordless setup is interrupted before any credential exists, the link can resume that same account until its original expiry; it cannot grant roles again or authenticate once a password/passkey exists.
- A human inviter needs current administrator access in every requested tenant. Issuance captures membership revisions and acceptance rechecks them transactionally; revoked or changed authority cannot grant access through an old invitation. The existing operator secret authorizes initial administrator invitations, including the requested grant for `me@zako.tv` in `alpha` and `beta`.
- Existing accounts are not overwritten or recovered through invitations. They retain password login and may enroll passkeys from a recent signed-in session. Account linking and email recovery need a separately authorized workflow.
- Use the already-onboarded `zako.tv` Email Sending domain and a native Cloudflare `EMAIL` binding restricted to `invites@zako.tv`. No DNS or inbound mail-routing changes are needed. Persist provider acceptance separately from email verification; provider acceptance does not establish inbox delivery.
- Registration challenges are bound to the current session; sign-in challenges are bound to a short-lived HttpOnly browser cookie. Both expire after five minutes and are consumed once. Credential counters, session creation and successful login audit commit together. Passkey changes require a sign-in within ten minutes; the final passkey cannot be removed from a passwordless account.
- Operator-only manual invitations support synthetic deployment validation without sending to nonexistent recipients. The requested real invitation used the deployed native email provider after the full flow passed. Its token was not consumed during tests.

### Validation and delivery

- [x] Native D1 and cryptographic WebAuthn tests, including replay, origin/RP, user verification, revocation, atomic grants and password compatibility.
- [x] Browser enrollment and passkey sign-in through an actual virtual authenticator, with localized/accessibility checks.
- [x] Deploy additive migration and configuration; verify existing password access and sealed publications.
- [x] Send the requested real invitation, record provider receipt and expiry, and leave it unconsumed for its recipient.

The final deployed source is `e828fe877580ca9ac18ab864e5a384faa6dd66900909f3ab682bf928403f7352`; configuration identity is `f02e5e68d05476e4c5b47a6117086628a15bef7da266c2e5d628d640305a81f1`. The additive migration `v0003-invitations-passkeys.sql` and native sender-restricted email binding were read back from the actual stack. The distribution now selects 15 components.

- TypeScript passed. The affected native D1, cryptographic WebAuthn, password compatibility and mail-adapter suites passed **29 tests / 113 assertions**. The broader service suite previously passed 108 tests before the two continuation tests and two mail-adapter tests were added; unchanged domain/rendering/storage evidence remains applicable.
- [Local browser](evidence/identity-local/report.json) and [deployed browser](evidence/identity-cloud/report.json) each passed **40 checks** on the final build, including native CTAP2 resident-key registration/login, user verification, interrupted-enrollment continuation, replay rejection, fixed tenant grants and the original password identity. Each ran four axe scans with zero violations or incomplete checks and recorded zero console/runtime errors. Desktop/mobile screenshots were visually reviewed.
- [Repeated builds](evidence/build.json) reproduced all five artifacts byte-for-byte. [Deployed resources](evidence/cloud.deployment.json) verified the Worker identity, `EMAIL` sender restriction, native bindings and all three migration records.
- [Publication continuity](evidence/identity-continuity.json) verified unchanged HTML, ETags, release/runtime provenance and conditional 304 responses for all six existing tenant/locale pages. The pre-update Worker recovery version is recorded there; this migration only adds identity tables and a nullable user field.
- The interrupted-enrollment finding was resolved before sending the real invitation. A continuation creates only a session for the existing credential-less account; it cannot duplicate grants, replace an existing password, outlive the invitation or work after the first passkey exists.

**Real invitation:** Cloudflare accepted the email to `me@zako.tv` from `invites@zako.tv` at **19 October 2026, 16:50:23 SGT**. It expires at **21 October 2026, 16:50:19 SGT** (`2026-10-21T08:50:19.798Z`). The subject is **Your FCMS Enterprise Studio invitation**. Provider message ID: `<3BATc2tnZqQr2AWEgLcEj1m0Yw0dqIzlbTgZ@zako.tv>`. The invitation remained unconsumed at the post-send readback; admin in `alpha` and `beta` is pending the recipient's email verification. [Send receipt](evidence/invitation.json) stores the status, expiry, intended grants and trace without the token.

Enrollment: open the email link in a passkey-capable browser, confirm your name, optionally set a recovery password of at least 16 characters, and choose **Verify email & create account**. Then name and create a passkey using the browser/device prompt. Subsequent visits use **Sign in with a passkey**; existing password access remains available.

### Remaining issues

- If passwordless enrollment is still incomplete when the original 48-hour link expires, administrator-assisted recovery is required; there is no automated account recovery endpoint. Finish adding a credential within the invitation lifetime.
- Passkeys are scoped to the current hostname. The custom-domain mount below preserves the original entry point; enrolling a separate key is required to use the new hostname. Passwordless cross-host account transfer remains a separate workflow.
- Password reset, email-address changes, recovery after loss of every passkey, and enterprise SSO are separate identity workflows. The optional recovery password or a second passkey is the current recovery route.
- Email acceptance and inbox delivery are distinct. A failed/uncertain send invalidates the pending link; inspect its recorded status before issuing a replacement. Provider delivery telemetry should be integrated before high-volume invitations.

## Custom-domain Worker routes — 2026-10-19

### Decisions

- Serve the same deployment at `https://zako.tv/pub/` and its original workers.dev address. Alchemy owns exactly `zako.tv/pub` and `zako.tv/pub/*`; `/pub` redirects to `/pub/`. Avoid `zako.tv/pub*`, which would also claim sibling paths such as `/public`. Existing API Explorer route ownership and apex DNS remain outside this stack.
- Keep Cloudflare routes and approved origin/base-path mounts in the versioned distribution. Match prefixes on path segments, use the longest configured mount, and retain root-hosted callers. Studio assets/history/navigation, logical HTTP RPC paths, previews, published URLs and newly issued invitation links all honor the active mount.
- Scope the new session cookie to `/pub/` and the short-lived WebAuthn binding cookie to `/pub/api/passkeys`. Keep the old root cookie contract on workers.dev. Origin checks use the actual origin, while tenant authorization and internal command paths use the normalized logical route. Persist the original external path in spans and denied-request audits.
- Preserve immutable releases and their archived assets. Verify the original snapshot/rendering bundle before applying delivery-only URL rewriting. The mounted HTML has a separate ETag; a root representation's tag must not produce 304 for the mounted representation. Root HTML, original release/runtime provenance and asset bytes remain unchanged.
- Add `https://zako.tv` to the exact identity origin allowlist. A new passkey uses RP ID `zako.tv`; an old workers.dev passkey remains tied to its original hostname. Existing passwords can sign in at both addresses. Do not redirect the old application, resend the real email, replace credentials or consume its invitation during deployment checks.

### Findings and follow-up

- The apex already had proxied DNS and the independent `zako.tv/api-explorer*` Worker route. No DNS provisioning was needed. Alchemy created two FCMS route identities and left the existing route identity, pattern and Worker owner intact. [Pre-deployment inventory](evidence/routes-before.json).
- Live browser testing exposed the zone's automatic Cloudflare Web Analytics beacon injection. It added a fifth script outside the archived publication and conflicted with the self-only CSP. FCMS now returns `Cache-Control: no-transform` on HTML, preserving its existing private/public cache semantics. This suppresses payload modification for these responses without weakening CSP or changing domain-wide analytics settings. [Cloudflare injection documentation](https://developers.cloudflare.com/web-analytics/get-started/).
- The numeric loopback address is not a valid browser WebAuthn relying-party domain. Use the already-approved `localhost:8787` origin for local passkey tests; no origin/RP checks were relaxed. The Studio browser harness also now waits for workspace loading to finish before filling the composition form, avoiding a test entering data into a form that is about to be replaced.
- Cloudflare route matching includes the query string. The exact `/pub` convenience route does not cover `/pub?query`; use `/pub/?query`, which is covered by `/pub/*`. Root canonicalization preserves a query whenever the request reaches the Worker. [Route matching behavior](https://developers.cloudflare.com/workers/configuration/routing/routes/).
- Cookie paths prevent routine cookie transmission to `/api-explorer/`, but applications on `https://zako.tv` share an origin and are not mutually hostile security boundaries. Untrusted third-party applications/plugins need separate origins or an explicit sandbox design. Passkeys are hostname-scoped, not path-scoped.
- A passwordless account holding only an old-host passkey must continue using the old address. Cross-host credential transfer, account recovery and SSO remain separate identity work; no unsigned account linking or automatic credential migration was introduced. New invitations sent from the custom-domain app enroll directly there. The previously requested email keeps its original link and expiry.

### Deployment and acceptance

The live [custom-domain Studio](https://zako.tv/pub/) and [alpha publication](https://zako.tv/pub/sites/alpha/en) serve source `5e0e4d95b3acaac206bd643ddedfd0db3429c3b1cc141fd8830ee3df14cc989a`, configuration `f2e37ff74e7f9007ea76d8b7c735841ccce2b5ef85b7d44bf913622e02c6a882`. [Deployment readback](evidence/cloud.deployment.json) verifies both application mounts, the two actual route identities, native resource bindings, existing migration records and retention. No schema or secret change was needed.

- TypeScript passed. The affected mount, HTTP transport, native D1 identity/passkey/password and mail tests passed **38 tests / 165 assertions**. Two frozen-input builds reproduced all five output artifacts. [Build evidence](evidence/build.json).
- [Local identity](evidence/routes-local-identity/report.json) passed **46 checks** and [local Studio/public browser](evidence/routes-local-browser/browser-report.json) passed **41 checks** on the mount implementation before the final HTML header change. Each had four clean axe scans and no browser errors. The final `no-transform` headers were separately checked on local Studio, registration and public HTML.
- On the final deployed build, [identity acceptance](evidence/routes-cloud-identity/report.json) passed **46 checks**, including synthetic invitation verification/continuation, exact admin grants in both tenants, native CTAP2 enrollment/login with RP ID `zako.tv`, replay rejection, cookie scopes and non-transmission to `/api-explorer/`, original password access and denied cross-tenant access. No real email was sent during these checks.
- [Deployed Studio/public acceptance](evidence/routes-cloud-browser/browser-report.json) passed **41 checks**: author/edit/release, compose repeated instances with independently selected Astro/Nunjucks fragments, compile localized previews, render archived assets, keyboard counters with isolated state, lifecycle update/unmount/remount, and mobile/localized layouts. Both final browser journeys recorded four axe scans each with zero violations/incomplete checks and zero console/runtime errors. Desktop/mobile renders were inspected.
- [Route and continuity evidence](evidence/routes-cloud.json) confirms HTTPS and `/pub` canonical redirects (308), `/pub/?query` delivery, registration's no-referrer policy, both route owners, unchanged API Explorer identity/pattern/owner and HTTP 200, and unchanged apex DNS metadata. All six original tenant/locale pages retain their exact bytes, ETags and archived provenance; root and mounted conditional requests return 304 for their own representation. A root ETag returns 200 on the mount. Eight distinct archived assets retain identical bytes and immutable caching through both addresses. Mounted tenant spans and denied-request audits were read back from D1.
- The real invitation `e027da17-b99b-4ff7-9160-e2df06ba71de` remained unconsumed and unrevoked after deployment. Its email-provider acceptance and expiry remain unchanged: **21 October 2026, 16:50:19 SGT**. The existing email link still opens the original host; no replacement was sent.

The pre-route recovery Worker version is `526285cb-5a7c-435e-b112-cc40fcc9cb00`; it serves the original workers.dev contract, not the new prefix. If recovery is needed, roll back to that version and use the original address, then reconcile route/runtime configuration through Alchemy before restoring custom-path traffic. The original `/api/health` remains an independent health-check entry point. Preserve protected Alchemy state and the unchanged database/artifacts; rolling back this routing change must not restore historical IAM grants.
