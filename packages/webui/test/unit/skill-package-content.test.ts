// The server-side skill package reader, applied to every boundary it owns.
//
// This module is the one place in WebUI that fetches and decodes an untrusted
// archive, so its refusals are the test: each names itself, none of them throws an
// unnamed failure, and none of them answers "no content" where the real problem is
// a different one. The archive is built here rather than downloaded, so the cases
// run without a network and cover shapes a live package would rarely show.

import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

import {
  SKILL_PACKAGE_CACHE_ENTRIES,
  SKILL_PACKAGE_MAX_BYTES,
  SkillPackageContentError,
  clearSkillPackageContentCache,
  readSkillPackageContent,
} from "../../src/server/skill-package.js";

const require = createRequire(import.meta.url);

/** A stored (uncompressed) zip, written by hand so no fixture binary is committed. */
function zipOf(entries: readonly { path: string; body: string }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.path, "utf8");
    const body = Buffer.from(entry.body, "utf8");
    const crc = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(body.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(body.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + body.length;
  }
  const centralBytes = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBytes, end]);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]!;
  return (crc ^ 0xffffffff) >>> 0;
}

/** A fetch stub answering one archive, and counting the calls it served. */
function serving(bytes: Buffer): { fetchImpl: typeof fetch; calls: () => number } {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: { "content-length": String(bytes.byteLength) },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls: () => calls };
}

const SOURCE = "https://example.invalid/skills/demo.zip";

describe("the skill package reader", () => {
  it("answers the one SKILL.md body", async () => {
    clearSkillPackageContentCache();
    const body = "# Demo skill\n\nDoes one thing.";
    const { fetchImpl } = serving(
      zipOf([
        { path: "demo/SKILL.md", body },
        { path: "demo/reference.md", body: "reference" },
      ]),
    );
    await expect(readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl })).resolves.toBe(body);
  });

  it("refuses a package with no SKILL.md, and says which failure it is", async () => {
    clearSkillPackageContentCache();
    const { fetchImpl } = serving(zipOf([{ path: "demo/README.md", body: "hi" }]));
    await expect(
      readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl }),
    ).rejects.toMatchObject({ code: "SKILL_MD_MISSING" });
  });

  it("refuses a package with two SKILL.md files", async () => {
    clearSkillPackageContentCache();
    const { fetchImpl } = serving(
      zipOf([
        { path: "one/SKILL.md", body: "# one" },
        { path: "two/SKILL.md", body: "# two" },
      ]),
    );
    await expect(
      readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl }),
    ).rejects.toMatchObject({ code: "SKILL_MD_AMBIGUOUS" });
  });

  it("refuses an empty SKILL.md", async () => {
    clearSkillPackageContentCache();
    const { fetchImpl } = serving(zipOf([{ path: "SKILL.md", body: "   \n" }]));
    await expect(
      readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl }),
    ).rejects.toMatchObject({ code: "SKILL_MD_EMPTY" });
  });

  it("refuses a source that is not an https URL", async () => {
    for (const sourceUrl of ["http://example.invalid/x.zip", "not a url", "https://u:p@example.invalid/x.zip"]) {
      await expect(readSkillPackageContent({ sourceUrl })).rejects.toMatchObject({
        code: "INVALID_SOURCE_URL",
      });
    }
  });

  it("refuses a package over the bound before decoding it", async () => {
    clearSkillPackageContentCache();
    const body = Buffer.alloc(SKILL_PACKAGE_MAX_BYTES + 1, 0x20);
    const { fetchImpl } = serving(body);
    await expect(
      readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl }),
    ).rejects.toMatchObject({ code: "PACKAGE_TOO_LARGE" });
  });

  it("names a failed fetch and a timeout apart", async () => {
    clearSkillPackageContentCache();
    const failing = (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    await expect(
      readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl: failing }),
    ).rejects.toMatchObject({ code: "FETCH_FAILED" });

    clearSkillPackageContentCache();
    const slow = (async (_url: URL, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      await new Promise<void>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
      throw new Error("unreachable");
    }) as unknown as typeof fetch;
    await expect(
      readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl: slow, timeoutMs: 5 }),
    ).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
  });

  it("caches by source URL, bounded, and never caches a failure", async () => {
    clearSkillPackageContentCache();
    const archive = zipOf([{ path: "SKILL.md", body: "# cached" }]);
    const { fetchImpl, calls } = serving(archive);
    await readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl });
    await readSkillPackageContent({ sourceUrl: SOURCE }, { fetchImpl });
    expect(calls()).toBe(1);

    // A different URL is a different answer.
    await readSkillPackageContent({ sourceUrl: "https://example.invalid/other.zip" }, { fetchImpl });
    expect(calls()).toBe(2);

    // A failure is not remembered: the same URL is asked again.
    clearSkillPackageContentCache("https://example.invalid/broken.zip");
    const failing = (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    await expect(
      readSkillPackageContent({ sourceUrl: "https://example.invalid/broken.zip" }, { fetchImpl: failing }),
    ).rejects.toBeInstanceOf(SkillPackageContentError);
    const retried = serving(archive);
    await readSkillPackageContent(
      { sourceUrl: "https://example.invalid/broken.zip" },
      { fetchImpl: retried.fetchImpl },
    );
    expect(retried.calls()).toBe(1);
  });

  it("keeps the cache bounded to its declared size", async () => {
    clearSkillPackageContentCache();
    const archive = zipOf([{ path: "SKILL.md", body: "# bounded" }]);
    const { fetchImpl, calls } = serving(archive);
    for (let index = 0; index <= SKILL_PACKAGE_CACHE_ENTRIES; index += 1) {
      await readSkillPackageContent(
        { sourceUrl: `https://example.invalid/skill-${index}.zip` },
        { fetchImpl },
      );
    }
    const total = calls();
    // The first entry has been evicted, so asking for it again re-reads.
    await readSkillPackageContent(
      { sourceUrl: "https://example.invalid/skill-0.zip" },
      { fetchImpl },
    );
    expect(calls()).toBe(total + 1);
  });
});

describe("the skill package reader's module surface", () => {
  it("loads yauzl lazily, like the workspace archive reader", async () => {
    // Resolved per call so a missing optional dependency fails only when used.
    const source = require("node:fs").readFileSync(
      new URL("../../src/server/skill-package.ts", import.meta.url),
      "utf8",
    ) as string;
    expect(source).toContain('require("yauzl")');
  });
});
