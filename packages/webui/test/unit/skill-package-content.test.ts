// The server-side skill package reader, applied to every boundary it owns.
//
// This module is the one place in WebUI that fetches and decodes an untrusted
// archive, so its refusals are the test: each names itself, none of them throws an
// unnamed failure, and none of them answers "no content" where the real problem is
// a different one. The archive is built here rather than downloaded, so the cases
// run without a network and cover shapes a live package would rarely show.

import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

import {
  SKILL_PACKAGE_CACHE_ENTRIES,
  SKILL_PACKAGE_MAX_BYTES,
  SKILL_PACKAGE_MAX_REDIRECTS,
  SkillPackageContentError,
  clearSkillPackageContentCache,
  isBlockedAddress,
  readSkillPackageContent,
  type SkillPackageContentDeps,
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

/** Every host resolves to one public address; the guard is exercised separately. */
const PUBLIC_HOSTS: SkillPackageContentDeps["resolveHost"] = async () => [
  { address: "203.0.113.10" },
];
const read = (
  sourceUrl: string,
  deps: SkillPackageContentDeps = {},
): Promise<string> =>
  readSkillPackageContent({ sourceUrl }, { resolveHost: PUBLIC_HOSTS, ...deps });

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
    await expect(read(SOURCE, { fetchImpl })).resolves.toBe(body);
  });

  it("refuses a package with no SKILL.md, and says which failure it is", async () => {
    clearSkillPackageContentCache();
    const { fetchImpl } = serving(zipOf([{ path: "demo/README.md", body: "hi" }]));
    await expect(
      read(SOURCE, { fetchImpl }),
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
      read(SOURCE, { fetchImpl }),
    ).rejects.toMatchObject({ code: "SKILL_MD_AMBIGUOUS" });
  });

  it("refuses an empty SKILL.md", async () => {
    clearSkillPackageContentCache();
    const { fetchImpl } = serving(zipOf([{ path: "SKILL.md", body: "   \n" }]));
    await expect(
      read(SOURCE, { fetchImpl }),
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
      read(SOURCE, { fetchImpl }),
    ).rejects.toMatchObject({ code: "PACKAGE_TOO_LARGE" });
  });

  it("names a failed fetch and a timeout apart", async () => {
    clearSkillPackageContentCache();
    const failing = (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    await expect(read(SOURCE, { fetchImpl: failing })).rejects.toMatchObject({
      code: "FETCH_FAILED",
    });

    clearSkillPackageContentCache();
    const slow = (async (_url: URL, init?: RequestInit) => {
      init?.signal?.throwIfAborted();
      await new Promise<void>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
      throw new Error("unreachable");
    }) as unknown as typeof fetch;
    await expect(read(SOURCE, { fetchImpl: slow, timeoutMs: 5 })).rejects.toMatchObject({
      code: "REQUEST_TIMEOUT",
    });
  });

  it("caches by source URL, bounded, and never caches a failure", async () => {
    clearSkillPackageContentCache();
    const archive = zipOf([{ path: "SKILL.md", body: "# cached" }]);
    const { fetchImpl, calls } = serving(archive);
    await read(SOURCE, { fetchImpl });
    await read(SOURCE, { fetchImpl });
    expect(calls()).toBe(1);

    // A different URL is a different answer.
    await read("https://example.invalid/other.zip", { fetchImpl });
    expect(calls()).toBe(2);

    // A failure is not remembered: the same URL is asked again.
    clearSkillPackageContentCache("https://example.invalid/broken.zip");
    const failing = (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    await expect(
      readSkillPackageContent(
        { sourceUrl: "https://example.invalid/broken.zip" },
        { fetchImpl: failing, resolveHost: PUBLIC_HOSTS },
      ),
    ).rejects.toBeInstanceOf(SkillPackageContentError);
    const retried = serving(archive);
    await readSkillPackageContent(
      { sourceUrl: "https://example.invalid/broken.zip" },
      { fetchImpl: retried.fetchImpl, resolveHost: PUBLIC_HOSTS },
    );
    expect(retried.calls()).toBe(1);
  });

  it("keeps the cache bounded to its declared size", async () => {
    clearSkillPackageContentCache();
    const archive = zipOf([{ path: "SKILL.md", body: "# bounded" }]);
    const { fetchImpl, calls } = serving(archive);
    for (let index = 0; index <= SKILL_PACKAGE_CACHE_ENTRIES; index += 1) {
      await read(`https://example.invalid/skill-${index}.zip`, { fetchImpl });
    }
    const total = calls();
    // The first entry has been evicted, so asking for it again re-reads.
    await read("https://example.invalid/skill-0.zip", { fetchImpl });
    expect(calls()).toBe(total + 1);
  });
});

