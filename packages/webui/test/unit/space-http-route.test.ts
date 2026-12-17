import http from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { serveHttpRequest } from "../../src/server/http/router.js";
import type { WebuiHarnessPort } from "../../src/runtime/port.js";
import type {
  WebuiSpaceContent,
  WebuiSpaceUploadRequest,
} from "../../src/shared/contracts/space.js";

const TOKEN = "space-route-token";
const NODE = {
  nodeId: "file-1",
  path: "/Docs/notes.txt",
  name: "notes.txt",
  type: "file" as const,
  sizeBytes: 5,
  mimeType: "text/plain",
  updatedAt: 1_700_000_000_000,
  readonly: false,
};

interface Served {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
}

describe("Space HTTP routes", () => {
  let server: http.Server;
  let origin = "";
  let boundPort: number | undefined;
  const uploads: WebuiSpaceUploadRequest[] = [];
  let contentFailure: unknown;
  let uploadFailure: unknown;
  let content: WebuiSpaceContent = { node: NODE, mimeType: "text/plain", fileName: "notes.txt", sizeBytes: 5, bytes: new TextEncoder().encode("hello") };
  let provided = true;

  function send(
    pathname: string,
    options: { readonly method?: string; readonly body?: string; readonly headers?: Record<string, string> } = {},
  ): Promise<Served> {
    return new Promise((resolve, reject) => {
      const request = http.request(
        `${origin}${pathname}`,
        {
          agent: false,
          method: options.method ?? "GET",
          headers: options.headers,
        },
        (response) => {
          let body = "";
          response.setEncoding("utf8");
          response.on("data", (chunk: string) => {
            body += chunk;
          });
          response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body }));
        },
      );
      request.on("error", reject);
      if (options.body !== undefined) request.write(options.body);
      request.end();
    });
  }

  beforeAll(async () => {
    const port = {
      spaceContent: async ({ nodeId }: { nodeId: string }) => {
        if (contentFailure !== undefined) throw contentFailure;
        if (nodeId !== "file-1") throw { code: "NOT_FOUND", message: "missing" };
        return content;
      },
      uploadSpaceFile: async (request: WebuiSpaceUploadRequest) => {
        if (!provided) throw { code: "capability_unavailable", message: "missing" };
        if (uploadFailure !== undefined) throw uploadFailure;
        uploads.push(request);
        return {
          action: "upload" as const,
          node: { ...NODE, nodeId: "uploaded-1", name: request.name, sizeBytes: request.bytes.byteLength },
          overwritten: false,
        };
      },
    } as unknown as WebuiHarnessPort;
    server = http.createServer((request, response) => {
      void serveHttpRequest(request, response, {
        host: "127.0.0.1",
        boundTcpPort: () => boundPort,
        configuredTcpPort: 0,
        credential: { token: TOKEN },
        dev: false,
        clientDir: undefined,
        port,
        operations: new Map(),
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    boundPort = typeof address === "object" && address ? address.port : undefined;
    origin = `http://127.0.0.1:${boundPort}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("serves file bytes with range, download and sandbox headers behind the token", async () => {
    const ok = await send(`/space-content?token=${TOKEN}&nodeId=file-1`);
    expect(ok.status).toBe(200);
    expect(ok.body).toBe("hello");
    expect(ok.headers["content-type"]).toContain("text/plain");
    expect(ok.headers["content-disposition"]).toContain("inline");
    expect(ok.headers["content-security-policy"]).toBe("sandbox");
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");

    const ranged = await send(`/space-content?token=${TOKEN}&nodeId=file-1`, {
      headers: { Range: "bytes=1-3" },
    });
    expect(ranged.status).toBe(206);
    expect(ranged.body).toBe("ell");
    expect(ranged.headers["content-range"]).toBe("bytes 1-3/5");

    const download = await send(`/space-content?token=${TOKEN}&nodeId=file-1&download=1`);
    expect(download.status).toBe(200);
    expect(download.headers["content-disposition"]).toContain("attachment");
    expect(download.headers["content-disposition"]).toContain("notes.txt");

    const head = await send(`/space-content?token=${TOKEN}&nodeId=file-1`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
  });

  it("maps Space permission errors to statuses and keeps the token gate", async () => {
    expect((await send("/space-content?nodeId=file-1")).status).toBe(401);
    expect((await send(`/space-content?token=${TOKEN}`)).status).toBe(400);

    contentFailure = { code: "UNAUTHORIZED", message: "Not signed in" };
    const unauthorized = await send(`/space-content?token=${TOKEN}&nodeId=file-1`);
    expect(unauthorized.status).toBe(401);
    expect(JSON.parse(unauthorized.body)).toEqual({ code: "UNAUTHORIZED", message: "Not signed in" });

    contentFailure = { code: "FORBIDDEN", message: "Forbidden" };
    expect((await send(`/space-content?token=${TOKEN}&nodeId=file-1`)).status).toBe(403);

    contentFailure = { code: "TOO_LARGE", message: "Too large" };
    expect((await send(`/space-content?token=${TOKEN}&nodeId=file-1`)).status).toBe(413);

    contentFailure = undefined;
    const missing = await send(`/space-content?token=${TOKEN}&nodeId=other`);
    expect(missing.status).toBe(404);
    expect(JSON.parse(missing.body).code).toBe("NOT_FOUND");
  });

  it("accepts raw uploads with name/folder/conflict metadata and reports Space errors", async () => {
    const uploaded = await send(
      `/space-upload?token=${TOKEN}&name=report.pdf&parentPath=%2FDocs%2F&onConflict=rename`,
      {
        method: "POST",
        body: "pdf-bytes",
        headers: { "Content-Type": "application/octet-stream" },
      },
    );
    expect(uploaded.status).toBe(200);
    expect(JSON.parse(uploaded.body)).toMatchObject({
      action: "upload",
      node: { name: "report.pdf", sizeBytes: 9 },
    });
    expect(uploads[0]).toMatchObject({
      name: "report.pdf",
      parentPath: "/Docs/",
      onConflict: "rename",
    });
    expect(new TextDecoder().decode(uploads[0]!.bytes)).toBe("pdf-bytes");

    uploadFailure = { code: "NAME_CONFLICT", message: "exists" };
    const conflict = await send(`/space-upload?token=${TOKEN}&name=report.pdf`, {
      method: "POST",
      body: "x",
    });
    expect(conflict.status).toBe(409);
    expect(JSON.parse(conflict.body).code).toBe("NAME_CONFLICT");

    uploadFailure = { code: "TOO_LARGE", message: "too large" };
    const tooLarge = await send(`/space-upload?token=${TOKEN}&name=big.bin`, {
      method: "POST",
      body: "x",
    });
    expect(tooLarge.status).toBe(413);

    uploadFailure = { code: "UNAUTHORIZED", message: "signed out" };
    expect(
      (await send(`/space-upload?token=${TOKEN}&name=a.txt`, { method: "POST", body: "x" })).status,
    ).toBe(401);

    uploadFailure = undefined;
    expect((await send(`/space-upload?name=a.txt`, { method: "POST", body: "x" })).status).toBe(401);
    expect((await send(`/space-upload?token=${TOKEN}`, { method: "POST", body: "x" })).status).toBe(400);
    expect((await send(`/space-upload?token=${TOKEN}&name=a.txt`, { method: "GET" })).status).toBe(405);
  });
});
