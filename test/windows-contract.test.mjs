import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";
import { checkWindowsSourceLocation } from "../scripts/check-windows-source-location.mjs";
import { resolveWslPath } from "../packages/tui/src/host/wsl-path.js";
import {
  ensureTrashScript,
  inspectTrashRuntime,
} from "../packages/local-runtime/src/infra/ensure-trash-script.js";

const windowsPath = String.raw`D:\Users\demo\Documents\Screen shots\截图.png`;
const temporaryRoots = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  }
});

describe.skipIf(process.platform !== "win32")("Windows source contract", () => {
  // This assertion is one blocking `powershell.exe` spawn that runs a CIM
  // query (see checkWindowsSourceLocation). The whole cost is the cold start
  // of the PowerShell host and the WMI/CIM subsystem, not any work the test
  // controls. Measured on windows-latest over the suite's own history: 3011ms
  // and 3204ms when the subsystem is warm, and 5365 / 6472 / 7181 / 8262ms
  // when it is not, so the 5s Vitest default sat inside the noise band and
  // flipped this gate red on cold runners. The deadline has to clear the 15s
  // budget the check itself gives that spawn, otherwise the test kills the
  // subprocess before it can return its own fail-closed result and a genuine
  // volume failure is reported as an opaque timeout. 30s is 2x that budget,
  // 3.6x the slowest sample seen. Scoped to this test: no suite-wide
  // relaxation.
  it("accepts the Windows checkout on a local NTFS volume", () => {
    assert.deepEqual(checkWindowsSourceLocation({ allowNonFixed: false }), {
      ok: true,
      skipped: false,
    });
  }, 30_000);

  it("preserves Windows path syntax on the native host", async () => {
    assert.equal(await resolveWslPath(windowsPath), windowsPath);
  });

  // The trash shim is what keeps a Windows deletion recoverable: the
  // permission pipeline rewrites `rm` to it, and if it cannot run, the
  // deletion falls back to a hard one.
  //
  // The shim is a CommonJS script, and Node reads the module type of a `.js`
  // file from the nearest ancestor `package.json`. An ancestor that says
  // `"type": "module"` — a user's home directory can easily hold one —
  // makes Node parse the shim as ESM, where `require` is not defined, and the
  // shim never runs. The extension is therefore part of the contract: `.cjs`
  // says CommonJS whatever the ancestor says.
  it("seeds a trash shim that runs under an ancestor package that declares ESM", () => {
    const root = mkdtempSync(path.join(tmpdir(), "mcode-trash-"));
    temporaryRoots.push(root);
    // The ancestor that decides how Node reads every `.js` file beneath it.
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ type: "module" }), "utf8");
    const dataDir = path.join(root, "data");
    ensureTrashScript(dataDir, "win32");

    assert.deepEqual(
      readdirSync(path.join(dataDir, "bin")).filter((name) => name.startsWith("mavis-trash.")).sort(),
      ["mavis-trash.cjs", "mavis-trash.cmd"],
    );

    // The product's own probe: it spawns the launcher and asks the script
    // whether it is there. "not callable" is the verdict this contract exists
    // to prevent.
    const status = inspectTrashRuntime(dataDir, "win32");
    assert.equal(status.available, true, JSON.stringify(status));
  }, 30_000);
});