describe("the download's address guard", () => {
  it.each([
    ["127.0.0.1"],
    ["127.1.2.3"],
    ["10.1.2.3"],
    ["172.16.4.5"],
    ["192.168.1.1"],
    ["169.254.169.254"],
    ["100.64.0.1"],
    ["0.0.0.0"],
    ["224.0.0.1"],
    ["::1"],
    ["::"],
    ["fd00::1"],
    ["fe80::1"],
    ["ff02::1"],
    ["::ffff:127.0.0.1"],
    ["::ffff:169.254.169.254"],
  ])("treats %s as unreachable", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    ["203.0.113.10"],
    ["8.8.8.8"],
    ["2606:4700:4700::1111"],
    ["::ffff:8.8.8.8"],
  ])("treats %s as public", (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });

  it.each([
    // The URL normalises ::ffff:127.0.0.1 to this hex form before the guard sees it.
    ["::ffff:7f00:1"],
    ["::ffff:a9fe:a9fe"],
    ["::127.0.0.1"],
    ["::7f00:1"],
    // NAT64 well-known and local-use prefixes.
    ["64:ff9b::7f00:1"],
    ["64:ff9b::a9fe:a9fe"],
    ["64:ff9b:1::7f00:1"],
    // 6to4 carries the IPv4 address in bytes 2..5.
    ["2002:7f00:1::1"],
    ["2002:a9fe:a9fe::1"],
    // Teredo stores the client's IPv4 inverted.
    ["2001:0:80ff:fffe::1"],
    ["2001:0:5601:5601::1"],
  ])("treats the embedded form %s as unreachable", (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    ["::ffff:808:808"],
    ["64:ff9b::808:808"],
    ["2002:808:808::1"],
    ["2001:4860:4860::8888"],
  ])("treats the embedded form %s as public", (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });

  it("refuses the URL forms of those embedded addresses without connecting", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(new Uint8Array(zipOf([{ path: "SKILL.md", body: "# x" }])));
    }) as unknown as typeof fetch;
    for (const sourceUrl of [
      // `[::ffff:127.0.0.1]` becomes `[::ffff:7f00:1]` in the URL.
      "https://[::ffff:127.0.0.1]/skill.zip",
      "https://[::ffff:a9fe:a9fe]/skill.zip",
      "https://[64:ff9b::7f00:1]/skill.zip",
      "https://[2002:7f00:1::1]/skill.zip",
    ]) {
      await expect(read(sourceUrl, { fetchImpl })).rejects.toMatchObject({
        code: "PRIVATE_ADDRESS",
      });
    }
    expect(calls).toBe(0);
  });

  it("binds each hop to the address it validated", async () => {
    // What pins the connection: the hop receives the resolved address, not the
    // name, so a second DNS answer cannot move the socket after the check.
    const archive = zipOf([{ path: "SKILL.md", body: "# pinned" }]);
    const hops: { readonly url: string; readonly address: string; readonly family: number }[] = [];
    await expect(
      readSkillPackageContent(
        { sourceUrl: "https://skill-pin.example.invalid/skill.zip" },
        {
          resolveHost: async () => [{ address: "203.0.113.10" }],
          pinnedRequest: async (url, pinned, signal) => {
            expect(signal).toBeInstanceOf(AbortSignal);
            hops.push({ url: url.href, address: pinned.address, family: pinned.family });
            return new Response(new Uint8Array(archive), {
              status: 200,
              headers: { "content-length": String(archive.byteLength) },
            });
          },
        },
      ),
    ).resolves.toBe("# pinned");
    expect(hops).toEqual([
      {
        url: "https://skill-pin.example.invalid/skill.zip",
        address: "203.0.113.10",
        family: 4,
      },
    ]);

    // A redirect re-resolves and re-pins, rather than reusing the first answer.
    clearSkillPackageContentCache();
    const resolved: string[] = [];
    const repinned: string[] = [];
    await readSkillPackageContent(
      { sourceUrl: "https://skill-pin.example.invalid/skill.zip" },
      {
        resolveHost: async (hostname) => {
          resolved.push(hostname);
          return [{ address: hostname === "cdn2.example.invalid" ? "203.0.113.11" : "203.0.113.10" }];
        },
        pinnedRequest: async (url, pinned) => {
          repinned.push(pinned.address);
          if (repinned.length === 1) {
            return new Response(null, {
              status: 302,
              headers: { location: "https://cdn2.example.invalid/skill.zip" },
            });
          }
          return new Response(new Uint8Array(archive), { status: 200 });
        },
      },
    );
    expect(resolved).toEqual(["skill-pin.example.invalid", "cdn2.example.invalid"]);
    expect(repinned).toEqual(["203.0.113.10", "203.0.113.11"]);
  });

  it("refuses a literal private host without fetching it", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(new Uint8Array(zipOf([{ path: "SKILL.md", body: "# x" }])));
    }) as unknown as typeof fetch;
    for (const sourceUrl of [
      "https://127.0.0.1/skill.zip",
      "https://10.0.0.5/skill.zip",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/skill.zip",
    ]) {
      await expect(read(sourceUrl, { fetchImpl })).rejects.toMatchObject({
        code: "PRIVATE_ADDRESS",
      });
    }
    expect(calls).toBe(0);
  });

  it("refuses localhost and a name that resolves to a private address", async () => {
    clearSkillPackageContentCache();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response("nope", { status: 200 });
    }) as unknown as typeof fetch;
    await expect(
      read("https://localhost/skill.zip", { fetchImpl }),
    ).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    await expect(
      read("https://anything.localhost/skill.zip", { fetchImpl }),
    ).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    // An allow-worthy public name can still resolve inside the network.
    await expect(
      read("https://skill-cdn.example.invalid/skill.zip", {
        fetchImpl,
        resolveHost: async () => [{ address: "10.0.0.7" }],
      }),
    ).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    // One blocked answer among several is enough.
    await expect(
      read("https://mixed.example.invalid/skill.zip", {
        fetchImpl,
        resolveHost: async () => [
          { address: "203.0.113.10" },
          { address: "::1" },
        ],
      }),
    ).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });
    expect(calls).toBe(0);
  });

  it("validates every redirect hop and follows a public chain", async () => {
    const archive = zipOf([{ path: "SKILL.md", body: "# redirected" }]);
    const seen: string[] = [];
    const fetchImpl = (async (input: URL) => {
      seen.push(String(input));
      if (seen.length === 1) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://cdn.example.invalid/step-2.zip" },
        });
      }
      return new Response(new Uint8Array(archive), {
        status: 200,
        headers: { "content-length": String(archive.byteLength) },
      });
    }) as unknown as typeof fetch;
    await expect(read("https://mirror.example.invalid/skill.zip", { fetchImpl })).resolves.toBe(
      "# redirected",
    );
    expect(seen).toHaveLength(2);

    // A hop into the loopback is refused even though the first URL was public.
    clearSkillPackageContentCache();
    const redirectToLocal = (async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/skill.zip" },
      })) as unknown as typeof fetch;
    await expect(
      read("https://mirror.example.invalid/skill.zip", { fetchImpl: redirectToLocal }),
    ).rejects.toMatchObject({ code: "INVALID_SOURCE_URL" });

    clearSkillPackageContentCache();
    const redirectToMetadata = (async () =>
      new Response(null, {
        status: 307,
        headers: { location: "https://169.254.169.254/latest/meta-data" },
      })) as unknown as typeof fetch;
    await expect(
      read("https://mirror.example.invalid/skill.zip", { fetchImpl: redirectToMetadata }),
    ).rejects.toMatchObject({ code: "PRIVATE_ADDRESS" });

    clearSkillPackageContentCache();
    const noLocation = (async () => new Response(null, { status: 302 })) as unknown as typeof fetch;
    await expect(
      read("https://mirror.example.invalid/skill.zip", { fetchImpl: noLocation }),
    ).rejects.toMatchObject({ code: "FETCH_FAILED" });
  });

  it("refuses a chain longer than the bound", async () => {
    let hops = 0;
    const looping = (async () => {
      hops += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://mirror.example.invalid/hop-${hops}.zip` },
      });
    }) as unknown as typeof fetch;
    await expect(
      read("https://mirror.example.invalid/skill.zip", { fetchImpl: looping }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REDIRECTS" });
    expect(hops).toBe(SKILL_PACKAGE_MAX_REDIRECTS + 1);
  });
});

