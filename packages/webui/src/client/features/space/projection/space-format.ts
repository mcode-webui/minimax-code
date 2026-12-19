import type { WebuiSpaceNode } from "../../../../shared/contracts/space.js";

/** Text previews read at most this many bytes; larger files stay downloadable. */
export const webuiSpacePreviewTextLimit = 256 * 1024;

export type WebuiSpacePreviewKind =
  | "text"
  | "image"
  | "pdf"
  | "audio"
  | "video"
  | "link"
  | "unsupported";

const IMAGE_EXTENSIONS = new Set([
  "avif",
  "bmp",
  "gif",
  "ico",
  "jpeg",
  "jpg",
  "png",
  "svg",
  "webp",
]);
const TEXT_EXTENSIONS = new Set([
  "csv",
  "css",
  "go",
  "htm",
  "html",
  "ini",
  "js",
  "json",
  "jsx",
  "log",
  "md",
  "py",
  "rs",
  "sh",
  "sql",
  "toml",
  "ts",
  "tsx",
  "txt",
  "xml",
  "yaml",
  "yml",
]);
const AUDIO_EXTENSIONS = new Set(["aac", "flac", "m4a", "mp3", "ogg", "wav"]);
const VIDEO_EXTENSIONS = new Set(["mov", "mp4", "ogv", "webm"]);

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function webuiSpacePreviewKind(node: WebuiSpaceNode): WebuiSpacePreviewKind {
  if (node.type === "folder") return "unsupported";
  if (node.link !== undefined) return "link";
  const mime = node.mimeType?.toLowerCase() ?? "";
  const extension = extensionOf(node.name);
  if (mime === "application/pdf" || extension === "pdf") return "pdf";
  if (mime.startsWith("image/") || IMAGE_EXTENSIONS.has(extension)) return "image";
  if (mime.startsWith("audio/") || AUDIO_EXTENSIONS.has(extension)) return "audio";
  if (mime.startsWith("video/") || VIDEO_EXTENSIONS.has(extension)) return "video";
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    TEXT_EXTENSIONS.has(extension)
  ) {
    return "text";
  }
  return "unsupported";
}

export function formatWebuiSpaceBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0]!;
  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index]!;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${unit}`;
}

export function formatWebuiSpaceTime(updatedAt: number): string {
  if (!Number.isFinite(updatedAt) || updatedAt <= 0) return "—";
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export interface WebuiSpaceBreadcrumb {
  readonly name: string;
  readonly path: string;
}

/** `/A/B/` -> [全部文件 `/`, A `/A/`, B `/A/B/`]. */
export function webuiSpaceBreadcrumbs(currentPath: string): readonly WebuiSpaceBreadcrumb[] {
  const segments = currentPath
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
  const crumbs: WebuiSpaceBreadcrumb[] = [{ name: "全部文件", path: "/" }];
  let accumulated = "";
  for (const segment of segments) {
    accumulated += `/${segment}`;
    crumbs.push({ name: segment, path: `${accumulated}/` });
  }
  return crumbs;
}

export const spaceCategories = [
  { value: "all", label: "全部" },
  { value: "favorites", label: "收藏" },
  { value: "image", label: "图片" },
  { value: "document", label: "文档" },
  { value: "media", label: "音视频" },
  { value: "folder", label: "文件夹" },
] as const;

export type SpaceCategory = typeof spaceCategories[number]["value"];

export const spaceSortOptions = [
  { value: "updated", label: "最近更新" },
  { value: "name", label: "文件名称" },
  { value: "size", label: "文件大小" },
];

// All three projections operate on loaded pages only. Favorites and search are
// fetched by the owner, so the server's paging offset remains the unfiltered count.
export function visibleSpaceItems(
  items: readonly WebuiSpaceNode[],
  category: SpaceCategory,
  sort: string,
): WebuiSpaceNode[] {
  return items.filter((item) => {
    if (category === "all" || category === "favorites") return true;
    if (category === "folder") return item.type === "folder";
    if (item.type === "folder") return false;
    const kind = webuiSpacePreviewKind(item);
    if (category === "image") return kind === "image";
    if (category === "media") return kind === "video" || kind === "audio";
    return kind === "text" || kind === "pdf" ||
      /^(?:docx?|xlsx?|pptx?|rtf|odt|ods|odp)$/u.test(extensionOf(item.name));
  }).sort((a, b) => {
    if (sort === "name") return a.name.localeCompare(b.name, "zh", { numeric: true });
    if (sort === "size") return (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1);
    return b.updatedAt - a.updatedAt;
  });
}
