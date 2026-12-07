# MiniMax Plugin Package Format V1

This document defines the repository structure, manifest references, archive safety boundary and
digest algorithm of the official MiniMax Plugin V1. Publisher, Desktop and cloud-runtime all take
this document and the checked-in vectors in the repository as the authority.

> **Scope of the paths named below.** Sections 8 and 9 describe the marketplace repository: the
> Python validator, the publisher, `tests/fixtures/` and the deployment keys are that repository's
> tools and are not part of this distribution. What this tree does contain is the format itself, the
> schemas under `schemas/plugins/`, the reference vectors under `test-vectors/plugins/`, and the
> Node validator `tools/plugins/validate-plugin.mjs` that [the authoring guide](README.md) uses.
> Read sections 8 and 9 as the contract a submission has to satisfy, not as commands you can run
> here.

## 1. Repository and package boundary

The marketplace repository is laid out as:

```text
.minimax-plugin/marketplace.json
plugins/<plugin-name>/
  .minimax-plugin/plugin.json
  <icon>
  *.app.json
  *.mcp.json
  skills/<skill-name>/SKILL.md
  hooks/hooks.json
  bindings/<binding-name>.binding.json
  <any other ordinary file a capability file references>
```

`.minimax-plugin/marketplace.json` uses
[`marketplace-v1.schema.json`](../../../schemas/plugins/marketplace-v1.schema.json) and explicitly
lists the plugin name, the repository-root-relative path, the delivery targets and the installation
policy of every entry in the catalog. Every entry requires `deliveryTargets`, which accepts one or
two distinct values from `desktop` and `cloud`; the optional `installationPolicy` accepts only
`USER_MANAGED` or `DEFAULT_INSTALLED_UNREMOVABLE`, and is treated as `USER_MANAGED` when omitted.
The latter means the official plugin is installed for every user by default and cannot be
uninstalled, though users may still disable and re-enable it; the policy applies to all of the
entry's `deliveryTargets`. The `plugins` array is a snapshot of the plugin pool, and validation and
publishing preserve its order as given, so existing release digests and the idempotency contract
hold. Once the environment completes the Registry operations-policy migration, marketplace display
order and listing state come from the admin console alone: reordering in Git does not change
operations order, a new name is listed by default, and an existing operations state is kept.
Removing a name that is still listed rejects the whole release; take it down in the console first.
Delivery targets, installation policy and pool array order are catalog metadata and do not enter a
package's content digest.

Each `plugins/<plugin-name>/` is an independent package root:

- the archive root contains `.minimax-plugin/plugin.json` directly, with no extra plugin directory
  wrapped around it;
- `content_digest` covers that package root's complete file tree only, never the repository-level
  marketplace.json;
- every manifest path is relative to the package root, uses `/`, and is never resolved relative to
  the manifest itself;
- ordinary files the manifest does not reference still belong to the package, and still count
  towards the digest and the safety limits;
- the plugin name must match the marketplace entry, the package directory name and the manifest
  `name` exactly. The marketplace validator implements that closure check.

## 2. Manifest and capability files

> **Production compatibility gate (2026-09-05)**: the V1 `darkIcon` field definition is kept below,
> but the current `main` validator rejects a manifest that carries the field at all — including an
> empty value or `null` — and uses the default `icon` throughout. Do not add dark icon assets or
> their metadata to a production package. The failure code is `DARK_ICON_TEMPORARILY_DISABLED`, and
> the Publisher build, the dry run and CI all enforce the check. `dev` is unaffected by this change.
> Once the release owner confirms that most production users have upgraded to a Desktop that
> supports the field, lift the restriction from the validator, the tests, the documentation and
> `plugin-creator` in a separate change; a published newer version is not evidence of that
> coverage.

The official manifest uses
[`plugin-v1.schema.json`](../../../schemas/plugins/plugin-v1.schema.json). V1 covers Apps, MCP,
Skills, synchronous command Hooks, and the optional Host Binding:

- `apps`: references one or more `*.app.json` files. Each follows
  [`app-v1.schema.json`](../../../schemas/plugins/app-v1.schema.json) and stores only the Connector
  `provider`. Provider naming reuses the Connector catalog's full-string rule
  `[a-z0-9_-]{1,64}`, so a trailing newline or a control character is not allowed;
