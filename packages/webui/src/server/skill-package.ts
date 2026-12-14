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
//   * only `https` sources are fetched;
//   * a package larger than the bound is refused before it is decoded;
//   * exactly one `SKILL.md` must exist at any depth (the skill root's own file),
//     because two of them means the archive is not one skill;
//   * content that is empty after trimming is not an answer;
//   * the answer is cached by URL, bounded, and a failure is never cached.
//
// Every refusal names itself, so the surface can say why instead of showing an
// empty preview.

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** The package bound: a skill package that exceeds this is not a skill package. */
export const SKILL_PACKAGE_MAX_BYTES = 10 * 1024 * 1024;
/** How many answers the cache keeps; oldest first out. */
export const SKILL_PACKAGE_CACHE_ENTRIES = 30;
/** One fetch, bounded. */
export const SKILL_PACKAGE_TIMEOUT_MS = 15_000;

export type SkillPackageContentFailureCode =
  | "INVALID_SOURCE_URL"
  | "FETCH_FAILED"
  | "PACKAGE_TOO_LARGE"
  | "PACKAGE_UNREADABLE"
  | "SKILL_MD_MISSING"
  | "SKILL_MD_AMBIGUOUS"
  | "SKILL_MD_EMPTY"
  | "REQUEST_TIMEOUT";

export class SkillPackageContentError extends Error {
  constructor(
    readonly code: SkillPackageContentFailureCode,
    message: string,
  ) {
    super(message);
    this.name = "SkillPackageContentError";
  }
}

export interface SkillPackageContentDeps {
  /** Injected so a test never reaches the network. */
  readonly fetchImpl?: typeof fetch;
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let bytes: Buffer;
  try {
    let response: Response;
    try {
      response = await fetchImpl(url, { signal: controller.signal, redirect: "follow" });
    } catch (error) {
      throw new SkillPackageContentError(
        controller.signal.aborted ? "REQUEST_TIMEOUT" : "FETCH_FAILED",
        controller.signal.aborted
          ? "Skill package download timed out."
          : "Skill package download failed.",
      );
    }
    if (!response.ok) {
      throw new SkillPackageContentError(
        "FETCH_FAILED",
        `Skill package download failed with status ${response.status}.`,
      );
    }
    const declared = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new SkillPackageContentError(
        "PACKAGE_TOO_LARGE",
        "Skill package is larger than the 10 MB limit.",
      );
    }
    try {
      bytes = Buffer.from(await response.arrayBuffer());
    } catch {
      throw new SkillPackageContentError(
        controller.signal.aborted ? "REQUEST_TIMEOUT" : "FETCH_FAILED",
        "Skill package download did not complete.",
      );
    }
    if (bytes.byteLength > maxBytes) {
      throw new SkillPackageContentError(
        "PACKAGE_TOO_LARGE",
        "Skill package is larger than the 10 MB limit.",
      );
    }
  } finally {
    clearTimeout(timer);
  }
  return extractSkillMarkdown(bytes, maxBytes);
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
