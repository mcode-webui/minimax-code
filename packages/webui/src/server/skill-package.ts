// Reading a skill's `SKILL.md` out of its published package.
//
// A marketplace skill's list entry carries a name, a description and a source
// URL — not its body. The body lives inside the package the URL points at, and
// the browser cannot read it (CORS, and the archive would have to be decoded
// there), so this process fetches the package and hands back the one file the
// detail needs.
//
// What this module owns is the policy, not the format: `yauzl` walks the archive
// (the same dependency and the same `require` pattern the workspace-archive
// reader uses), and this module decides what a usable answer is —
//
//   * only `https` sources are fetched, and every hop — the source and each
//     redirect — must resolve entirely to public addresses, so the loopback, the
//     private ranges, the link-local metadata address and their IPv6 forms are
//     never reachable from a page's request;
//   * the body is read as a stream with the bound enforced per chunk, so a response
//     that declares no length cannot be buffered into memory past the limit;
//   * exactly one `SKILL.md` must exist at any depth (the skill root's own file),
//     because two of them means the archive is not one skill;
//   * content that is empty after trimming is not an answer;
//   * the answer is cached by URL, bounded, and a failure is never cached.
//
// Every refusal names itself, so the surface can say why instead of showing an
// empty preview.

import { lookup } from "node:dns/promises";
import { request as nodeHttpsRequest } from "node:https";
import { isIP } from "node:net";
import { createRequire } from "node:module";
import { Readable } from "node:stream";

const require = createRequire(import.meta.url);

/** The package bound: a skill package that exceeds this is not a skill package. */
export const SKILL_PACKAGE_MAX_BYTES = 10 * 1024 * 1024;
/** How many answers the cache keeps; oldest first out. */
export const SKILL_PACKAGE_CACHE_ENTRIES = 30;
/** One fetch, bounded. */
export const SKILL_PACKAGE_TIMEOUT_MS = 15_000;
/** How many redirects one download may follow before it is refused. */
export const SKILL_PACKAGE_MAX_REDIRECTS = 5;

export type SkillPackageContentFailureCode =
  | "INVALID_SOURCE_URL"
  | "FETCH_FAILED"
  | "PACKAGE_TOO_LARGE"
  | "PACKAGE_UNREADABLE"
  | "SKILL_MD_MISSING"
  | "SKILL_MD_AMBIGUOUS"
  | "SKILL_MD_EMPTY"
  | "REQUEST_TIMEOUT"
  | "PRIVATE_ADDRESS"
  | "TOO_MANY_REDIRECTS";

export class SkillPackageContentError extends Error {
  constructor(
    readonly code: SkillPackageContentFailureCode,
    message: string,
    options?: { readonly cause?: unknown } | Error,
  ) {
    super(message, options as ErrorOptions | undefined);
    this.name = "SkillPackageContentError";
  }
}

/** Where one host name resolves, as the guard reads it. */
export type SkillPackageAddressLookup = (
  hostname: string,
) => Promise<readonly { readonly address: string }[]>;

/** `node:https`'s request function, narrowed to what this module passes it. */
export type HttpsRequestFn = typeof nodeHttpsRequest;

/** The one address a hop is allowed to connect to, pinned after validation. */
export interface PinnedAddress {
  readonly address: string;
  readonly family: number;
}

/**
 * One hop's transport, given the address it must connect to.
 *
 * Separate from the URL on purpose: the socket is bound to the address the guard
 * validated, so a second DNS answer (rebinding) cannot move the connection
 * between the check and the request.
 */
export type SkillPackageHopRequest = (
  url: URL,
  pinned: PinnedAddress,
  signal: AbortSignal,
) => Promise<Response>;

export interface SkillPackageContentDeps {
  /** Injected so a test never reaches the network. */
  readonly fetchImpl?: typeof fetch;
  /** Injected so a test can say what a host resolves to without touching DNS. */
  readonly resolveHost?: SkillPackageAddressLookup;
  /** Injected so a test can watch the pinned address a hop receives. */
  readonly pinnedRequest?: SkillPackageHopRequest;
  /**
   * Injected so a test can drive the production transport itself.
   *
   * `pinnedHttpsRequest` is the one path no fake can stand in for — its lookup
   * contract is what makes the address binding real — so it takes the request
   * function as a seam and a test supplies one that records what it was given.
   */
  readonly httpsRequest?: HttpsRequestFn;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
}

