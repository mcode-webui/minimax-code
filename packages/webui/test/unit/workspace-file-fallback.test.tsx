// Browser fallback for a workspace file whose OS application cannot be opened.
//
// A browser cannot call the operating system's default application; the P3/P5d
// external-open seam is not in this branch. What this pins is the fallback that
// remains: a download link when the host serves the file URL, and explicit copy
// pointing at that limitation when even the download URL is absent.

import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  WEBUI_WORKSPACE_FILE_FALLBACK_COPY,
  WorkspaceFileFallbackAction,
  webuiWorkspaceFileFallback,
} from "../../src/client/features/workspace/ui/WorkspaceFileFallbackAction.js";

const FILE_URL = "http://127.0.0.1:8787/workspace-file?dir=%2Fwork&path=a%2Freport.pdf&token=t";

describe("the workspace file browser fallback", () => {
  it("decides between a download link and the unavailable explanation", () => {
    expect(webuiWorkspaceFileFallback(FILE_URL)).toEqual({
      kind: "download",
      label: "下载",
      title: WEBUI_WORKSPACE_FILE_FALLBACK_COPY.openTitle,
      href: FILE_URL,
    });
    const unavailable = webuiWorkspaceFileFallback(undefined);
    expect(unavailable).toEqual({
      kind: "unavailable",
      label: "下载",
      title: WEBUI_WORKSPACE_FILE_FALLBACK_COPY.openTitle,
      message: WEBUI_WORKSPACE_FILE_FALLBACK_COPY.downloadUnavailable,
    });
    // The copy names both facts the browser cannot do: call the OS application,
    // and offer a download when no URL is wired.
    expect(unavailable.kind === "unavailable" ? unavailable.message : "").toContain(
      "浏览器无法调用系统应用打开文件",
    );
    expect(unavailable.kind === "unavailable" ? unavailable.message : "").toContain(
      "复制工作区路径",
    );
  });

  it("renders a same-origin download link carrying the file name", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkspaceFileFallbackAction, {
        path: "a/report.pdf",
        fileUrl: FILE_URL,
        onUnavailable: () => undefined,
      }),
    );
    expect(markup).toContain('data-testid="workspace-file-download"');
    expect(markup).toContain(`href="${FILE_URL.replaceAll("&", "&amp;")}"`);
    expect(markup).toContain('download="report.pdf"');
    expect(markup).toContain(WEBUI_WORKSPACE_FILE_FALLBACK_COPY.openTitle);
    expect(markup).toContain(">下载</a>");
  });

  it("renders a reportable button when no download URL exists", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkspaceFileFallbackAction, {
        path: "a/report.pdf",
        onUnavailable: () => undefined,
      }),
    );
    expect(markup).toContain('data-testid="workspace-file-download"');
    expect(markup).toContain('type="button"');
    expect(markup).toContain(WEBUI_WORKSPACE_FILE_FALLBACK_COPY.openTitle);
    expect(markup).not.toContain("href=");
    expect(markup).toContain(">下载</button>");
  });

  it("uses the P3 OS open seam beside the browser download fallback", () => {
    const markup = renderToStaticMarkup(
      createElement(WorkspaceFileFallbackAction, {
        path: "a/report.pdf",
        fileUrl: FILE_URL,
        openExternally: () => undefined,
        onUnavailable: () => undefined,
      }),
    );
    expect(markup).toContain('data-testid="workspace-open-external"');
    expect(markup).toContain('aria-label="在系统中打开"');
    expect(markup).toContain('data-testid="workspace-file-download"');
    expect(markup).toContain('title="下载文件"');
  });
});
