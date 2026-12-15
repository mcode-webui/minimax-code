import type { IncomingMessage, ServerResponse } from "node:http";

import type { WebuiHarnessPort } from "../../runtime/port.js";
import { WEBUI_SPACE_MAX_UPLOAD_BYTES } from "../../shared/contracts/space.js";
import { parseByteRange } from "./workspace-file.js";
import { rejectHttp, respondJson } from "./responses.js";
import { readRequestBody } from "./session-transfer.js";

const SPACE_ERROR_STATUS: Readonly<Record<string, number>> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  NAME_CONFLICT: 409,
  CHANGED: 409,
  CONFIRM_INVALID: 409,
  NOT_ALLOWED: 403,
  TOO_LARGE: 413,
  QUOTA_EXCEEDED: 507,
  DEPTH_EXCEEDED: 409,
  CONTENT_VIOLATION: 400,
  RATE_LIMITED: 429,
  INVALID_ARGS: 400,
  capability_unavailable: 501,
};

function failureOf(error: unknown): { code: string; message: string } {
  const value = error as { readonly code?: unknown; readonly message?: unknown };
  const code = typeof value?.code === "string" && value.code
    ? value.code
    : "harness_error";
  const message = typeof value?.message === "string"
    ? value.message
    : String(error);
  return { code, message };
}

function respondSpaceFailure(response: ServerResponse, error: unknown): void {
  const failure = failureOf(error);
  const status = SPACE_ERROR_STATUS[failure.code] ?? 502;
  respondJson(response, status, failure);
}

function safeHeaderValue(value: string): string {
  return value.replace(/[\r\n]/gu, "");
}

function encodeFilename(name: string): string {
  return encodeURIComponent(safeHeaderValue(name));
}

/** Serve one Space file's bytes, with range support for media/text preview. */
export async function serveSpaceContent(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  port: WebuiHarnessPort,
): Promise<void> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    rejectHttp(response, 405, "Method Not Allowed");
    return;
  }
  const nodeId = url.searchParams.get("nodeId")?.trim();
  if (!nodeId) {
    rejectHttp(response, 400, "Missing nodeId");
    return;
  }
  if (!port.spaceContent) {
    respondJson(response, 501, {
      code: "capability_unavailable",
      message: "runtime host does not expose Space",
    });
    return;
  }
  let content;
  try {
    content = await port.spaceContent({ nodeId });
  } catch (error) {
    respondSpaceFailure(response, error);
    return;
  }
  const total = content.bytes.byteLength;
  const range = parseByteRange(request.headers.range, total);
  if (range === "invalid") {
    response.writeHead(416, { "Content-Range": `bytes */${total}` });
    response.end();
    return;
  }
  const start = range ? range.start : 0;
  const end = range ? range.end : total - 1;
  const download = url.searchParams.get("download");
  const mimeType = safeHeaderValue(
    content.mimeType || "application/octet-stream",
  );
  const disposition = download
    ? `attachment; filename*=UTF-8''${encodeFilename(download === "1" ? content.fileName : download)}`
    : `inline; filename*=UTF-8''${encodeFilename(content.fileName)}`;
  const headers: Record<string, string> = {
    "Content-Type": mimeType,
    "Content-Length": String(total === 0 ? 0 : Math.max(0, end - start + 1)),
    "Content-Disposition": disposition,
    "Cache-Control": "no-store",
    "Accept-Ranges": "bytes",
    "X-Content-Type-Options": "nosniff",
    // A Space file is user content on the WebUI origin. Sandboxing the response
    // keeps an uploaded HTML/SVG document from reading cookies or the session
    // token if someone opens the content URL directly.
    "Content-Security-Policy": "sandbox",
  };
  if (range) headers["Content-Range"] = `bytes ${start}-${end}/${total}`;
  response.writeHead(range ? 206 : 200, headers);
  if (request.method === "HEAD" || total === 0) {
    response.end();
    return;
  }
  response.end(content.bytes.subarray(start, end + 1));
}

/** Accept one raw uploaded file body and hand its bytes to the Space owner. */
export async function uploadSpaceFile(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  port: WebuiHarnessPort,
): Promise<void> {
  if (request.method !== "POST") {
    rejectHttp(response, 405, "Method Not Allowed");
    return;
  }
  if (!port.uploadSpaceFile) {
    respondJson(response, 501, {
      code: "capability_unavailable",
      message: "runtime host does not expose Space",
    });
    return;
  }
  const name = url.searchParams.get("name")?.trim() ?? "";
  if (!name) {
    rejectHttp(response, 400, "Missing name");
    return;
  }
  const parentPath = url.searchParams.get("parentPath") ?? undefined;
  const parentId = url.searchParams.get("parentId") ?? undefined;
  const onConflictRaw = url.searchParams.get("onConflict");
  if (
    onConflictRaw !== null &&
    onConflictRaw !== "fail" &&
    onConflictRaw !== "rename"
  ) {
    rejectHttp(response, 400, "Invalid onConflict");
    return;
  }
  const onConflict = onConflictRaw ?? undefined;
  const nodeId = url.searchParams.get("nodeId")?.trim() || undefined;
  const expectedRaw = url.searchParams.get("expectUpdatedAt");
  const expectUpdatedAt = expectedRaw === null ? undefined : Number(expectedRaw);
  if (
    expectUpdatedAt !== undefined &&
    (!Number.isSafeInteger(expectUpdatedAt) || expectUpdatedAt < 0)
  ) {
    rejectHttp(response, 400, "Invalid expectUpdatedAt");
    return;
  }
  const declaredLength = Number(request.headers["content-length"] ?? Number.NaN);
  if (
    Number.isFinite(declaredLength) &&
    declaredLength > WEBUI_SPACE_MAX_UPLOAD_BYTES
  ) {
    response.setHeader("Connection", "close");
    respondJson(response, 413, {
      code: "TOO_LARGE",
      message: "File exceeds the WebUI Space upload limit",
    });
    request.resume();
    return;
  }
  let bytes: Buffer;
  try {
    bytes = await readRequestBody(request, WEBUI_SPACE_MAX_UPLOAD_BYTES, {
      keepConnectionOnLimit: true,
    });
  } catch (error) {
    const failure = failureOf(error);
    if (failure.code === "payload_too_large") {
      response.setHeader("Connection", "close");
      respondJson(response, 413, {
        code: "TOO_LARGE",
        message: "File exceeds the WebUI Space upload limit",
      });
      return;
    }
    respondJson(response, 400, failure);
    return;
  }
  try {
    const result = await port.uploadSpaceFile({
      name,
      ...(parentPath === undefined ? {} : { parentPath }),
      ...(parentId === undefined ? {} : { parentId }),
      ...(onConflict === undefined ? {} : { onConflict }),
      ...(nodeId === undefined ? {} : { nodeId }),
      ...(expectUpdatedAt === undefined ? {} : { expectUpdatedAt }),
      bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    });
    respondJson(response, 200, { ...result });
  } catch (error) {
    respondSpaceFailure(response, error);
  }
}