/** The minimal `yauzl` surface this module reads; typed locally like the archive reader. */
interface ZipFile {
  readonly entryCount: number;
  readEntry(): void;
  on(event: "entry", listener: (entry: ZipEntry) => void): unknown;
  on(event: "end", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  openReadStream(
    entry: ZipEntry,
    callback: (error: Error | null, stream?: NodeJS.ReadableStream) => void,
  ): void;
  close(): void;
}
interface ZipEntry {
  readonly fileName: string;
  readonly uncompressedSize: number;
}
interface ZipModule {
  fromBufferPromise(buffer: Buffer, options?: { lazyEntries?: boolean }): Promise<ZipFile>;
}

function loadZip(): ZipModule {
  return require("yauzl") as ZipModule;
}

/** Answers by source URL; a promise so two callers share one fetch. */
const cache = new Map<string, Promise<string>>();

/** Drop one cached answer, or all of them when no URL is named. */
export function clearSkillPackageContentCache(sourceUrl?: string): void {
  if (sourceUrl === undefined) cache.clear();
  else cache.delete(sourceUrl);
}

/**
 * The `SKILL.md` body for one published skill package.
 *
 * A cached answer is returned without touching the network; a failed read is
 * dropped from the cache so the next attempt asks again rather than replaying
 * the failure.
 */
export async function readSkillPackageContent(
  input: { readonly sourceUrl: string },
  deps: SkillPackageContentDeps = {},
): Promise<string> {
  const url = parseSourceUrl(input.sourceUrl);
  const key = url.href;
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = fetchAndExtract(url, deps, () => cache.delete(key));
  cache.set(key, pending);
  while (cache.size > SKILL_PACKAGE_CACHE_ENTRIES) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
  return pending;
}

function parseSourceUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new SkillPackageContentError("INVALID_SOURCE_URL", "Skill source URL is not a URL.");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new SkillPackageContentError(
      "INVALID_SOURCE_URL",
      "Skill source URL must be an https URL without credentials.",
    );
  }
  return url;
}

async function fetchAndExtract(
  url: URL,
  deps: SkillPackageContentDeps,
  onFailure: () => void,
): Promise<string> {
  try {
    return await fetchAndExtractOnce(url, deps);
  } catch (error) {
    onFailure();
    throw error;
  }
}

async function fetchAndExtractOnce(
  url: URL,
  deps: SkillPackageContentDeps,
): Promise<string> {
  const maxBytes = deps.maxBytes ?? SKILL_PACKAGE_MAX_BYTES;
  const timeoutMs = deps.timeoutMs ?? SKILL_PACKAGE_TIMEOUT_MS;
  const resolveHost = deps.resolveHost ?? defaultResolveHost;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let bytes: Buffer;
  try {
    const response = await fetchFollowingRedirects(url, {
      fetchImpl: deps.fetchImpl,
      pinnedRequest: deps.pinnedRequest,
      httpsRequest: deps.httpsRequest,
      resolveHost,
      signal: controller.signal,
    });
    const declared = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new SkillPackageContentError(
        "PACKAGE_TOO_LARGE",
        "Skill package is larger than the 10 MB limit.",
      );
    }
    bytes = await readBodyBounded(response, controller.signal, maxBytes);
  } finally {
    clearTimeout(timer);
  }
  return extractSkillMarkdown(bytes, maxBytes);
}

/**
 * One fetch, following redirects by hand.
 *
 * `redirect: "follow"` lets the request be redirected anywhere, which is exactly
 * what an address guard must see; each hop's `Location` is resolved, validated
 * and then fetched, so a public URL cannot redirect into the loopback.
 */
