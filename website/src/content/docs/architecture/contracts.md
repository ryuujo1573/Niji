---
title: Composition contracts
description: Document ownership, Front Cell composition, immutable releases and configuration authority.
---

## One page, one document owner

Astro, Next.js and legacy Nunjucks can each own a complete page. The route binding chooses the owner. That owner controls the document, response status, metadata, canonical URLs and page composition.

A **Front Cell** is a composable frontend fragment. An organizational unit owns people or resources; it is a different entity. Historical drafts in this repository used both meanings. This atlas adopts the fragment meaning from the later FCMS design discussion.

## Three composition boundaries

| Boundary | Contract | Acceptance evidence |
| --- | --- | --- |
| Browser module | Versioned manifest, shared dependency policy, mount/update/unmount lifecycle, state and style isolation | Mount, update, unmount, error isolation and compatibility in the owning shell |
| Server fragment | HTML and asset contract, request context, deadlines, escaping and error behavior | Correct final HTML, assets, status, cache behavior and cancellation through the actual renderer path |
| Whole-page delegation | Route ownership, URL policy, session continuity and navigation behavior | The intended owner responds to the exact route and preserves the declared entry context |

An Astro island is not automatically a remote frontend protocol. A Next.js component is not automatically consumable by an unrelated document owner. Each cross-application integration needs a defined compatibility and lifecycle contract.

## A composition snapshot

An illustrative page composition references:

1. The route and its document owner.
2. The renderer engine and compatible ABI.
3. Immutable Front Cell releases and their artifact digests.
4. Slot bindings and required client dependencies.
5. Locale/catalog versions and tenant-scoped configuration.
6. Policy and approval obligations for changes to the composition.

Resolve one consistent snapshot for a request or release. Do not silently mix mutable manifests and incompatible assets during rollout.

## Distinct sources of truth

| Record | Authority |
| --- | --- |
| Desired composition and infrastructure declarations | Reviewed configuration |
| Built artifacts and release lock | Build and release pipeline |
| Environment-specific service and storage bindings | Deployment configuration |
| Current authorization and membership | Identity and policy authorities |
| Published content and translations | Content and localization workflows |
| Credentials and secrets | Secret manager |
| Observed health and telemetry | Runtime evidence |

A schema can validate structure. Real integration must also establish reference existence, artifact compatibility, authorization, tenant scope, cache safety, lifecycle behavior and rollback correctness.

## Design status

These contracts describe a proposed architecture. The interactive atlas is a working visualization built on this repository's Astro/Starlight site. It does not deploy the business services, identity system, discovery cluster or renderer integrations it illustrates.

[Return to the interactive atlas](/)