describe("the production transport's lookup contract", () => {
  /**
   * A fake `node:https` request: it records what the transport passed and answers
   * with a real `Readable` body, so the pinned request maps a genuine stream.
   */
  function fakeHttpsRequest(options: {
    readonly status?: number;
    readonly headers?: Record<string, string>;
    readonly body?: Buffer;
    readonly fail?: Error;
  }) {
    const calls: {
      readonly options: Record<string, unknown>;
      readonly url?: string;
      readonly lookupAll: unknown;
      readonly lookupOne: unknown;
    }[] = [];
    const request = ((url: URL, init: Record<string, unknown>, onResponse: (message: unknown) => void) => {
      const call = {
        options: init,
        url: String(url),
        lookupAll: undefined as unknown,
        lookupOne: undefined as unknown,
      };
      calls.push(call);
      const lookup = init.lookup as (
        host: string,
        options: { all?: boolean },
        callback: (...args: unknown[]) => void,
      ) => void;
      lookup("skill-cdn.example.invalid", { all: true }, (...args: unknown[]) => {
        call.lookupAll = args;
      });
      lookup("skill-cdn.example.invalid", {}, (...args: unknown[]) => {
        call.lookupOne = args;
      });
      const emitter = new EventEmitter() as EventEmitter & {
        end: () => void;
        destroy: () => void;
      };
      emitter.end = () => {
        if (options.fail) {
          queueMicrotask(() => emitter.emit("error", options.fail));
          return;
        }
        const message = Readable.from([options.body ?? Buffer.alloc(0)]) as Readable & {
          statusCode: number;
          statusMessage: string;
          headers: Record<string, string>;
        };
        message.statusCode = options.status ?? 200;
        message.statusMessage = "OK";
        message.headers = options.headers ?? {};
        queueMicrotask(() => onResponse(message));
      };
      emitter.destroy = () => undefined;
      return emitter;
    }) as unknown as typeof import("node:https").request;
    return { request, calls };
  }

  it("answers Node's `all` lookup with an array and the single one with a string", async () => {
    // Node 26 asks with `{ all: true }`; answering the string form there raises
    // ERR_INVALID_IP_ADDRESS, which is how a real download used to fail.
    const { request, calls } = fakeHttpsRequest({ body: Buffer.alloc(0) });
    await expect(
      read(
        "https://skill-cdn.example.invalid/skill.zip",
        { httpsRequest: request, resolveHost: async () => [{ address: "203.0.113.10" }] },
      ),
    ).rejects.toMatchObject({ code: "PACKAGE_UNREADABLE" });

    const [call] = calls;
    expect(call?.lookupAll).toEqual([null, [{ address: "203.0.113.10", family: 4 }]]);
    expect(call?.lookupOne).toEqual([null, "203.0.113.10", 4]);
  });

  it("pins each request, never shares a socket, and keeps the host name for TLS", async () => {
    const archive = zipOf([{ path: "SKILL.md", body: "# real" }]);
    const { request, calls } = fakeHttpsRequest({
      body: archive,
      headers: { "content-length": String(archive.byteLength) },
    });
    await expect(
      read("https://skill-cdn.example.invalid/skill.zip", {
        httpsRequest: request,
        resolveHost: async () => [{ address: "203.0.113.10" }],
      }),
    ).resolves.toBe("# real");
    expect(calls[0]).toMatchObject({
      url: "https://skill-cdn.example.invalid/skill.zip",
      options: {
        method: "GET",
        servername: "skill-cdn.example.invalid",
        agent: false,
        headers: {
          host: "skill-cdn.example.invalid",
          "user-agent": "mcode-webui-skill-package",
        },
      },
    });
  });

  it("drops an IPv6 literal's brackets before SNI and certificate matching", async () => {
    const { request, calls } = fakeHttpsRequest({ body: Buffer.alloc(0) });
    // The guard names the address; the host keeps the literal so the URL is valid.
    await expect(
      read("https://[2606:4700:4700::1111]/skill.zip", {
        httpsRequest: request,
        resolveHost: async () => [{ address: "2606:4700:4700::1111" }],
      }),
    ).rejects.toMatchObject({ code: "PACKAGE_UNREADABLE" });
    expect(calls[0]?.options.servername).toBe("2606:4700:4700::1111");
  });

  it("cancels a redirect's body instead of leaving its socket to time out", async () => {
    const redirectBodies: Readable[] = [];
    const request = ((url: URL, _init: unknown, onResponse: (message: unknown) => void) => {
      const emitter = new EventEmitter() as EventEmitter & { end: () => void; destroy: () => void };
      emitter.end = () => {
        const host = new URL(String(url)).hostname;
        if (host === "mirror.example.invalid") {
          const body = Readable.from([Buffer.from("redirect body nobody reads")]);
          redirectBodies.push(body);
          const message = body as Readable & {
            statusCode: number;
            statusMessage: string;
            headers: Record<string, string>;
          };
          message.statusCode = 302;
          message.statusMessage = "Found";
          message.headers = { location: "https://cdn2.example.invalid/final.zip" };
          queueMicrotask(() => onResponse(message));
          return;
        }
        const archive = zipOf([{ path: "SKILL.md", body: "# redirected" }]);
        const body = Readable.from([archive]) as Readable & {
          statusCode: number;
          statusMessage: string;
          headers: Record<string, string>;
        };
        body.statusCode = 200;
        body.statusMessage = "OK";
        body.headers = { "content-length": String(archive.byteLength) };
        queueMicrotask(() => onResponse(body));
      };
      emitter.destroy = () => undefined;
      return emitter;
    }) as unknown as typeof import("node:https").request;

    await expect(
      read("https://mirror.example.invalid/skill.zip", {
        httpsRequest: request,
        resolveHost: async () => [{ address: "203.0.113.10" }],
      }),
    ).resolves.toBe("# redirected");
    // The unread redirect body was released, not left holding its socket.
    expect(redirectBodies).toHaveLength(1);
    expect(redirectBodies[0]?.destroyed).toBe(true);
  });
});