async function fetchFollowingRedirects(
  url: URL,
  deps: {
    readonly fetchImpl: typeof fetch | undefined;
    readonly pinnedRequest: SkillPackageHopRequest | undefined;
    readonly httpsRequest: HttpsRequestFn | undefined;
    readonly resolveHost: SkillPackageAddressLookup;
    readonly signal: AbortSignal;
  },
): Promise<Response> {
  let current = url;
  // A hop's transport is the pinned one unless a caller injected a plain fetch
  // (tests). Both receive the address the guard approved.
  const hop: SkillPackageHopRequest =
    deps.pinnedRequest ??
    (deps.fetchImpl
      ? (target, _pinned, signal) => deps.fetchImpl!(target, { signal, redirect: "manual" })
      : (target, pinned, signal) =>
          pinnedHttpsRequest(target, pinned, signal, deps.httpsRequest ?? nodeHttpsRequest));
  for (let hopIndex = 0; hopIndex <= SKILL_PACKAGE_MAX_REDIRECTS; hopIndex += 1) {
    const pinned = await assertPublicHost(current, deps.resolveHost);
    let response: Response;
    try {
      response = await hop(current, pinned, deps.signal);
    } catch (cause) {
      // The refusal stays generic for the client, while the cause stays attached
      // for this process's diagnostics.
      throw new SkillPackageContentError(
        deps.signal.aborted ? "REQUEST_TIMEOUT" : "FETCH_FAILED",
        deps.signal.aborted
          ? "Skill package download timed out."
          : "Skill package download failed.",
        { cause },
      );
    }
    if (response.status >= 300 && response.status < 400) {
      // The body of a redirect is of no interest and would otherwise hold the
      // socket open until the timeout.
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get("location");
      if (!location) {
        throw new SkillPackageContentError(
          "FETCH_FAILED",
          `Skill package download redirected without a location (status ${response.status}).`,
        );
      }
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new SkillPackageContentError(
          "INVALID_SOURCE_URL",
          "Skill package redirect is not a URL.",
        );
      }
      current = parseSourceUrl(next.href);
      continue;
    }
    if (!response.ok) {
      throw new SkillPackageContentError(
        "FETCH_FAILED",
        `Skill package download failed with status ${response.status}.`,
      );
    }
    return response;
  }
  throw new SkillPackageContentError(
    "TOO_MANY_REDIRECTS",
    `Skill package download redirected more than ${SKILL_PACKAGE_MAX_REDIRECTS} times.`,
  );
}

/**
 * Refuse a hop whose host is not entirely public.
 *
 * A host name is resolved first, because an allow-listed name can still point at
 * a private address; a literal address is checked directly. This is the same
 * check per hop, so the guard is about where the bytes come from rather than about
 * what the first URL looked like.
 *
 * It cannot close a DNS-rebinding race on its own — resolution and connection are
 * two moments — so the residual window is stated in the report rather than
 * implied to be closed.
 */
async function assertPublicHost(
  url: URL,
  resolveHost: SkillPackageAddressLookup,
): Promise<PinnedAddress> {
  const hostname = url.hostname.replace(/^\[|\]$/gu, "");
  if (isIP(hostname) !== 0) {
    if (isBlockedAddress(hostname)) {
      throw new SkillPackageContentError(
        "PRIVATE_ADDRESS",
        "Skill package URL resolves to a private or local address.",
      );
    }
    return { address: hostname, family: isIP(hostname) };
  }
  if (isBlockedHostname(hostname)) {
    throw new SkillPackageContentError(
      "PRIVATE_ADDRESS",
      "Skill package URL names a local host.",
    );
  }
  let addresses: readonly { readonly address: string }[];
  try {
    addresses = await resolveHost(hostname);
  } catch {
    throw new SkillPackageContentError(
      "FETCH_FAILED",
      "Skill package host could not be resolved.",
    );
  }
  if (addresses.length === 0) {
    throw new SkillPackageContentError(
      "FETCH_FAILED",
      "Skill package host could not be resolved.",
    );
  }
  for (const entry of addresses) {
    if (isBlockedAddress(entry.address)) {
      throw new SkillPackageContentError(
        "PRIVATE_ADDRESS",
        "Skill package URL resolves to a private or local address.",
      );
    }
  }
  const chosen = addresses[0]!;
  return { address: chosen.address, family: isIP(chosen.address) };
}

