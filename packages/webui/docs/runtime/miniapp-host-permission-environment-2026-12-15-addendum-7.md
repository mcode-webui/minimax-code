# Addendum 7 — integration plan adjudication

**Date:** 2026-12-16. **Scope:** plan decisions only, against integration commit

`214549531ea4f732bc42cdbc6a3c2daa40d602e5`.
This addendum is normative for the specified clauses only; the existing documents and the two
fixed attachments remain unchanged. It does not claim the implementation satisfies these decisions.
The separate integration review still governs merge readiness.

**Reference keys and fixed originals**

- **Plan:** `webui-desktop-plugin-miniapp-auth-gap-inventory-2026-12-14.md`, SHA-256
  `8e88f06416f75cb84a372ae9d4ef6008593fc1fc91ef4296ff97470407c2bde3`.
- **Review:** `webui-desktop-plugin-audit-2026-12-14-rereview4.md`, SHA-256
  `c09ad0aa84ba8b5c88f403cbb893609f9db31a913d344ba2273ea98e05f4c77d`.
- **Host plan:** `miniapp-host-permission-environment-2026-12-15.md`, and addenda 1–6
  in this directory. Line numbers below identify the fixed versions, not this addendum.

## 1. Local and imported post-install actions — PLAN CHANGED

**Supersedes:** Plan lines 824, 830, 963–965 and 1323; Review lines 1, 10 and 24,
only insofar as they require local or imported package postInstall actions to be exposed.

**Old basis:** Desktop parity and local package detail completeness. **New basis:** package-supplied
external actions are untrusted; `packages/local-runtime-v2/src/service/plugin-system/plugin/package/minimax-reader.ts:424-447`
explicitly drops non-OFFICIAL declarations with `POST_INSTALL_SOURCE_IGNORED`. Source classification
must be established by the trusted installer, not by a package's own assertion.

**Requirement and acceptance:** OFFICIAL actions may be shown only after the existing typed
validation, HTTPS/vendor restrictions and explicit user activation; malformed actions are dropped
with a diagnostic and do not block installation. LOCAL and imported/third-party packages must not
produce an actionable postInstall control or automatic navigation, even when their manifest claims
to be official; retain a source-ignored diagnostic without echoing secrets. Test official valid and
invalid actions, local and imported hostile URL and settings declarations, and spoofed provenance
through the detail entry. Other safe detail fields remain independently subject to validation;
this decision does not require local showcase support nor remove a separate requirement for it.

## 2. Item-level acceptance — PLAN CHANGED

**Supersedes:** Plan lines 803, 814, 893–895, 929–936, 1134, 1313 and 1330 only
where they require fixed 170-entry or 168-installable results in the offline gate; Review lines
25, 29 and 36 are interpreted with this split.

**Old basis:** a dated 170-entry signed-out marketplace snapshot and separately enumerated local
packages. **New basis:** `packages/webui/test/integration/desktop-miniapps.test.ts:1-10`
uses 14 recorded manifests, not a 170-market-item fixture; the actual catalog and package access
are cloud-dependent. The 14 contain 12 official and two local Mini Apps; the two separate local
plugins in the Plan are a different set and must not be added to 14 as though disjoint without
identity comparison. The 127 market-only entries have no package-level verdict.

**Requirement and acceptance:** (a) Offline gate: test the 14 existing Mini App fixture records
for unique source+ID, manifest parsing, declared capabilities and the pet limitation; separately
exercise marketplace list/detail/installation states with synthetic entries, pagination, empty and
error cases, and two local-plugin fixture identities. Assert output against the supplied fixtures,
not a fabricated 170-entry catalog. Record any unavailable original two local-plugin manifests as
unverified rather than inventing them. (b) Cloud acceptance, separately authorized: capture a
complete paginated catalog with date, account/sign-in and version context, compare IDs and available
capability fields to the dated 170 snapshot, and report additions/removals and inaccessible pages;
validate each actual item at its available evidence level. A missing page, account or package is
unverified, not passed. A current catalog need not contain exactly 170. Do not infer 168 installable
from two exclusions; installability requires a package-level check. Actual 13-entry real-shell
opening and external integrations remain separate acceptance obligations, not implied by fixture
parsing or by a cloud list. No real account operation is authorized by this document.

## 3. H8 internal delivery versus OS opener — PLAN CHANGED

**Supersedes:** Host plan lines 170–172, 201–203, 222–223 and 240 to remove any
interpretation that internal file delivery requires an OS opener; Plan lines 931 and 924 are
separate browser-internal and OS-external paths respectively.

