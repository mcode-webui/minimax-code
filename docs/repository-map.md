# Repository map

Where the code is, what each part is for, and which way the dependencies run — the entry point, not the
whole picture. [`../AGENTS.md`](../AGENTS.md) links here, [`README.md`](README.md) is the other entry point for a
reader who knows the question but not the page, and every package that has its own guide links back to
this page from that guide. Read a row here, then the page it names: [the full picture](repository-map-detail.md)
keeps what you read once — every package and its size, the dependency direction, the vendored source,
the rules that must not break, and how the numbers were measured.

## Where to start

| You want to | Read |
| --- | --- |
| Understand the system in one sitting | [The full picture](repository-map-detail.md): when you need package sizes, the dependency direction, or the vendored source |
| Know which document owns a question | *How the documents are layered* and *Three flows*, below: when you are about to write a page and need to know which level owns it |
| Change the CLI or the terminal UI | [`../packages/tui/AGENTS.md`](../packages/tui/AGENTS.md): when you are about to change anything under `packages/tui`, including the retained engine fork |
| Change the browser client | [`../packages/webui/AGENTS.md`](../packages/webui/AGENTS.md): when you are about to change anything under `packages/webui` |
| Change the host the products call | [`../packages/local-runtime-v2/AGENTS.md`](../packages/local-runtime-v2/AGENTS.md): when you are touching a service, the client contract, or the V2 data layout |
| Change the agent-host kernel (a Turn, compaction, the engine) | [`../packages/harness/AGENTS.md`](../packages/harness/AGENTS.md): when you are touching the turn pipeline, capability preparation, the tool catalog, events or compaction |
| Change host facilities below the harness | [`../packages/local-runtime/AGENTS.md`](../packages/local-runtime/AGENTS.md): when you are touching sessions, stores, turns, tools, permissions, skills, channels or schedules |
| Check what a term means before inventing one | [`../CONTEXT.md`](../CONTEXT.md): when a concept may already have a definition — the glossary is the one place a term is defined |
| Know what may be published, and how source sync works | [Source synchronization](release/source-sync.md): when you are preparing a release, a source update, or any change under `release/`; [`../CONTRIBUTING.md`](../CONTRIBUTING.md): when you need the requirements a contribution is reviewed against |

## How the documents are layered

A document sits at one altitude, and a higher altitude constrains every altitude below it. The rule
that keeps six levels from becoming six copies of the same paragraph: **a document points at the level
above it and does not restate it**, and a higher level does not explain the level below. The test for a
new document is therefore not *is this useful* — it usually is — but *which level now has two owners*.

**What counts as a restatement.** A sentence that names a rule another page owns is not a restatement
when it points at that page: a warning has to be readable where it applies. A second full statement of
the rule, or a restatement with no link, is what this refuses. Content decides it, so review decides
it — no script tells a reminder from a copy.

