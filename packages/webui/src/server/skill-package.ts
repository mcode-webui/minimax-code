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
import { isIP } from "node:net";
import { createRequire } from "node:module";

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
  ) {
    super(message);
    this.name = "SkillPackageContentError";
  }
}

/** Where one host name resolves, as the guard reads it. */
export type SkillPackageAddressLookup = (
  hostname: string,
) => Promise<readonly { readonly address: string }[]>;

export interface SkillPackageContentDeps {
  /** Injected so a test never reaches the network. */
  readonly fetchImpl?: typeof fetch;
  /** Injected so a test can say what a host resolves to without touching DNS. */
  readonly resolveHost?: SkillPackageAddressLookup;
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
  const fetchImpl = deps.fetchImpl ?? fetch;
  const resolveHost = deps.resolveHost ?? defaultResolveHost;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let bytes: Buffer;
  try {
    const response = await fetchFollowingRedirects(url, {
      fetchImpl,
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
    readonly fetchImpl: typeof fetch;
    readonly resolveHost: SkillPackageAddressLookup;
    readonly signal: AbortSignal;
  },
): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= SKILL_PACKAGE_MAX_REDIRECTS; hop += 1) {
    await assertPublicHost(current, deps.resolveHost);
    let response: Response;
    try {
      response = await deps.fetchImpl(current, {
        signal: deps.signal,
        redirect: "manual",
      });
    } catch {
      throw new SkillPackageContentError(
        deps.signal.aborted ? "REQUEST_TIMEOUT" : "FETCH_FAILED",
        deps.signal.aborted
          ? "Skill package download timed out."
          : "Skill package download failed.",
      );
    }
    if (response.status >= 300 && response.status < 400) {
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
): Promise<void> {
  const hostname = url.hostname.replace(/^\[|\]$/gu, "");
  if (isIP(hostname) !== 0) {
    if (isBlockedAddress(hostname)) {
      throw new SkillPackageContentError(
        "PRIVATE_ADDRESS",
        "Skill package URL resolves to a private or local address.",
      );
    }
    return;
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
}

const BLOCKED_HOSTNAMES = new Set(["localhost", "localhost.localdomain", "metadata"]);

function isBlockedHostname(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/u, "");
  return BLOCKED_HOSTNAMES.has(name) || name.endsWith(".localhost");
}

/**
 * Whether one address is unreachable on purpose: loopback, private, link-local,
 * carrier-grade NAT, unique-local IPv6, multicast, or an IPv4 form embedded in
 * IPv6.
 */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isBlockedIpv4(address);
  if (family === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/u.exec(lower);
    if (mapped) return isBlockedIpv4(mapped[1]!);
    if (lower === "::1" || lower === "::") return true;
    const first = Number.parseInt(lower.split(":")[0] || "0", 16);
    // fc00::/7 unique-local, fe80::/10 link-local, ff00::/8 multicast.
    if ((first & 0xfe00) === 0xfc00) return true;
    if ((first & 0xffc0) === 0xfe80) return true;
    if ((first & 0xff00) === 0xff00) return true;
    return false;
  }
  // Not an address at all: refuse rather than treat it as public.
  return true;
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
