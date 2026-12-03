# Pub architecture atlas

An Astro/Starlight documentation site with an interactive Three.js architecture explorer.

## Develop

From the repository root, run `bun install`, then `bun website.dev --background`.
From this directory, use `bun run dev --background`. Manage the background server with `bun run dev status`, `bun run dev logs`, and `bun run dev stop`.

Build with `bun run build`; inspect the static output with `bun run preview`.

## Architecture content

- `src/data/architecture.ts` owns the six layers, five lenses, thirty intersection contracts and illustrative journeys.
- `src/data/sculpture-model.ts` maps each responsibility to its symbol and concise explanation.
- `src/data/exhibit-motion.ts` owns the six causal demonstrations, phase readouts, continuous motion envelopes and planned part inventory.
- `src/pages/index.astro` and `src/styles/world.css` define the borderless canvas and progressive disclosure.
- `src/scripts/world.ts` manages direct selection, perspectives, theme, the shared motion clock and accessible interaction.
- `src/data/aspect-flows.ts` owns the five example entities, their route types and field snapshots.
- `src/data/entity-model.ts` owns immutable example records, their relationships, and the input/output identities of each operation. These are illustrative fixtures, not a deployed database schema.
- `src/scripts/flow-scene.ts` renders physical example entities, mounted work contacts and distinct side-channel collaborators. Fields change at the visible operation beat; persistence completes only at the storage contact.
- `src/scripts/sculptures.ts` builds the six sculptural objects and their local demonstrations.
- `src/content/docs/architecture/model.mdx` renders its layer and lens reference from the same data.
- `src/content/docs/architecture/contracts.md` records composition and source-of-truth boundaries.

The model is a conceptual responsibility map. It is not a production topology or live service inventory. The earlier blueprint and IAM/PIP drafts are preserved as design history and have unresolved terminology conflicts.

## Explore

Drag to turn and scroll to move closer. Hover or focus an object to discover its name. Select it to watch its own causal demonstration. The current phase and result appear directly beside the object. Use number keys 1–6 to select objects, arrow keys to step, Space to pause the scene, and Escape to return to the whole. Choose a perspective for an animated example entity with changing fields and explicit routes. The header pause control freezes the whole scene. Step directly through each entity story; selecting a relevant object moves to its operation without opening an inspector. Selected layers and perspectives are encoded in the URL.

The model pauses while offscreen and honors reduced motion with completed, useful still poses. An idle demonstration tours the six objects; selecting one takes over immediately. When WebGL is unavailable, the same responsibilities remain accessible through a symbol view; `/?view=symbols` explicitly selects it.

Run `bun scripts/check-exhibit-motion.ts` for causal sequencing and phase/wrap continuity. Run `bun scripts/check-flow-scene.ts` for shared snapshot beats, declared contact planes, pause determinism, cached texture updates and reduced-motion output. These are model/contact checks, not a complete solid-intersection or rendered-pixel audit.

Run `bun scripts/check-aspect-flows.ts` to validate route endpoints and cross-step locale, trace-parent, approval-revision, tenant-scope and discovery/data-plane invariants.

Run `bun scripts/check-entity-model.ts` to validate record identity, typed references, relationship cardinalities and operation inputs/outputs. Tenant and GetPage examples read records; only the explicit publication commit writes a new revision and audit evidence. Trace export is asynchronous across emitters; story order does not impose global completion order.

Run `bun scripts/check-sculptures.ts` to check finite bounds and inter-layer clearance across all local action poses, focused states and both palettes. This is a conservative bounding-volume check, rather than an audit of every contact within a sculpture.

Run `bun scripts/check-sculpture-contacts.ts` for sampled triangle contacts at the door and interlocking pieces, mounted hinges, retained cache originals and resting entity ports.

## Hosting

`.openai/hosting.json` identifies the private Sites project and declares `dist` as its static output. Publish a source snapshot and its matching build through the Sites workflow.