| Altitude | Answers | Where it lives, and when to read it |
| --- | --- | --- |
| Principles | What this repository refuses to do, whatever the pressure | No standalone file. The refusals sit in [`../AGENTS.md`](../AGENTS.md) under *Boundaries* — read them before a change that could publish, log or remove something. Each one either names the script or gate that enforces it, or says *Review* where no gate can; a `PRINCIPLES.md` here would be a second copy of that list with no enforcer of its own |
| Decisions | Why a thing is the way it is: the date the record was written, the alternative that lost, and the date a superseded part stopped applying | `packages/*/docs/adr/`, numbered per package — read one when you are about to re-litigate a settled choice. [`packages/webui/docs/adr/`](../packages/webui/docs/adr/) is the long series; the other three were written alongside the package maps in this pass |
| Behaviour | What the product does, seen from outside | [TUI capability coverage](product/tui-capabilities.md) and [Telemetry](product/telemetry.md) — read them when the question is what the product does, not where the code is. [`packages/webui/docs/verification/coverage-review.md`](../packages/webui/docs/verification/coverage-review.md) and `packages/webui/docs/client/` cover the browser client. Partial: the gap is named in [the full picture](repository-map-detail.md#notes-on-the-layering) rather than filled |
| Structure | Where the code is, and which edges between parts are legal | This page; [Source boundaries](contribute/source-boundaries.md) — read it when you need the layer rules in prose; `packages/{harness,local-runtime,local-runtime-v2,tui}/docs/architecture/` (`design.md`, `module-map.md`, `boundaries.md`) — read them before a structural change in that package; `packages/webui/docs/architecture/` |
| Convention | How a change here is made | [`../AGENTS.md`](../AGENTS.md) and `packages/*/AGENTS.md` — read the one for the tree you are changing before your first commit; `.agents/skills/` for the contributor workflows |
| Code | Everything else | — |

## Three flows through the same repository

Every question about this repository belongs to one of three flows, and each flow has a written entry
point rather than a person to ask:

| Flow | The question it answers | Entry point |
| --- | --- | --- |
| Behaviour | What does the product do, for whom, and where does it stop? | [TUI capability coverage](product/tui-capabilities.md): when the answer must come from a product page rather than source; [`packages/webui/docs/README.md`](../packages/webui/docs/README.md) and `packages/webui/docs/verification/` for the browser client |
| Decision | Why is it this way, and what was rejected? | `packages/<package>/docs/adr/`: when the question starts with *why*, and the answer should be dated and argued |
| Structure | Where is the code, and what may it reach? | This page, then that package under `docs/architecture/`: when the question is *where* or *may this import that* |

Not every question lands cleanly in one flow — "why is the terminal engine a fork" is both a decision
and a structural statement — and that is fine. The flows are useful because a reader who has only a
question knows which document to open first, instead of grepping the repository for a directory name.

| You are asking | Read |
| --- | --- |
| Why does V2 wrap V1 instead of replacing it? | [V2 wraps the V1 host and owns the V2 data layout](../packages/local-runtime-v2/docs/adr/0001-v2-wraps-the-v1-host-and-owns-the-v2-data-layout.md): when you are about to merge the two hosts, or need the option that lost |
| Why is the terminal engine a retained fork rather than the upstream package? | [The terminal engine is a retained Pi fork](../packages/tui/docs/adr/0001-the-terminal-engine-is-a-retained-pi-fork.md): when you are about to drop the fork or re-import the engine |
| Where does session state live, and what survives a crash? | [Session state is a ledger plus a SQLite projection](../packages/local-runtime/docs/adr/0001-session-state-is-a-ledger-plus-a-sqlite-projection.md): when you are about to write a store directly, or reason about recovery |
| I am adding a capability: which package owns it, and what may it import? | [The full picture](repository-map-detail.md#which-way-the-dependencies-run): when you are choosing a home for new code, then `boundaries.md` in the owning package |
| Will this break an ACP client, a CLI flag or an export subpath? | [`../packages/tui/docs/architecture/boundaries.md`](../packages/tui/docs/architecture/boundaries.md): when the change touches a published surface, then that package under `docs/architecture/` |
| Why is this panel laid out and animated this way? | [`packages/webui/docs/adr/`](../packages/webui/docs/adr/): when the layout looks arbitrary, then `packages/webui/docs/client/` |
| What does this command do when the account is signed out? | [TUI capability coverage](product/tui-capabilities.md): when behaviour depends on account or network state |
| Was this path ever exercised against a real service? | [Verification records](history/verification.md): when you need the historical record; `packages/webui/docs/verification/` for the gates that run now |

The behaviour flow is the only one whose entry point is a set of documents rather than a single one.
*How the documents are layered* above says where that gap is, and why it was not papered over.

## Where the documentation is

| Where | What it holds, and when to read it |
| --- | --- |
| [`README.md`](README.md) | The index of every page under `docs/`: when you know the question and not the page |
| [`product/`](product/) | What the product does and how to use or extend it: when you are using or extending MCode rather than changing this tree |
| [`contribute/`](contribute/) | How to change the code, run its gates, and take part: when you are changing code, or joining the project |
| [`release/`](release/) | How an artifact is published, authorized, synchronized and maintained: when you are releasing, or moving the publication boundary |
| [`history/`](history/) | What was true at a date, frozen and dated: when you are reconstructing why, not looking for instructions |
| `packages/*/AGENTS.md` | The rules for changing that package: read the one for the tree you are touching, before your first edit there |
| `packages/{harness,local-runtime,local-runtime-v2,tui}/docs/architecture/` | `design.md` (what it is), `module-map.md` (where code lives), `boundaries.md` (which edges are legal): when you need the design, the location, or the legal imports of one package |
| `packages/*/docs/adr/` | Decisions with a date, a reason and the alternative that lost: when the question starts with *why* |
| [`../AGENTS.md`](../AGENTS.md) | The rules for changing this repository — layout, branches, generated files, gates, boundaries: read it before your first change, and again whenever this section names a gate |
| [`packages/webui/docs/`](../packages/webui/docs/) | The largest documentation set here — architecture, client, runtime, ADRs: when the change is in the browser client, start at its [`README.md`](../packages/webui/docs/README.md) |
| [`../CONTEXT.md`](../CONTEXT.md) | The repository glossary: before you name a concept, so the definition is reused rather than duplicated |

A package without an `AGENTS.md` is documented by its `README`, its source and this page. It does not
have a module map, and `pnpm check:module-map` does not claim one.

## The rest of the map

[The full picture](repository-map-detail.md) carries the sections that answer a question once rather
than open one: the twenty-one packages and their measured size, which way the dependencies run and the
three rules that follow, the vendored source, the consequences and the two gaps of the layering, what
must not break, the table that says how each claim stays true, and the commands the numbers came from.
