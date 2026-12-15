// Browser-side fallback for a workspace file whose OS application cannot be opened.
//
// A browser cannot call the operating system's default application. The desktop
// (and the future P3/P5d external-open seam) owns that gesture, allowlist and
// audit; here the file stays reachable two ways the browser does support: the
// existing workspace-file URL as a download, or an explicit message telling the
// person to copy the path when even that URL is absent. Saying nothing would
// make the browser limitation look like a broken file.

import type { ReactElement } from "react";
import type { MouseEvent } from "react";

import { basenamePath } from "../../../projection/common/paths.js";
import { WebuiButton } from "../../../ui/button.js";

/** The browser-visible copy for the two external-open fallback states. */
export const WEBUI_WORKSPACE_FILE_FALLBACK_COPY = {
  openTitle: "浏览器无法调用系统应用打开文件；可下载后在本地应用中打开。",
  downloadUnavailable:
    "浏览器无法调用系统应用打开文件，当前宿主也没有提供文件下载地址；请复制工作区路径后手动打开。",
} as const;

export type WebuiWorkspaceFileFallback =
  | {
      readonly kind: "download";
      readonly label: string;
      readonly title: string;
      readonly href: string;
    }
  | {
      readonly kind: "unavailable";
      readonly label: string;
      readonly title: string;
      readonly message: string;
    };

/** The one decision the fallback control makes: download link, or explain why not. */
export function webuiWorkspaceFileFallback(fileUrl: string | undefined): WebuiWorkspaceFileFallback {
  const label = "下载";
  if (fileUrl) {
    return {
      kind: "download",
      label,
      title: WEBUI_WORKSPACE_FILE_FALLBACK_COPY.openTitle,
      href: fileUrl,
    };
  }
  return {
    kind: "unavailable",
    label,
    title: WEBUI_WORKSPACE_FILE_FALLBACK_COPY.openTitle,
    message: WEBUI_WORKSPACE_FILE_FALLBACK_COPY.downloadUnavailable,
  };
}

export interface WorkspaceFileFallbackActionProps {
  readonly path: string;
  /** The streamable workspace-file URL, when the host provides one. */
  readonly fileUrl?: string;
  /** Called when the browser fallback itself is unavailable (no URL to download). */
  readonly onUnavailable: (message: string) => void;
}

/**
 * Renders the download fallback beside the file preview.
 *
 * With a URL it is a same-origin download link labelled with the file name; without
 * one it stays a button so the missing URL is reported once, as the shared error
 * copy, instead of a disabled control that cannot explain itself.
 */
export function WorkspaceFileFallbackAction({
  path,
  fileUrl,
  onUnavailable,
}: WorkspaceFileFallbackActionProps): ReactElement {
  const downloadName = basenamePath(path) || "file";
  const fallback = webuiWorkspaceFileFallback(fileUrl);
  if (fallback.kind === "download") {
    return (
      <a
        className="webui-workspace-panel-action webui-workspace-download-link"
        href={fallback.href}
        download={downloadName}
        title={fallback.title}
        data-testid="workspace-file-download"
      >
        {fallback.label}
      </a>
    );
  }
  return (
    <WebuiButton
      variant="quiet-action"
      size="inline"
      className="webui-workspace-panel-action"
      type="button"
      title={fallback.title}
      data-testid="workspace-file-download"
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        onUnavailable(fallback.message);
      }}
    >
      {fallback.label}
    </WebuiButton>
  );
}
