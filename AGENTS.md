# Global instructions

Limit the amount of comments you put in the code to a strict minimum. You should almost never add comments, except sometimes on non-trivial code, function definitions if the arguments aren't self-explanatory, and class definitions and their members.

Do not remove existing comments unless they are directly related to what you are changing.

## Code Style

- Our style guide forbids the use of emoji.

## Git Commit Rules

- Format: `<type>(<scope>): <imperative summary>` (max 72 chars, lowercase, no period).
- Types: `feat`, `fix`, `refactor`, `perf`, `style`, `test`, `build`, `ci`, `chore`, `docs`.
- Scopes: `edge`, `ssr`, `shell`, `state`, `ui`, `theme`, `sdk`, `i18n`, `iam`, `tenant`, `cms`, `flow`, `audit`, `db`, `build`, `ci`.
- Atomicity: Stage by logical change (`git add <paths>`), never blind `git add .`. Separate refactors, formatting, and features into distinct commits.
- Message Focus: State _what system behavior changed_, never narrate file diffs ("update X.ts"). Add a concise body explaining _why_ only for non-obvious changes. Append `!` for breaking contract/schema changes.

## NPM scope

This project is scoped under `@zako.tv`.

## Astro Guidance

Before editing any Astro application, read `docs/agents/astro.md`.
