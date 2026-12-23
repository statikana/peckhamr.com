# Magic Engine Reference Documentation (`src/lib/magic/docs/`)

Canonical reference documentation for the TypeScript Magic: The Gathering engine in `src/lib/magic/` (`COMPILER_VERSION = 46`).

| Document | Purpose |
| :--- | :--- |
| [`ENGINE_INVARIANTS.md`](./ENGINE_INVARIANTS.md) | **Non-negotiable architectural and rules invariants.** Covers the IR wall (`oracleTextRead = 0`, `cardNameComparison = 0`, `directZoneMutation = 0`, rename invariance), evaluated characteristics (`CR 613`), the single zone-change funnel (`CR 400.7`), simultaneity/LKI (`CR 603.10a, 704.8`), priority/APNAP (`CR 101.4, 500–514`), the 6-kind choice protocol, determinism (`rngState` + `nextUid`), and all 10 architecture ratchets. |
| [`ENGINE_ARCHITECTURE_PLAN.md`](./ENGINE_ARCHITECTURE_PLAN.md) | **Master architecture plan.** Defines the `compiler/` → `ir.ts` → `runtime/` architecture (§2), project decisions, invariants/ratchets (§1), the coverage loop, and testing strategy. Code comments citing "plan section 2.x" refer to this file. |
| [`COVERAGE.md`](./COVERAGE.md) | **Generated card compiler coverage report** (`COMPILER_VERSION = 46`): precon decks (`2,188/2,188` across `41` `PRECON_DECKS`, `100.0%`), full Scryfall corpus (`25,417/35,062`, `72.5%`; `76.6%` ignoring statics; `0` errors), unsupported reasons, and top unparsed templates. Regenerate with `node scripts/magic-coverage.ts /home/ryan/data/scryfall/oracle-cards.jsonl.gz --out src/lib/magic/docs/COVERAGE.md`. |

*(Historical phase logs, superseded rules audits, and completed Track/Wave specs were pruned in favor of git history.)*

## Game table UI

- `table/` is the game table (`GameTable.svelte`). `table/tableController.svelte.ts` holds all UI state and is the only place that calls the engine; the components just draw it.
- `table/*.ts` (turn button, focus, layout, combat aiming, arrows, prompts, text) is plain logic, tested in `table/table.test.ts`.
- `smartPass.ts` decides when a player's priority is passed for them. Full Control turns it off.
- `ui/ArenaTable.svelte` and its dialogs are the classic table, still reachable from the table menu. Remove them once the new table has proven itself, but keep the `ui/*.ts` logic the new table imports.