- `mcpServers`: references one or more `*.mcp.json` files. Each follows
  [`mcp-v1.schema.json`](../../../schemas/plugins/mcp-v1.schema.json) and uses the shape
  `{ "schemaVersion": 1, "mcpServers": { "<name>": <config> } }`;
- `skills`: references `skills/<skill-name>/SKILL.md`. The body must be UTF-8 without a BOM and
  must start with YAML frontmatter carrying at least a `name` matching the directory and a
  non-empty `description`;
- optional `hooks`: references one or more package-relative JSON files. The file top level uses
  `{"hooks":{"<Event>":[{"matcher":"...","hooks":[...]}]}}`. The third revision counts and runs
  only handlers with `type=command` that do not declare `async=true`; a single package may have at
  most 64 executable handlers, and a single handler's `timeout` is 1 to 10 seconds. Compatibility
  extension fields such as `args`, `shell`, `if` and `asyncRewake` make the current handler be
  skipped without counting towards `hookCount`, and its command path, timeout and Windows override
  are then not validated either. For a synchronous command handler that is accepted for execution,
  an explicit `timeout` and `commandWindows` must hold legal values. Other unknown handler fields
  are ignored and change neither execution nor the count; do not rely on them when authoring.
  Asynchronous commands and other handler types do not invalidate the same package's Apps, MCP
  servers, Skills or legal Hooks. `matcher` should use an exact name or exact alternatives joined by
  `|` (comma-separated is also accepted); the whole matcher is at most 256 characters.
  `UserPromptSubmit` and `Stop` ignore the matcher content after the non-empty-string and length
  checks, so omitting it is preferable; other events do not accept a regular-expression matcher.
  A tool matcher is case-sensitive and must use the native MiniMax name (`bash`, `read`,
  `write`, `edit`, `task`), never a compatibility alias (`Bash`, `Read`, `Write`, `Edit`,
  `Agent`). `*` means explicitly match everything.

The optional `hostBindings` references `bindings/<name>.binding.json`; omitting it or passing
`[]` declares no Host capability. When declared, path checks, duplicate references, the Binding
structure and the required Skill's in-package references are still enforced strictly, and unknown
fields are still rejected. The extension does not require changing the manifest's
`schemaVersion: 1`. Older clients must be upgraded before they can consume the new property;
marketplace validation and publishing accept V1 only, and a published V2 manifest package is kept
read-compatible by the Desktop reader alone. See the
[Host Binding extension](host-bindings.md).

A Hook command's cwd is the current turn workspace, not the plugin package. The runtime provides
`PLUGIN_ROOT` (plus the root variable of the corresponding compatibility format); a script in the
package must use an explicit interpreter and reference that root, for example
`bash "$PLUGIN_ROOT/scripts/cleanup.sh"`. The official archive does not preserve the executable
bit, and the validator rejects executing `.sh` directly, `bash ./scripts/...`, and a reference to a
`$PLUGIN_ROOT` file that does not exist. Statically identifiable host script paths — POSIX
absolute paths, Windows drive and UNC paths, and user-home paths starting with `~` — are all
rejected. A Windows override uses the canonical `commandWindows` field and runs under the Windows
default shell. The runtime expands `${PLUGIN_ROOT}` before starting the shell, so both sides may
use it; Windows also accepts `%PLUGIN_ROOT%` but not a bare `$PLUGIN_ROOT`. A Node script may use
`node "%PLUGIN_ROOT%\scripts\hook.mjs"`; a PowerShell script in the package should use
`powershell -File %PLUGIN_ROOT%\scripts\cleanup.ps1` (or `pwsh`) and is subject to the same file
closure check. The validator only checks the interpreter and the path statically; it does not
promise that an external interpreter such as `node` is installed where the hook runs.

The `category` in `plugin.json` must be one of these display strings:

```text
Office
Studio
Design & Sites
Code
Business
Sales
Productivity
Science & Healthcare
Education
Other
```

`version` must be a complete SemVer with no trailing newline. Every identifier and path pattern in
the schemas requires a full match; the JSON Schema patterns use an explicit end-of-string assertion
so that `$` does not accept a trailing newline.