**Old basis:** H8 groups preview, download, Mini App files and OS open under one heading.
**New basis:** Host plan H3 requires an in-host broker; addendum 6 lines 101–121 describes a
real-shell fixture delivery, not an OS association.

**Requirement and acceptance:** A user choosing a declared handler from a workspace preview must
route the validated workspace file to the intended Mini App and deliver the matching handler and
file event via `files.subscribe`; verify wrong extension, path traversal, wrong app/tab, replay,
reload and stop, and assert no OS opener call. Ordinary preview/download must still work. An
explicit separate “open in system” action checks a trusted click only in the UI; a direct
operation call can bypass that check. The server authorizes against the trusted session workspace
root, not proof of a user gesture. It checks the canonicalized workspace path and rejects symlink
escapes, but a filesystem race remains between realpath validation and the system program reading
the file. Require an auditable outcome; test
allowed, denied and unavailable cases. Browser-only fallback must say system opening is unavailable.
A mocked opener proves dispatch only; real OS association needs a separately authorized real-device
check and is not claimed here.

## 4. Space service boundary — PLAN CHANGED

**Supersedes:** Plan lines 501, 805, 911, 914, 921 and 1242 only to replace a categorical
ban on a service with a ban on duplicating the domain/backend.

**Old basis:** Space operations already exist in agent-tools. **New basis:**
`packages/local-runtime-v2/src/service/space/space.service.ts:6-33,62-88` delegates to
existing Space operations and backend while providing a host-facing adapter. The mere existence
of a service is not evidence of a duplicate implementation.

**Requirement and acceptance:** Permit a host adapter for DTOs, gateway wiring, request validation,
transport, size limits and lifecycle; all shared Space operations, authorization, delete confirmation
and backend semantics must use the existing owners rather than a parallel data store or independent
business implementation. Test list/read, upload, preview and delete-confirmation via the WebUI
entry using an isolated fake backend, plus negative authorization/path/size cases. Inspect actual
adapter delegation and failures separately; this plan change does not certify every method or security
property of the current SpaceService.

## 5. Connector write preconditions — PLAN CHANGED

**Supersedes:** Plan lines 799, 869, 873, 882, 1266, 1282, 1289 and 1311 as a ban on
implementing writes before D5/D7; retain them as conditions for real-cloud enablement and acceptance.
Review lines 29–32 retain the distinction between implementation and actual cloud proof.

**Old basis:** OAuth return surface, origin, callback and cloud acceptance were unknown.
**New basis:** `cloud-client.ts:275-291,345-353` implements a server-built URL with
`surface: web`; `connector-apps.ts:14-22` registers write actions. Neither proves that
real cloud accepts them or that the current code is safely gated.

**2026-12-17 revision (user decision; supersedes the fail-closed default above):** the isolated
branch had added a local fail-closed account-write gate and an environment switch. The user
decided to remove that conservative design and align with Desktop 3.1.24: Desktop's unpacked
tree contains no such environment gate (4372 files, 0 matches for the switch), and its Connector
client calls the same endpoints directly. Connector connect, credential submission and disconnect,
plus official Plugin uninstall, are therefore allowed by default without any operator switch; the
cloud decides acceptance. The switch and its fail-closed refusal branch were deleted from the
runtime, and offline tests assert default-allowed requests and that no gate residue remains.
D5/D7 evidence remains a condition for claiming real-cloud acceptance, not a local gate.

**Requirement and acceptance:** Implement and test connect, credential submit and disconnect with
synthetic transports while reads remain available. All real-cloud write entry points, including
indirect uninstall-triggered disconnect and direct service/API calls, send their requests to the
cloud without a local fail-closed gate; there is no operator opt-in switch. Validate allowed return
origins, never accept a caller-supplied return URL, prevent secrets in logs/errors, and require the
user's explicit action for each write. Offline tests must exercise default-allowed direct and UI
routes reaching cloud requests, valid and invalid callback/origin, success, cancellation, failure and
credential redaction. Real-provider connect, callback, disconnect and account state require separate
user authorization and evidence; until then report cloud acceptance unverified.

## 6. Scope of excluded native and appearance work — PLAN CHANGED

**Supersedes:** Plan lines 802–803, 907–915, 922–923, 927, 934–936 and 1134
where they make appearance extension delivery and computer-use native implementation acceptance
conditions for this integration. Host plan lines 12–13 state the later scope exclusion.

