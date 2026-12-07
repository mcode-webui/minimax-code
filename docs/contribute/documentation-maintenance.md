# Maintaining the documentation

This is the loop for the documentation itself: when a change needs a page, whether the fact goes into a
new page or the one that already owns it, which directory holds it, how it is written and linked, what is
registered after it exists, and how it retires. It does not list pages — [../README.md](../README.md) is the
index of every page under `docs/` and [../repository-map.md](../repository-map.md) says which level owns a
question. Read this page when the change you are making is to a page rather than to code.

A maintenance rule earns its place here only by naming the file, script or check it acts on. That is why
each section below ends in a path, not in a principle.

## When a change needs a page

A page is written when a fact it owns changed — not when a commit was made, and not because a change feels
large. The repository keeps one copy of each fact, so the question is never *should this be documented*; it
is *which page now says something false*.

**Write, in the same change as the code:**

- **A published surface moved**: a CLI flag, a subpath in a package's `exports`, an ACP message, a plugin
  manifest field, a gate name in `package.json`. Readers discover these from prose, and `check:source` does
  not know what they mean.
- **A gate, a generated file, or the publication boundary changed**: which script runs, what it proves, what
  may be published. This lands in [../../AGENTS.md](../../AGENTS.md) or
  [../release/publication-authorization.md](../release/publication-authorization.md), not in a new page.
- **A decision was made that someone will try to reverse**: write an ADR (see *Which level, and which
  directory*). A decision nobody will re-litigate is a sentence in the page that owns the behaviour.
- **A term now means something narrower**: edit [../../CONTEXT.md](../../CONTEXT.md). Defining it in the page
  is the second copy that drifts.
- **A page now states something false**: fix that page. A correction that arrives three releases later is a
  page that was wrong while it was being trusted.

**Do not write:**

- A refactor whose observable behaviour is identical, a rename internal to a module, a type-only change: no
  page describes what the code did not promise.
- A test added, renamed or moved: a test carries its own claim, and
  [../../test/vitest-suites.json](../../test/vitest-suites.json) is the registration, not prose.
- A version bump, unless the *baseline* moved:
  [../release/open-source-status.md](../release/open-source-status.md) is the only page that states the
  version, deliberately, so that one edit covers every release.
- A fix that restores what a page already says. The page was right; the code was not.

The failure this guards against is not a missing page. It is a page that still reads true and no longer is.

## A new page, or the page that already owns the fact

Ask who owns the fact today, then act on the answer:

| Today | Do |
| --- | --- |
| One page owns it | Edit that page. A second page beside it is a second owner from the day it is written |
| Two pages claim it | Ownership is the change: pick the page whose altitude owns the fact, move the sentence there, leave a link |
| No page owns it | Write one, subject to the four tests below |
| The fact is a *definition* | [../../CONTEXT.md](../../CONTEXT.md), not a page |
| The fact is *why*, not *what* | An ADR, not a page |

**A new page is warranted when one of these holds**, and not otherwise:

1. **The reader arrives with a different question.** [../README.md](../README.md) groups pages by the
   question a reader arrives with, because a page's subject tells you less than the fact that you came to use the product, to
   change the code, or to ship it. A page whose reader is not the reader of the page you would otherwise
   edit belongs apart from it.
2. **The fact sits at a different altitude.** The map's test for a new document is not *is this useful* — it
   usually is — but *which level now has two owners*. A section that explains *why* belongs in the decision
   level; adding it to the structure page gives that level a second owner.
3. **The page would carry two lifetimes.** One half true at a date and frozen, the other still changing, is
   two pages, and the frozen half goes to `docs/history/`.
4. **Nothing exists on the subject.** Then the new page goes into an existing directory (*Which level, and
   which directory*) — a new *directory* needs a second document, not a first one. `docs/` has four:
   `product/`, `contribute/`, `release/`, `history/`.

Three of the four tests are about the second copy, which is the only documentation defect that compounds:
one wrong page is fixed once, and two pages that disagree are fixed every time someone reads the wrong one.

## Which level, and which directory

The six altitudes are defined, with when to read each one, in [../repository-map.md](../repository-map.md).
This is where each one physically lives:

| Altitude | Where the page lives | File |
| --- | --- | --- |
| Principles | No file of its own | Root [AGENTS.md](../../AGENTS.md), *Boundaries* |
| Decisions | `packages/<package>/docs/adr/` | `NNNN-<the-decision-as-a-sentence>.md` |
| Behaviour | `docs/product/` | `docs/product/<subject>.md` |
| Structure, the repository | `docs/` root | [../repository-map.md](../repository-map.md) (index) and [../repository-map-detail.md](../repository-map-detail.md) (full picture) |
| Structure, one package | `packages/<package>/docs/architecture/` | `design.md`, `module-map.md`, `boundaries.md` |
| Structure, the layers in prose | `docs/contribute/` | [source-boundaries.md](source-boundaries.md) |
| Convention | Root AGENTS.md, `packages/*/AGENTS.md`, `docs/contribute/`, `docs/release/`, `.agents/skills/` | The guide for the tree the change is in |
| History | `docs/history/` | `<yyyy-mm-dd>-<slug>.md` |
| Runtime resources | Not documentation | `packages/*/assets/` — see the last rule below |

Rules that follow from the table, each with the reason it is not negotiable:

- **There is no repository-level ADR directory, and adding one is not the fix.** A decision that spans
  packages is recorded in the package that owns the constraint, and the other packages link to it. A
  `docs/adr/` would be a fifth ADR series beside the four package ones.
- **Number ADRs per package, four digits, above the highest number already in that directory.** A number is
  never reused, so the series reads as a history rather than as a set.
- **`docs/history/` is the only place a page may be frozen.** Every page there opens with the date it
  described and the sentence saying what it was and when it stopped applying
  ([../history/verification.md](../history/verification.md) is the pattern). `product/`, `contribute/` and
  `release/` hold what is true now, so a stale page there is edited, not dated.
- **A page under `packages/*/assets/` is product content, not contributor documentation.** It ships as-is,
  some of it quotes upstream packages with links that only resolve inside them, and `check:doc-links` skips
  those prefixes for that reason. Changing one is a runtime-content change.