`exampleQueries` is a string array that may be empty, holds at most 3 items, and each item is at
most 4,096 characters; every actual element must be non-empty after trimming. The optional
`displayName` and the required `author` must both be non-empty after trimming and are each at most
1,024 UTF-8 bytes. The authoring guidance is to fill in a display name and one to three meaningful
example questions; that is a content-quality suggestion, it does not change V1's optional fields or
its tolerance of an empty array, and content should not be invented just to pass a check. The JSON
Schema `maxLength` gives a character-count pre-check, and the marketplace validator performs the
exact UTF-8 byte check, so the Registry field constraints are met before anything is uploaded to
OSS. A single plugin may reference at most 256 Apps. The Publisher and the Registry additionally
check the compact UTF-8 JSON byte size of `example_queries` and `app_providers` against the real
capacity of PolarDB `mediumtext`. The official `icon` is required and means the default or light
logo; the optional `darkIcon` means the dark logo. Both accept PNG, JPEG or WebP only, and undergo
the same path, real-byte, symbolic-link and archive-closure checks. An icon must pass Pillow's
format identification, integrity verification and pixel decoding (checking every frame of an
animated image), and the decoded format must match the extension; a truncated file, or a file with
only a header, is rejected. Pillow's decompression-bomb protection is kept, warnings are treated as
failures, and an icon is never rewritten during validation. When `darkIcon` is absent the client
falls back to `icon`. An App's name and icon are not written into the package; the BFF fills them
from the Connector catalog's authoritative metadata.

MCP V1 allows only:

- `type: "stdio"`: `command` is required and must be an interpreter or executable name on `PATH`,
  containing no `/` or `\\`. Arguments must not use POSIX, Windows drive or UNC absolute paths; a
  script in the package is referenced through an explicit relative path in the arguments, which the
  runtime resolves against the package root;
- `type: "streamable-http"`: `url` is required;
- `type: "sse"`: `url` is required.

Official packages do not accept the `type: "http"` alias, `auth`, OAuth, or refresh fields. Extra
input that Desktop's Claude Code compatibility reader can accept is not part of the official
schema.

Every JSON file is a UTF-8 JSON object without a BOM. JSON whitespace and key order are not
re-canonicalized by the runtime; they are ordinary file bytes, and changing them changes the
`content_digest`.

V1 has exactly one universal package per `name+version`: no OS or architecture variant, no install
script, no post-install step. A package must not depend on a symlink, on the executable bit of a
source checkout, or on a platform-specific native binary; when a script is needed, a declared
cross-platform interpreter must start it explicitly. The P1B validator fails closed on statically
identifiable violations.

## 3. Universal path contract

To produce the same file tree on Windows, macOS and Linux, V1 accepts portable ASCII paths only:

- archive entries and manifest references must be relative POSIX paths;
- a segment allows only `[A-Za-z0-9._-]+`, and `.` and `..` segments are forbidden;
- absolute paths, drive letters, UNC, backslashes, empty segments, NUL and control characters are
  forbidden; a regular file entry and a manifest reference must not end with `/`. A ZIP directory
  entry, if present, must end with exactly one `/`, and the reader strips that and validates the
  rest by the same rules;
- each segment is at most 128 bytes, the complete path is at most 512 bytes, and there are at most
  16 segments;
- Windows reserved basenames (`CON`, `PRN`, `AUX`, `NUL`, `COM1`…`COM9`, `LPT1`…`LPT9`,
  including the forms that carry an extension) are forbidden;
- exact duplicates, ASCII case-insensitive collisions, and file/parent type conflicts are all
  rejected;
- symlinks, hardlinks, devices, FIFOs, sockets and every other non-regular entry are rejected.

File contents may be arbitrary bytes; a file required to be text is then validated as UTF-8 by its
schema or validator. Chinese and other Unicode content is therefore legal, but V1 file names use
portable ASCII only. A future need for Unicode paths requires a new digest and path contract
version; V1 is not modified.

## 4. Fixed safety limits

The Publisher and both runtimes must apply the same set of fail-closed checks before writing to a
target directory:

| Item | V1 limit |
| --- | ---: |
| raw archive bytes | 64 MiB |
| archive entries (including directories) | 2,048 |
| regular files | 1,024 |
| unpacked bytes of one file | 16 MiB |
| unpacked bytes of all regular files | 64 MiB |
| path bytes | 512 |
| segment bytes | 128 |
| path segments | 16 |