**Old basis:** the earlier full roadmap included both. **New basis:** this integration's later
explicit scope excludes plugin appearance extensions and computer-use native layers.

**Requirement and acceptance:** Do not implement or claim parity for those two excluded areas in
this integration; list their missing evidence and do not count them as passed or failed integration
acceptance. Preserve existing supported functionality; do not disable it merely to meet a gate.
OS file opening is a distinct P3/P5d seam, not computer-use; assess it under decision 3. Extension
host execution is distinct from appearance extensions: `extension-host-boundary.md:1-24,191-205`
retains its worker and residual-risk boundaries and does not establish appearance support.

## 7. Conflicting estimates and skill counts — PLAN CHANGED

**Supersedes:** Plan lines 927, 1097, 1255, 1301, 1312 and 1326; Review lines 19–20
identified the discrepancies.

**Old basis:** the Plan claimed 42–63 person-days while excluding P5b/c. **New basis:** the
listed P0a, P0c, P1–P4, P5a, P5d and P6 add to **31–46 person-days**, including conditional
P0c and P5d; it is a historical estimate for that enumerated full set, not a new estimate of this
narrower integration. P5b/c are unpriced and excluded from this integration. The 18 skills are
13 adapted, 3 requiring backend work, 1 Space registration/UI and 1 partial, as Plan lines 501
and 914 state. Acceptance: the numbers sum to 18 and no current-scope schedule is derived by
subtracting unestimated work; there is no promised current delivery date.

## 8. Phase dependencies — PLAN CHANGED

**Supersedes:** Plan line 805's strict serial P0→P1→P2 before P3/P4/P5, and Host plan
lines 185 and 240 insofar as they require unrelated work to wait for OAuth or OS open.

**Old basis:** phase ordering as an implementation shortcut. **New basis:** Plan lines 873 and
882 already separate reads from writes; Host plan lines 201–203 define an independent internal
file path. Treat actual contract dependencies, not phase numbers, as blockers.

**Requirement and acceptance:** Shared manifest/permission contracts precede consumers; connector
read contracts precede connector UI; the H3 broker precedes internal file delivery; real-cloud write
enablement follows decision 5; OS-open dispatch follows its own seam. Independent implementation
and offline tests may proceed without real OAuth or an OS opener. Acceptance evidence identifies
which dependency each test exercised and never calls an unverified external dependency passed.

## 9. Notification and revocation evidence — PLAN CHANGED

**Supersedes:** Plan lines 932–933 where browser notification is assumed available, Host plan
lines 209–211 and 225–226 where notification/title behavior is ambiguous, and addendum 6 line 33's
unconditional 250 ms convergence bound.

**Old basis:** Notification API/title were proposed as an OS attention substitute; polling is set
to 250 ms. **New basis:** addendum 6 lines 78–99 reports no host notification channel and lines
20–26 records polling with failed reads retaining the previous snapshot. A poll interval is not an
end-to-end latency guarantee under scheduling or storage failures.

**Requirement and acceptance:** Present the notification grant as declaration state only while no
usable notification channel exists, and explicitly state that the switch does not deliver a system
notification; verify UI text and no false success. Title/tab attention is a separate observable cue,
not proof of notifications. Revocation tests must show eventual termination after successful storage
reads and reject subsequent calls; test read failure and recovery without claiming a hard 250 ms
wall-clock bound. Real OS notifications and real cross-client environments remain unverified.

## 10. Retained requirements and user decisions

**PLAN RETAINED:** Host plan lines 197–199 as corrected by addendum 2 lines 11–33:
`navigation.getState/subscribe` require the read permission; `navigation.open` requires a
user gesture and allowed target, not that read grant. Verify both permission states and a missing
gesture. **PLAN RETAINED:** Plan lines 818–820 and Review lines 30–31: do not equate marketplace
version with Mini App engines capability; keep D7 acceptance unverified without real-cloud evidence.

**USER DECISION REQUIRED:** none for the technical plan decisions above. Real cloud/account
operations, real device checks and external publication are not authorized by this addendum and
require their own explicit user authorization before execution. These missing permissions are not
technical design choices and are not represented as completed acceptance.

## 11. Official uninstall side effects — OPEN EXTERNAL DEPENDENCY

The official-plugin uninstall path sends an authenticated registry POST through
`desktop-facade.ts` (`mutateOfficial`) and `registry-client.ts` (`mutate`), then runs the local
Connector side-effect pass on the returned answer. The repository client, types, tests and fixtures
do not establish whether this endpoint also disconnects a connector, revokes a provider grant, or
changes account connection state. Local MCP teardown is not evidence of any of those cloud effects.

