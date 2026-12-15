/**
 * The runtime sidebar state the WebUI rail renders from, over the real host:
 * the pinned items and sidebar-sections state read, a session pin/unpin write
 * that the next read observes, and the OS external-open seam with its audit.
 */
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createWebuiRuntimeHost } from "../../src/runtime/assembly.js";
import { createOperationRegistry } from "../../src/server/operation/operations.js";
import type { OpenExternalAuditEntry } from "../../src/server/file-open.js";
import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

const disposers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  try {
    for (const dispose of disposers.splice(0).reverse()) await dispose();
  } finally {
    vi.unstubAllEnvs();
    (await import("@mavis/config")).resetConfig();
  }
});

async function temporaryDataDir(prefix: string): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), prefix));
  disposers.push(() => removeRealHostDataDir(dataDir));
  await mkdir(join(dataDir, "workspace"), { recursive: true });
  return dataDir;
}

describe("runtime sidebar state over the real host", () => {
  it("reads runtime pins and sections, persists a session pin, and audits external opens", async () => {
    const dataDir = await temporaryDataDir("webui-sidebar-state-");
    const workspaceDir = join(dataDir, "workspace");
    await writeFile(join(dataDir, "config.yaml"), "{}\n", { mode: 0o600 });
    await writeFile(join(workspaceDir, "hello.txt"), "hello\n", "utf8");
    vi.stubEnv("MINIMAX_DATA_DIR", dataDir);
    const config = await import("@mavis/config");
    config.resetConfig();
    expect(config.getConfig().dataDir).toBe(dataDir);

    const audit: OpenExternalAuditEntry[] = [];
    const assembled = await createWebuiRuntimeHost({ dataDir, appVersion: "sidebar-state" });
    disposers.push(() => assembled.host.apiHost.close());
    const registry = createOperationRegistry(
      assembled.harnessPort,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        canOpenExternally: () => true,
        opener: async () => undefined,
        audit: (entry) => {
          audit.push(entry);
        },
      },
    );
    const call = async (name: string, body: unknown): Promise<unknown> => {
      const entry = registry.get(name);
      if (!entry) throw new Error(`${name} was not registered`);
      return ((await entry.handle({ requestId: `${name}-1` }, body)) as { body?: unknown })
        .body;
    };

    const initial = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
      sections: {
        sections: readonly unknown[];
        assignments: Record<string, string>;
        imported: boolean;
      };
    };
    expect(initial.pins).toEqual([]);
    expect(initial.sections.sections).toEqual([]);
    expect(initial.sections.imported).toBe(false);

    const created = (await call("createSession", {
      name: "main",
      workspaceDir,
    })) as { session?: { sessionId?: string } };
    const sessionId = created.session?.sessionId;
    expect(typeof sessionId).toBe("string");

    const pinned = await call("pinSidebarItem", {
      item_type: "session",
      id: sessionId,
      pinned: true,
    });
    expect(pinned).toMatchObject({ success: true, pinned: true });
    const afterPin = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
    };
    expect(afterPin.pins).toContainEqual({ item_type: "session", id: sessionId });

    await call("pinSidebarItem", {
      item_type: "session",
      id: sessionId,
      pinned: false,
    });
    const afterUnpin = (await call("getSidebarState", undefined)) as {
      pins: readonly { item_type: string; id: string }[];
    };
    expect(afterUnpin.pins).toEqual([]);

    const opened = await call("openExternal", {
      workspaceDir,
      path: "hello.txt",
    });
    expect(opened).toMatchObject({ ok: true, opened: true, path: "hello.txt" });
    const denied = await call("openExternal", {
      workspaceDir,
      path: "../outside.txt",
    });
    expect(denied).toMatchObject({ ok: false, code: "OUT_OF_WORKSPACE" });
    expect(audit.map((entry) => entry.outcome)).toEqual(["opened", "denied"]);
  }, 240_000);
});