describe("the download's size bound while streaming", () => {
  it("stops a body that declares no length at the bound", async () => {
    // No `content-length`: the early refusal cannot fire, so the stream must.
    let served = 0;
    const chunk = new Uint8Array(64 * 1024).fill(0x20);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        served += chunk.byteLength;
        controller.enqueue(chunk);
        // Far more than the bound, and it never ends on its own.
        if (served > SKILL_PACKAGE_MAX_BYTES * 2) controller.close();
      },
    });
    const fetchImpl = (async () =>
      new Response(stream, { status: 200 })) as unknown as typeof fetch;
    await expect(read(SOURCE, { fetchImpl })).rejects.toMatchObject({
      code: "PACKAGE_TOO_LARGE",
    });
    // It stopped near the bound rather than reading everything on offer.
    expect(served).toBeLessThan(SKILL_PACKAGE_MAX_BYTES * 2);
  });

  it("still reads a body whose declared length is honest", async () => {
    const archive = zipOf([{ path: "SKILL.md", body: "# streamed" }]);
    const fetchImpl = (async () =>
      new Response(new Uint8Array(archive), {
        status: 200,
        headers: { "content-length": String(archive.byteLength) },
      })) as unknown as typeof fetch;
    await expect(read(SOURCE, { fetchImpl })).resolves.toBe("# streamed");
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