Closing this dependency requires an authoritative registry-service contract or owner-confirmed
evidence for the exact deployed uninstall endpoint and version, covering connector association,
disconnection and provider-grant revocation, including failure and partial-success semantics.
Per the 2026-12-17 revision of decision 5, uninstall is sent to the registry by default without a
local account-write gate; the cloud decides acceptance and the client keeps the Connector
side-effect pass and its warnings. Until then indirect uninstall-triggered disconnect acceptance
remains unverified. Do not infer either behavior or change all uninstall semantics merely because
this evidence is missing. No real-account operation is authorized here.

## 12. Sidebar and application-update capability — PLAN CLARIFIED

Retain sidebar read, pin/unpin and pinned-order operations where their existing adapters support
those commands. WebUI has no authoritative per-session read/unread marker or per-Agent layout
preference: these operations return an explicit unavailable reason, not an invented state. The
sidebar-view Skill must describe this split. This does not remove other supported sidebar commands.

The app-manage update check is read-only, but WebUI has no Desktop update channel. It reports
unsupported and the current version; it must not report that no update exists or trigger Desktop
update/download/install. The Skill description must state this client boundary. Real Desktop update
service behavior is outside this integration's acceptance.

## 13. Plugin issue feedback

Official plugin details offer an explicit feedback form. A separate `submitPluginFeedback` action
submits the Desktop `plugin_feedback` ticket variant; it does not use the `plugin_wish` prefix or
its ticket-id requirement. The form sends the description, optional contact, plugin name and only
the images the person selected; no session or diagnostic log is attached. Failures preserve the draft.

### Screenshot attachments — implemented locally; external acceptance open

Desktop 3.1.24's feedback form accepts multiple `image/*` files or pasted images, allows removal,
and keeps at most six. The plugin feedback variant does not automatically capture a screenshot.
On explicit submission, module 76150 uploads each image as purpose `FeedbackAttachment` (6),
then sends `object_key` or `cdn_url`, `file_name`, and `mime_type` in the ticket. Desktop uses
`Promise.allSettled`, so an individual failed image upload can be omitted.

The Desktop renderer's module 64045 calls `POST /minimax-cloud/api/v1/uploads/prepare` with
`purpose`, `file_name`, `mime_type`, and `size_bytes`, validates the returned object key and
private PostObject instruction, and posts the file bytes. The repository's
`local-runtime-v2/src/service/content-safety/transport/private-upload.ts` already validates
private upload policies and `avatar-upload.ts` demonstrates the multipart transfer. The feedback
form now accepts or pastes up to six PNG, JPEG, GIF or WebP images, at most 10 MiB each, and
reads them only on explicit submission. A bounded JSON HTTP route inherits host/origin and credential
admission; it carries the encoded image bytes without raising the 256 KiB WebSocket limit. The
plugin runtime validates each image and the private upload instruction, uploads with redirects
disabled, and puts the resulting keys into the ticket. Unlike Desktop’s partial-success behavior,
one failed upload fails the whole submission and leaves the draft available for retry. Already
uploaded private objects may remain after a later upload or ticket failure; no deletion contract is
known. A cancelled or removed image is not submitted. No automatic screenshot is taken.

Synthetic browser and host-route fixtures exercise selection, paste, removal, cancellation, retry,
credential/origin admission and transport beyond the WebSocket limit. A fake cloud transport checks
the policy, object upload and ticket payload; it does not prove the deployed service contract or
real-account behavior. These fixtures do not establish Desktop visual parity.

### Shared plugin identity — still open

The Desktop detail menu enables feedback for an official or explicitly shared entry. In this
WebUI the detail target has only `pluginName`, `source` and `marketplace`; no trusted shared
detail entry or share-code field is passed. The V2 schema and migration declare
`local_runtime_share_installation` with `kind`, `local_key`, `share_code`, `version_id`,
`content_digest` and `sharer_profile_id`, but this checkout has no application reader or writer
for that table. A table declaration alone does not establish a current installed share identity.
A supported share entry and provenance reader with lifecycle/ownership semantics are prerequisites;
do not infer shared status from a local name or use a blank code. Plan P-07 names the report action
but does not itself specify a Work Share implementation.

Real cloud submission and Desktop visual parity remain unverified. No actual feedback submission
is authorized by this addendum.