/**
 * The production hop: one HTTPS request whose socket is pinned to `pinned`.
 *
 * `lookup` is replaced with one that answers the validated address and nothing
 * else, and `servername`/`Host` keep the TLS identity and the virtual host the URL
 * names — so the certificate still has to match the name, while the connection
 * cannot be redirected to a second DNS answer between check and connect.
 */
async function pinnedHttpsRequest(
  url: URL,
  pinned: PinnedAddress,
  signal: AbortSignal,
  httpsRequest: HttpsRequestFn,
): Promise<Response> {
  // `url.hostname` keeps an IPv6 literal's brackets; SNI and certificate
  // matching take the bare address.
  const servername = url.hostname.replace(/^\[|\]$/gu, "");
  return new Promise<Response>((resolve, reject) => {
    const request = httpsRequest(
      url,
      {
        method: "GET",
        signal,
        servername,
        headers: { host: url.host, "user-agent": "mcode-webui-skill-package" },
        // A dedicated connection: a keep-alive socket from the shared agent could
        // already be bound to another address, which would defeat the pinning.
        agent: false,
        // Node asks with `{ all: true }` and expects an array; the single-answer
        // form is kept for callers that ask the other way. Returning the string
        // form for an `all` question is `ERR_INVALID_IP_ADDRESS`, which is how the
        // production path used to fail on every real download.
        lookup: (_hostname, options, callback) => {
          if (options && typeof options === "object" && (options as { all?: boolean }).all) {
            callback(null, [{ address: pinned.address, family: pinned.family }]);
            return;
          }
          callback(null, pinned.address, pinned.family);
        },
      },
      (response) => {
        const headers = new Headers();
        for (const [key, value] of Object.entries(response.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) for (const item of value) headers.append(key, item);
          else headers.set(key, value);
        }
        const body =
          response.statusCode === 204 || response.statusCode === 304
            ? null
            : (Readable.toWeb(response) as ReadableStream<Uint8Array>);
        resolve(
          new Response(body, {
            status: response.statusCode ?? 0,
            ...(response.statusMessage ? { statusText: response.statusMessage } : {}),
            headers,
          }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
}

const BLOCKED_HOSTNAMES = new Set(["localhost", "localhost.localdomain", "metadata"]);

function isBlockedHostname(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/u, "");
  return BLOCKED_HOSTNAMES.has(name) || name.endsWith(".localhost");
}

/**
 * Whether one address is unreachable on purpose.
 *
 * The IPv6 forms are parsed into bytes rather than matched as text: a URL is
 * normalised before it reaches this function (`https://[::ffff:127.0.0.1]`
 * becomes `[::ffff:7f00:1]`), so a text match on the dotted spelling misses
 * exactly the case an attacker would choose. Every way IPv4 can be carried
 * inside IPv6 is unwrapped and judged as the IPv4 address it stands for —
 * v4-mapped (`::ffff:0:0/96`), IPv4-compatible (`::/96`), NAT64 (`64:ff9b::/96`
 * and `64:ff9b:1::/48`), 6to4 (`2002::/16`) and Teredo (`2001::/32`, whose client
 * address is stored inverted).
 */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isBlockedIpv4(address);
  if (family === 6) {
    const bytes = ipv6ToBytes(address);
    if (!bytes) return true;
    if (bytes.every((byte) => byte === 0)) return true; // ::
    if (bytes.slice(0, 15).every((byte) => byte === 0) && bytes[15] === 1) return true; // ::1
    const first = bytes[0]!;
    // fc00::/7 unique-local, fe80::/10 link-local, ff00::/8 multicast.
    if ((first & 0xfe) === 0xfc) return true;
    if (first === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true;
    if (first === 0xff) return true;
    // ::ffff:0:0/96 and ::/96 carry an IPv4 address in the low 32 bits.
    const zeroPrefix = bytes.slice(0, 10).every((byte) => byte === 0);
    if (zeroPrefix && bytes[10] === 0xff && bytes[11] === 0xff) {
      return isBlockedIpv4(embeddedIpv4(bytes, 12));
    }
    if (bytes.slice(0, 12).every((byte) => byte === 0) && isBlockedIpv4(embeddedIpv4(bytes, 12))) {
      return true;
    }
    // ::ffff:0:0:0/96 is v4-mapped without a port; already covered by the pair below.
    // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64).
    if (
      bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b &&
      (bytes.slice(4, 12).every((byte) => byte === 0) ||
        (bytes[4] === 0x00 && bytes[5] === 0x01))
    ) {
      return isBlockedIpv4(embeddedIpv4(bytes, 12));
    }
    // 2002::/16 (6to4): the IPv4 address is bytes 2..5.
    if (bytes[0] === 0x20 && bytes[1] === 0x02) {
      if (isBlockedIpv4(embeddedIpv4(bytes, 2))) return true;
    }
    // 2001:0000::/32 (Teredo): the client's IPv4 is bytes 12..15, inverted.
    if (
      bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00
    ) {
      const inverted = bytes.slice(12, 16).map((byte) => byte ^ 0xff);
      if (isBlockedIpv4(embeddedIpv4(inverted, 0))) return true;
    }
    return false;
  }
  // Not an address at all: refuse rather than treat it as public.
  return true;
}

function embeddedIpv4(bytes: Uint8Array, offset: number): string {
  return `${bytes[offset]}.${bytes[offset + 1]}.${bytes[offset + 2]}.${bytes[offset + 3]}`;
}

/**
 * One IPv6 address as sixteen bytes, including `::` compression.
 *
 * Written out rather than delegated so the caller can reason about the exact
 * bytes a guard sees; `isIP` has already established that the text is an IPv6
 * address, so a failure here is treated as blocked.
 */
function ipv6ToBytes(address: string): Uint8Array | undefined {
  let text = address.toLowerCase();
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  if (text.includes("%")) return undefined;
  // A resolver may answer the dotted-mapped spelling (`::ffff:127.0.0.1`) while a
  // URL arrives in hex (`::ffff:7f00:1`); both are the same sixteen bytes, so the
  // dotted tail is rewritten into two groups before parsing.
  const dotted = /(^|:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(text);
  if (dotted) {
    const octets = dotted.slice(2, 6).map((part) => Number(part));
    if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return undefined;
    const high = ((octets[0]! << 8) | octets[1]!).toString(16);
    const low = ((octets[2]! << 8) | octets[3]!).toString(16);
    text = `${dotted[1] === ":" ? text.slice(0, dotted.index + 1) : ""}${high}:${low}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return undefined;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const tail = [...left, ...right];
  const bytes: number[] = [];
  const writeGroup = (group: string): boolean => {
    if (!/^[0-9a-f]{1,4}$/u.test(group)) return false;
    const value = Number.parseInt(group, 16);
    bytes.push((value >> 8) & 0xff, value & 0xff);
    return true;
  };
  for (const group of left) if (!writeGroup(group)) return undefined;
  const leftBytes = bytes.length;
  const compressed = halves.length === 2 ? 16 - leftBytes - right.length * 2 : 0;
  if (compressed < 0) return undefined;
  for (let index = 0; index < compressed; index += 1) bytes.push(0);
  for (const group of right) if (!writeGroup(group)) return undefined;
  if (bytes.length !== 16 && tail.length !== 0) return undefined;
  if (bytes.length !== 16) return undefined;
  return Uint8Array.from(bytes);
}

function isBlockedIpv4(address: string): boolean {
  const parts = address.split(".").map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // multicast and reserved
  return false;
}

async function defaultResolveHost(
  hostname: string,
): Promise<readonly { readonly address: string }[]> {
  const entries = await lookup(hostname, { all: true, verbatim: true });
  return entries.map((entry) => ({ address: entry.address }));
}

/**
 * The body, read as a stream with the bound enforced per chunk.
 *
 * `arrayBuffer()` reads the whole response before the size is known, so a server
 * that declares no length could push past the limit into memory first. Reading
 * chunks stops at the bound instead, and the declared length above is only an
 * early refusal, not the guard.
 */
async function readBodyBounded(
  response: Response,
  signal: AbortSignal,
  maxBytes: number,
): Promise<Buffer> {
  const body = response.body;
  if (!body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        throw new SkillPackageContentError(
          "PACKAGE_TOO_LARGE",
          "Skill package is larger than the 10 MB limit.",
        );
      }
      chunks.push(Buffer.from(chunk));
    }
  } catch (error) {
    if (error instanceof SkillPackageContentError) throw error;
    throw new SkillPackageContentError(
      signal.aborted ? "REQUEST_TIMEOUT" : "FETCH_FAILED",
      "Skill package download did not complete.",
    );
  }
  return Buffer.concat(chunks);
}

/** The one `SKILL.md` body inside the archive, refusing the ambiguous cases. */
async function extractSkillMarkdown(bytes: Buffer, maxBytes: number): Promise<string> {
  let zip: ZipFile;
  try {
    zip = await loadZip().fromBufferPromise(bytes, { lazyEntries: true });
  } catch {
    throw new SkillPackageContentError(
      "PACKAGE_UNREADABLE",
      "Skill package is not a readable zip archive.",
    );
  }
  // One lifetime for the whole read: the entry list is scanned first, then the
  // chosen entry's stream is read, and only then is the file closed. Closing
  // between the two makes every package look unreadable.
  try {
    const { matches, otherFiles } = await listEntries(zip);
    if (matches.length === 0) {
      throw new SkillPackageContentError(
        "SKILL_MD_MISSING",
        otherFiles === 0
          ? "Skill package is empty."
          : "Skill package does not contain a SKILL.md.",
      );
    }
    if (matches.length > 1) {
      throw new SkillPackageContentError(
        "SKILL_MD_AMBIGUOUS",
        "Skill package contains more than one SKILL.md.",
      );
    }
    const entry = matches[0]!;
    if (entry.uncompressedSize > maxBytes) {
      throw new SkillPackageContentError(
        "PACKAGE_TOO_LARGE",
        "SKILL.md is larger than the 10 MB limit.",
      );
    }
    const text = await readEntryText(zip, entry);
    if (!text.trim()) {
      throw new SkillPackageContentError("SKILL_MD_EMPTY", "SKILL.md is empty.");
    }
    return text;
  } finally {
    zip.close();
  }
}

/** One entry's bytes, read as text. */
function readEntryText(zip: ZipFile, entry: ZipEntry): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(
          new SkillPackageContentError("PACKAGE_UNREADABLE", "SKILL.md could not be read."),
        );
        return;
      }
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer | string) =>
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk),
      );
      stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      stream.on("error", () =>
        reject(
          new SkillPackageContentError("PACKAGE_UNREADABLE", "SKILL.md could not be read."),
        ),
      );
    });
  });
}

/** Walk the central directory once, keeping the `SKILL.md` entries and a file count. */
function listEntries(zip: ZipFile): Promise<{ matches: ZipEntry[]; otherFiles: number }> {
  const matches: ZipEntry[] = [];
  let otherFiles = 0;
  return new Promise((resolve, reject) => {
    zip.on("entry", (entry: ZipEntry) => {
      if (!isDirectory(entry.fileName)) {
        otherFiles += 1;
        if (basename(entry.fileName).toLowerCase() === "skill.md") matches.push(entry);
      }
      zip.readEntry();
    });
    zip.on("end", () => resolve({ matches, otherFiles }));
    zip.on("error", () =>
      reject(
        new SkillPackageContentError(
          "PACKAGE_UNREADABLE",
          "Skill package is not a readable zip archive.",
        ),
      ),
    );
    zip.readEntry();
  });
}

function isDirectory(name: string): boolean {
  return name.endsWith("/");
}

function basename(name: string): string {
  const parts = name.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}