- **A page in Chinese is a recorded exception, not a choice.**
  [../../packages/tui/docs/theme-config.md](../../packages/tui/docs/theme-config.md) and
  `packages/local-runtime-v2/docs/project-mcp.md` are listed in
  [Documentation language](../../CONTRIBUTING.md#documentation-language) because their readers reach them
  from Chinese product surfaces; a new exception belongs in that paragraph, in the change that adds the file.

## How a page is written and linked

**Shape.** One H1 — the title, unnumbered. H2 for each section, H3 only where a section has parts a reader
would link to. A page that needs a fourth level is two pages, or one page with a section nobody needed to
link into.

**Links.** Every repository path is a relative link with its `.md` extension, resolved from the file that
contains it, so a page that moves to another directory breaks its own paths and the gate says so. Absolute
URLs are for targets outside this repository. Site-root paths (`/docs/...`) are not repository paths: the
gate skips them, so a link written that way passes the check and opens nothing in the tree.

**An anchor is a heading, and the gate checks that a link's `#fragment` names one.**
[../../scripts/check-doc-links.mjs](../../scripts/check-doc-links.mjs) resolves the path, then matches the
`#fragment` against the headings in the file it points at, by GitHub's rule: lowercase, punctuation
dropped, spaces to hyphens, a repeated heading numbered `-1`, `-2`, and a comparison that ignores case. A
link to `repository-map.md#what-this-repository-is` therefore fails as soon as that heading moves to
another page, and the failure names every inbound link the move broke. When you want that list before the
rename instead of after it, the same links are one command away:

```bash
grep -rn --include='*.md' -F 'repository-map.md#' . | grep -v node_modules
```

An anchor written by hand (`id="..."`) is not a heading and the gate does not see it. No page here has
one, so a heading is the only anchor form in this distribution and there is no second form to keep in step.
Link into a page's top when the section is not the point; link into a heading only when you are prepared to
keep that heading where it is.

**One fact, one owner.** When two pages disagree, the page that owns the fact wins and the other points at
it (see *Conventions that apply to every page here* in [../README.md](../README.md)). The maintenance action when
you find a second copy is therefore not to correct it — a corrected copy is a copy that drifts again — but to
delete it and leave the link.

**A page states its limits in prose, not in a header.** There is no `status:`, `source:` or front-matter
block on a page in this repository. A frozen page carries its date in its first sentence under `history/`,
and a page that records evidence says which parts were not run. A header field is a second owner of the same
fact with no gate behind it.

**The reader has already read other pages.** Point at the level above rather than restating it: a sentence
that names a rule another page owns is a reminder when it links to that page — a warning has to be readable
where it applies — and a restatement when it does not. No script tells the two apart, so review does.

## What to register after a page exists

A page is finished when the two readers who find pages by index can reach it and the inventory knows it
exists. These are the files, and the condition for touching each one:

| File | Register when | The change |
| --- | --- | --- |
| [../README.md](../README.md) | Every page under `docs/` | One row in its domain table, naming the question the page answers |
| [../repository-map.md](../repository-map.md) | The page becomes the entry point for a question | A row in *Where to start* or *You are asking*. The map points at directories otherwise, so there is no row per page |
| [../repository-map-detail.md](../repository-map-detail.md) | A claim it owns changed | Package size, dependency direction, a measured number, what must not break |
| [../../CONTEXT.md](../../CONTEXT.md) | A term is new, narrowed or renamed | The definition, in the one place a term is defined |
| [../../AGENTS.md](../../AGENTS.md) and `packages/*/AGENTS.md` | How code is changed changed | A gate, a generated file, a branch rule, a boundary |
| [../../.agents/skills/](../../.agents/skills/) | A contributor workflow changed | The skill, beside the source of truth it describes |
| [../../test/vitest-suites.json](../../test/vitest-suites.json) | A test file was added | The group whose gate runs it |
| `packages/<package>/docs/architecture/module-map.md` | A source directory was added or moved | A row, then `pnpm check:module-map` |
| [webui-ci.md](webui-ci.md) | A workflow was activated or archived | Which workflows run, and what a green run proves |
| [../release/open-source-status.md](../release/open-source-status.md) | The version baseline moved | The version and the date the evidence was gathered |
| [../release/maintainers.md](../release/maintainers.md) | Who reviews what changed | Ownership, labels, where a report goes |
| [../../release/public-source.json](../../release/public-source.json) | **Every** added, renamed or deleted file | `node scripts/source-inventory.mjs --write` — never by hand |

The inventory is the one registration that is never skipped and never hand-edited. It is generated, and
`pnpm check:source` reports a difference as `Source inventory changed; review before updating` with the two
lists. Recording a file does not make it publishable, so review the added path for internal hosts,
credentials, private protocols and third-party licensing *before* regenerating, as
[../../AGENTS.md](../../AGENTS.md) *Generated files* requires.

## Retiring, merging, and the checks before you finish

**A page retires when the fact it owns stops existing, not when the page feels old.** Four cases, and only
one of them deletes a file:

| Case | Action |
| --- | --- |
| The capability is gone | Delete the page in the change that removes the capability. Removing a capability so that a check passes is not a reason, and *Boundaries* in [../../AGENTS.md](../../AGENTS.md) refuses it explicitly |
| A second page now owns the fact | Delete the copy and leave a link. If the survivor has no gate behind it, say so in the commit message |
| The page was true at a date | Move it to `docs/history/`, rename to `<yyyy-mm-dd>-<slug>.md`, open with the date and the sentence that says when it stopped applying. Never delete it — the evidence cannot be reconstructed from the code |
| An ADR is partly superseded | Mark it in place: a line at the top naming the part that no longer applies and what replaced it. Neither delete nor move. [../../packages/webui/docs/adr/0007-additive-changes-that-keep-upstream-synchronization-viable.md](../../packages/webui/docs/adr/0007-additive-changes-that-keep-upstream-synchronization-viable.md) is the precedent |

**Deleting a page has four parts, three of which fail a check if skipped:** remove its row from
[../README.md](../README.md) and any row in [../repository-map.md](../repository-map.md) that named it as an
entry point; remove any module-map row that named it; regenerate the inventory; then run the link gate, which now
fails on every page that linked to it.

**Checks before you finish**, and the boundary of what each one proves:

| Command | Proves | Does not prove |
| --- | --- | --- |
| `node scripts/check-doc-links.mjs` | Every relative path in every Markdown file resolves, and every `#fragment` names a heading in the file it points at | That the heading is the right place to link to, or that a sentence is true |
| `node scripts/check-module-map.mjs` | Every path a module map names exists, and every source directory under a declared root is named or covered by an aggregate declared in [../../scripts/lib/module-map-scopes.mjs](../../scripts/lib/module-map-scopes.mjs) | That a row's prose still describes what it names |
| `pnpm check:source` | The inventory matches the tree and the publication rules | That a recorded file is suitable for publication |
| `node --test test/source-sync.test.mjs` | The release tooling, including both documentation gates, behaves as declared | Anything about a page's content |
| `pnpm check:tsconfig` | The generated `paths` match the packages' `exports` | Nothing else, which is why it runs only after an export subpath changed |
| `pnpm verify --profile docs` | The documentation profile: inventory, generated paths, both documentation gates, the source export and the release-tooling tests | The runtime, CLI, release or security gates |

`scripts/ci-changes.mjs` decides whether a change counts as documentation-only, and it does so only when
*every* changed path is one it names. A page edited beside a source change is still a source change: run the
gates that change needs rather than the `docs` profile. When the change really is documentation-only, the
`docs` profile is the whole requirement, the anchor check included: it runs inside `check:doc-links`.