A V1 archive is a ZIP with no wrapper directory and only `STORE` (method 0):

- encryption, data descriptors, ZIP64, multi-disk, archive or entry comments, and extra fields are
  not allowed;
- a directory entry must be a zero-byte `STORE` entry and does not enter the digest; the
  Publisher's deterministic archive does not emit directory entries at all;
- `STORE` forces the declared compressed size to equal the uncompressed size, which removes the
  compression bomb structurally;
- the reader must still verify the archive size, the entry count, the per-file bytes and the
  cumulative bytes actually written, rather than trusting the central directory alone;
- validation and unpacking write to a temporary directory, and publishing is atomic only after
  everything succeeds and passes `content_digest`.

## 5. `content_digest`

The V1 output format:

```text
sha256-tree-v1:<64 lowercase hex>
```

The input is every regular file after the checks in sections 3 and 4. Directories, mode, mtime,
uid/gid and archive entry order do not enter the digest, so an empty directory has no effect on the
result. File contents enter as their original bytes.

The algorithm:

1. Encode the relative path as ASCII bytes and sort by path bytes ascending.
2. Initialise SHA-256 and write, in order:

```text
ASCII "MINIMAX-PLUGIN-CONTENT-DIGEST" + 0x00
uint32_be(1)                         # contract version
uint32_be(file_count)
for each file:
  byte 0x46                          # "F"
  uint32_be(path_byte_length)
  path_bytes
  uint64_be(content_byte_length)
  content_bytes
```

3. Render the SHA-256 as lowercase hex with the `sha256-tree-v1:` prefix.

The length fields make the path and content boundaries unambiguous. An implementation must update
the hash in a streaming fashion and apply the cumulative byte limit again while reading files.

## 6. Deterministic archive and `archive_sha256`

The Publisher builds the ZIP by these V1 rules:

- regular files in ascending order of relative path bytes;
- file entries only, with the compression method fixed to `STORE`;
- `version made by` fixed to Unix 2.0 (OS=3, version=20), `version needed to extract` fixed to 1.0
  (10);
- the DOS timestamp fixed to `1980-01-01 00:00:00`;
- internal attributes fixed to 0; external attributes fixed to the Unix regular file `0100644`
  shifted left by 16 bits, independent of the source checkout mode;
- because every path is ASCII, the general-purpose bit flag is fixed to 0; extra fields, entry
  comments and the archive comment are all empty;
- the archive root is the package root directly.

`archive_sha256` is the lowercase 64-character hex SHA-256 of the final ZIP's complete raw bytes,
with no prefix. The runtime therefore only has to verify the bytes it actually downloaded; it never
reconstructs the ZIP. Passing `archive_sha256` does not replace the entry safety checks and
`content_digest`; neither substitutes for the other.

## 7. Reference vectors

[`content-digest-v1.source.json`](../../../test-vectors/plugins/content-digest-v1.source.json)
describes valid and rejected scenarios using virtual entries equivalent to a real file tree; the
generated result is fixed in
[`content-digest-v1.expected.json`](../../../test-vectors/plugins/content-digest-v1.expected.json).

A `valid` in a vector only means the path, archive and digest contract accepts that virtual file
tree; it does not mean the tree would pass P1B semantic validation such as the plugin manifest,
Skill frontmatter or the App and MCP schemas. An empty tree, for example, has a well-defined tree
digest but is not a publishable official plugin.

The valid vectors cover the empty tree, ordering, empty directories, mode and mtime being ignored,
empty files and UTF-8 content; the rejected vectors cover traversal, backslashes, Unicode paths,
case and duplicate conflicts, Windows reserved names, symlinks, special files, a compression method
other than `STORE`, and the per-file and cumulative size boundaries.

An implementation in any language should test directly against the checked-in expected vectors.
Re-run the generator and review the expected diff only when deliberately adding a contract version
or adding a scenario that does not change semantics.

## 8. The official marketplace validator

`tools/validate_marketplace.py` performs one complete, fail-closed validation of the repository's
current directory and emits a deterministic projection for the Publisher to consume. It reuses the
reference implementation of sections 3 to 6 directly and defines no second set of path, digest or
archive rules.

Beyond the JSON Schema, the validator enforces this cross-file semantics:

- the marketplace entry, the `plugins/<name>` directory and the manifest name must close over each
  other: the directory may not be left unlisted, every manifest reference must exist, and a
  capability file may not exist as an unreferenced copy;
- JSON must be a UTF-8 object without a BOM, without duplicate keys and without non-standard
  numbers; a Skill uses the safe YAML loader, its frontmatter has no duplicate keys, its `name`
  matches the directory and its `description` is non-empty;
- plugin names within the current catalog must not collide after NFKC plus case folding. MCP server
  names are compared by that rule within a single plugin only, including declarations spread across
  several MCP files. Different plugins may declare the same MCP server name and the same tool name;
  the runtime tells them apart by plugin identity and assigns non-conflicting names. Statically
  declared MCP tools are checked for collisions within the same plugin by the
  `mcp__<server>__<tool>` normalize-and-truncate rule; dynamic tools get their names from the
  runtime. Skill names are compared within the same plugin after NFKC plus case folding; different
  plugins may declare the same Skill name, and the runtime name is fixed to
  `<plugin-name>:<skill-name>`;
- the same plugin may not reference the same Connector provider twice. An official MCP server
  accepts `stdio`, `streamable-http` and `sse` only, and the JSON Schema's closed field set also
  rejects the `http` alias and any OAuth, auth or refresh declaration;
- statically identifiable native binary suffixes, and the `preinstall`/`install`/`postinstall`
  lifecycle scripts of `package.json`, are rejected. The checkout executable bit does not enter the
  archive, and stdio may only start through a `PATH` interpreter. In a Markdown shell code block, a
  statically identifiable simple command, subshell or command substitution that uses `.sh` as the
  command word — including through a wrapper such as `env`, `command` or `sudo` — must name an
  explicit interpreter such as `bash`, `sh` or `zsh`;
- the projection contains the manifest metadata, the App providers, each MCP server's canonical
  `transport` with a stable compact and sorted `configJson`, each Skill's complete UTF-8
  `SKILL.md` body, and the package's two digests and size statistics. The `configJson` format
  exists only for deterministic transport; the package digest always uses the original file bytes.

CI runs the validator on the repository-root catalog and on the App-only, MCP-only, Skill-only and
combined plugins in `tests/fixtures/four-types`. The fixtures do not enter the user-visible catalog
and are never published by the official Publisher.

## 9. Publisher and deployment boundary

`tools/publish_marketplace.py` consumes only the projection that section 8 validated successfully
and rebuilds the section 6 archive; if the two SHA and size computations disagree it refuses to
publish. The fixed object keys are:

```text
plugin-marketplace/v1/packages/<name>/<version>/<archive_sha256>.zip
plugin-marketplace/v1/icons/<name>/<version>/<icon_sha256>.<ext>
```

The default and dark logos both use the second, content-addressed form; different content naturally
yields a different key. Packages are written to the deployment's private package bucket, logos to an
anonymously readable static bucket. The Registry's `data_oss_key` stores the former key, while
`icon_url` and `dark_icon_url` are composed from that deployment's fixed HTTPS public base URL and
the corresponding logical logo key; when `dark_icon_url` is absent, consumers use `icon_url`. The
CN static bucket's physical key prefixes the logical key with `cdn-yingshi-ai-com/`, which the CDN
origin mapping hides and which does not enter `icon_url`; the US physical key equals the logical
key. Both buckets use OSS forbid-overwrite: when a physical key already exists, its SHA and size must
be read and verified, and different content is rejected rather than overwritten.

Only after every package and icon of a deployment has been uploaded successfully does the Publisher
submit one complete catalog to the fixed environment target of the authenticated Publisher Relay.
The Relay issues `PublishPluginCatalog` through a generated typed Kitex client, without a user and
without a `BaseReq`. The request carries a fixed `source_commit` and no RPC address or swimlane.
The compact JSON request body of the complete catalog has a uniform limit of 64 MiB; the Publisher
must finish the size pre-check for every target deployment before uploading any OSS object, and the
Relay and Ingress use the same limit. The Registry transaction owns atomic catalog validation,
registration and switching. CN and US use their own bucket, public icon base and fixed Relay target,
and record their results independently: one side failing does not roll back a successful side, and
the overall release still reports failure. Retrying the same commit with the same content is made
idempotent by immutable OSS objects together with the Registry's `unchanged` response.
