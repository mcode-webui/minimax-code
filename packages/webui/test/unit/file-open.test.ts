import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";

import {
  createFileOpenAuditSink,
  openWorkspaceFileExternally,
  type OpenExternalAuditEntry,
} from "../../src/server/file-open.js";

async function fixture(): Promise<{
  readonly root: string;
  readonly outside: string;
  readonly cleanup: () => Promise<void>;
}> {
  const base = await mkdtemp(join(tmpdir(), "webui-file-open-"));
  const root = join(base, "workspace");
  const outside = join(base, "outside.txt");
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(join(root, "src", "a.ts"), "export const a = 1;\n", "utf8");
  await writeFile(outside, "outside\n", "utf8");
  return {
    root,
    outside,
    cleanup: () => rm(base, { recursive: true, force: true }),
  };
}

describe("openWorkspaceFileExternally", () => {
  it("opens a regular workspace file, resolves its real path and audits success", async () => {
    const f = await fixture();
    try {
      const entries: OpenExternalAuditEntry[] = [];
      const opened: string[] = [];
      const result = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "src/a.ts",
        opener: async (target) => {
          opened.push(target);
        },
        canOpenExternally: () => true,
        audit: (entry) => {
          entries.push(entry);
        },
      });
      const expected = await realpath(join(f.root, "src", "a.ts"));
      assert.deepEqual(result, {
        ok: true,
        status: "dispatched",
        path: "src/a.ts",
        resolvedPath: expected,
      });
      assert.deepEqual(opened, [expected]);
      assert.equal(entries.length, 2);
      assert.equal(entries[0]?.outcome, "dispatch_pending");
      assert.equal(entries[1]?.outcome, "dispatched");
      assert.equal(entries[1]?.resolvedPath, expected);
    } finally {
      await f.cleanup();
    }
  });

  it("refuses traversal, absolute outside paths and escaping symlinks, auditing each denial", async () => {
    const f = await fixture();
    try {
      await symlink(f.outside, join(f.root, "src", "escape.txt"));
      const entries: OpenExternalAuditEntry[] = [];
      const audit = (entry: OpenExternalAuditEntry) => {
        entries.push(entry);
      };
      const opener = async () => {
        throw new Error("must not open");
      };
      const canOpenExternally = () => true;

      const traversal = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "../outside.txt",
        opener,
        canOpenExternally,
        audit,
      });
      assert.equal(traversal.ok, false);
      if (!traversal.ok) assert.equal(traversal.code, "OUT_OF_WORKSPACE");

      const absolute = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: f.outside,
        opener,
        canOpenExternally,
        audit,
      });
      assert.equal(absolute.ok, false);
      if (!absolute.ok) assert.equal(absolute.code, "OUT_OF_WORKSPACE");

      const symlinkEscape = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "src/escape.txt",
        opener,
        canOpenExternally,
        audit,
      });
      assert.equal(symlinkEscape.ok, false);
      if (!symlinkEscape.ok) assert.equal(symlinkEscape.code, "OUT_OF_WORKSPACE");

      assert.equal(entries.length, 3);
      assert.ok(entries.every((entry) => entry.outcome === "denied"));
    } finally {
      await f.cleanup();
    }
  });

  it("refuses missing paths and directories with distinct codes", async () => {
    const f = await fixture();
    try {
      const entries: OpenExternalAuditEntry[] = [];
      const audit = (entry: OpenExternalAuditEntry) => {
        entries.push(entry);
      };
      const missing = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "src/missing.ts",
        canOpenExternally: () => true,
        audit,
      });
      assert.equal(missing.ok, false);
      if (!missing.ok) assert.equal(missing.code, "NOT_FOUND");

      const directory = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "src",
        canOpenExternally: () => true,
        audit,
      });
      assert.equal(directory.ok, false);
      if (!directory.ok) assert.equal(directory.code, "NOT_A_FILE");
      assert.equal(entries.length, 2);
    } finally {
      await f.cleanup();
    }
  });

  it("falls back to the browser when no OS session is available", async () => {
    const f = await fixture();
    try {
      const entries: OpenExternalAuditEntry[] = [];
      let opened = false;
      const result = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "src/a.ts",
        canOpenExternally: () => false,
        opener: async () => {
          opened = true;
        },
        audit: (entry) => {
          entries.push(entry);
        },
      });
      assert.equal(result.ok, true);
      if (result.ok) {
        assert.equal(result.status, "browser_fallback");
        assert.equal(result.fallback, "browser");
      }
      assert.equal(opened, false);
      assert.equal(entries[0]?.outcome, "browser_fallback");
    } finally {
      await f.cleanup();
    }
  });

  it("falls back on a missing opener and reports other opener failures as OPEN_FAILED", async () => {
    const f = await fixture();
    try {
      const entries: OpenExternalAuditEntry[] = [];
      const audit = (entry: OpenExternalAuditEntry) => {
        entries.push(entry);
      };
      const missingOpener = Object.assign(new Error("not found"), { code: "ENOENT" });
      const fallback = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "src/a.ts",
        canOpenExternally: () => true,
        opener: async () => {
          throw missingOpener;
        },
        audit,
      });
      assert.equal(fallback.ok, true);
      if (fallback.ok && fallback.status === "browser_fallback") {
        assert.equal(fallback.fallback, "browser");
      }

      const failed = await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "src/a.ts",
        canOpenExternally: () => true,
        opener: async () => {
          throw new Error("desktop refused to open the file");
        },
        audit,
      });
      assert.equal(failed.ok, false);
      if (!failed.ok) {
        assert.equal(failed.code, "OPEN_FAILED");
        assert.equal(failed.message, "desktop refused to open the file");
      }
      assert.deepEqual(entries.map((entry) => entry.outcome), ["dispatch_pending", "browser_fallback", "dispatch_pending", "failed"]);
    } finally {
      await f.cleanup();
    }
  });

  it("fails closed when intent auditing fails and reports a post-dispatch audit failure", async () => {
    const f = await fixture();
    try {
      let calls = 0;
      const opener = async () => { calls++; };
      const before = await openWorkspaceFileExternally({ workspaceDir: f.root, path: "src/a.ts", canOpenExternally: () => true, opener, audit: () => { throw new Error("disk full"); } });
      assert.deepEqual(before, { ok: false, code: "AUDIT_FAILED", message: "The request could not be audited; the file was not dispatched.", dispatched: false });
      assert.equal(calls, 0);
      const denied = await openWorkspaceFileExternally({ workspaceDir: f.root, path: "../outside.txt", audit: () => { throw new Error("disk full"); } });
      assert.equal(denied.ok, false);
      if (!denied.ok) assert.equal(denied.code, "AUDIT_FAILED");
      const sinkFailure = await openWorkspaceFileExternally({ workspaceDir: f.root, path: "src/a.ts", canOpenExternally: () => true, opener, audit: createFileOpenAuditSink(f.outside) });
      assert.equal(sinkFailure.ok, false);
      if (!sinkFailure.ok) assert.equal(sinkFailure.code, "AUDIT_FAILED");
      assert.equal(calls, 0);
      let writes = 0;
      const after = await openWorkspaceFileExternally({ workspaceDir: f.root, path: "src/a.ts", canOpenExternally: () => true, opener, audit: () => { if (++writes === 2) throw new Error("disk full"); } });
      assert.deepEqual(after, { ok: false, code: "AUDIT_FAILED", message: "The opener was started, but its outcome could not be audited.", dispatched: true });
      assert.equal(calls, 1);
    } finally { await f.cleanup(); }
  });

  it("writes JSONL audit entries when a data directory sink is configured", async () => {
    const f = await fixture();
    const dataDir = await mkdtemp(join(tmpdir(), "webui-file-open-audit-"));
    try {
      await openWorkspaceFileExternally({
        workspaceDir: f.root,
        path: "src/a.ts",
        canOpenExternally: () => true,
        opener: async () => undefined,
        audit: createFileOpenAuditSink(dataDir),
      });
      const raw = await readFile(
        join(dataDir, "audit", "open-external.jsonl"),
        "utf8",
      );
      const line = JSON.parse(raw.trim().split("\n")[1]!) as OpenExternalAuditEntry;
      assert.equal(line.outcome, "dispatched");
      assert.equal(line.requestedPath, "src/a.ts");
    } finally {
      await f.cleanup();
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});
