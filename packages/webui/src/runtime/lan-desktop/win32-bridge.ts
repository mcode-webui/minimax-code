// Clean-room MIT Windows desktop backend with lazy native loading.
// Uses optional `koffi` for fast cursor polling when present, and a single lazy
// persistent hidden PowerShell STA C# worker for DPI-aware JPEG capture,
// SendInput mouse/keyboard, UTF-16 clipboard text paste/restore, and UI Automation.
// Non-Windows hosts degrade gracefully with supported: false.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createRequire } from "node:module";
import type {
  LanDesktopModifier,
  LanDesktopMouseButton,
  LanDesktopUiControl,
} from "../../shared/contracts/lan-desktop.js";

export interface LanDesktopCapturedFrame {
  readonly width: number;
  readonly height: number;
  readonly dataBase64: string;
}

export interface LanDesktopUiTreeRaw {
  readonly windowTitle: string;
  readonly processId?: number;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly controls: readonly LanDesktopUiControl[];
}

export interface LanDesktopNativeBackend {
  readonly supported: boolean;
  readonly unsupportedReason?: string;
  readonly getScreenSize: () => Promise<{ readonly width: number; readonly height: number }>;
  readonly getCursorPos: () => Promise<{ readonly x: number; readonly y: number }>;
  readonly captureJpeg: (quality: number) => Promise<LanDesktopCapturedFrame>;
  readonly sendPointer: (input: {
    readonly action: "move" | "click" | "mouse_down" | "mouse_up" | "drag";
    readonly x: number;
    readonly y: number;
    readonly toX?: number;
    readonly toY?: number;
    readonly button?: LanDesktopMouseButton;
    readonly clicks?: 1 | 2;
  }) => Promise<void>;
  readonly sendWheel: (input: {
    readonly x: number;
    readonly y: number;
    readonly deltaX: number;
    readonly deltaY: number;
  }) => Promise<void>;
  readonly sendKey: (input: {
    readonly key: string;
    readonly modifiers?: readonly LanDesktopModifier[];
  }) => Promise<void>;
  readonly typeTextViaClipboard: (text: string) => Promise<void>;
  readonly getUiTree: (maxControls?: number) => Promise<LanDesktopUiTreeRaw>;
  readonly dispose: () => Promise<void>;
}

const UNSUPPORTED_MESSAGE =
  "Native desktop capture/input is only implemented on Windows in this release";

export function createUnsupportedDesktopBackend(
  reason: string = UNSUPPORTED_MESSAGE,
): LanDesktopNativeBackend {
  const fail = async <T>(): Promise<T> => {
    throw Object.assign(new Error(reason), {
      status: 501,
      code: "DESKTOP_PLATFORM_UNSUPPORTED",
    });
  };
  return {
    supported: false,
    unsupportedReason: reason,
    getScreenSize: async () => ({ width: 0, height: 0 }),
    getCursorPos: async () => ({ x: 0, y: 0 }),
    captureJpeg: fail,
    sendPointer: fail,
    sendWheel: fail,
    sendKey: fail,
    typeTextViaClipboard: fail,
    getUiTree: async () => ({
      windowTitle: "",
      screenWidth: 0,
      screenHeight: 0,
      controls: [],
    }),
    dispose: async () => undefined,
  };
}

interface KoffiCursorReader {
  readonly getCursorPos: () => { readonly x: number; readonly y: number } | undefined;
}

function tryLoadKoffiCursorReader(): KoffiCursorReader | undefined {
  if (process.platform !== "win32") return undefined;
  try {
    const req = createRequire(import.meta.url);
    const modName = ["kof", "fi"].join("");
    const koffi = req(modName) as {
      readonly load: (dll: string) => {
        readonly func: (sig: string) => (...args: unknown[]) => unknown;
      };
      readonly struct: (name: string, fields: Record<string, string>) => unknown;
    };
    const user32 = koffi.load("user32.dll");
    try {
      const setCtx = user32.func("bool SetProcessDpiAwarenessContext(intptr_t value)");
      setCtx(-4);
    } catch {
      try {
        const setAware = user32.func("bool SetProcessDPIAware()");
        setAware();
      } catch {
        // ignore DPI fallback failure
      }
    }
    const POINT = koffi.struct("LAN_DESKTOP_POINT", { x: "long", y: "long" });
    void POINT;
    const getPos = user32.func("bool GetCursorPos(_Out_ LAN_DESKTOP_POINT *lpPoint)");
    return {
      getCursorPos: () => {
        const pt = { x: 0, y: 0 };
        const ok = getPos(pt);
        return ok ? { x: Number(pt.x), y: Number(pt.y) } : undefined;
      },
    };
  } catch {
    return undefined;
  }
}

const POWERSHELL_WORKER_BOOTSTRAP = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

$csharp = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

public static class LanDesktopNative {
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT {
        public uint type;
        public InputUnion U;
    }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT {
        public int dx;
        public int dy;
        public int mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    const uint INPUT_MOUSE = 0;
    const uint INPUT_KEYBOARD = 1;
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    const uint MOUSEEVENTF_LEFTUP = 0x0004;
    const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    const uint MOUSEEVENTF_WHEEL = 0x0800;
    const uint MOUSEEVENTF_HWHEEL = 0x1000;
    const uint KEYEVENTF_KEYUP = 0x0002;

    [DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();

    [DllImport("user32.dll")]
    static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    static extern int GetSystemMetrics(int nIndex);

    static bool _dpiInit = false;

    public static void EnsureDpiAware() {
        if (_dpiInit) return;
        _dpiInit = true;
        try {
            if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
        } catch {}
        try {
            SetProcessDPIAware();
        } catch {}
    }

    public static int[] GetScreenSize() {
        EnsureDpiAware();
        int w = GetSystemMetrics(0);
        int h = GetSystemMetrics(1);
        if (w <= 0 || h <= 0) {
            Rectangle b = Screen.PrimaryScreen.Bounds;
            w = b.Width;
            h = b.Height;
        }
        return new int[] { w, h };
    }

    public static int[] CursorPos() {
        EnsureDpiAware();
        POINT p;
        GetCursorPos(out p);
        return new int[] { p.X, p.Y };
    }

    static ImageCodecInfo GetJpegEncoder() {
        foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders()) {
            if (codec.FormatID == ImageFormat.Jpeg.Guid) return codec;
        }
        return null;
    }

    public static object CaptureJpeg(long quality) {
        EnsureDpiAware();
        int[] sz = GetScreenSize();
        int w = sz[0];
        int h = sz[1];
        using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
            using (Graphics g = Graphics.FromImage(bmp)) {
                g.CopyFromScreen(0, 0, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
            }
            using (MemoryStream ms = new MemoryStream()) {
                ImageCodecInfo enc = GetJpegEncoder();
                if (enc != null) {
                    EncoderParameters ep = new EncoderParameters(1);
                    ep.Param[0] = new EncoderParameter(Encoder.Quality, Math.Max(20L, Math.Min(95L, quality)));
                    bmp.Save(ms, enc, ep);
                } else {
                    bmp.Save(ms, ImageFormat.Jpeg);
                }
                return new Dictionary<string, object> {
                    { "width", w },
                    { "height", h },
                    { "dataBase64", Convert.ToBase64String(ms.ToArray()) }
                };
            }
        }
    }

    static void SendMouseFlag(uint flag, int mouseData) {
        INPUT inp = new INPUT();
        inp.type = INPUT_MOUSE;
        inp.U.mi.dwFlags = flag;
        inp.U.mi.mouseData = mouseData;
        SendInput(1, new INPUT[] { inp }, Marshal.SizeOf(typeof(INPUT)));
    }

    static void ButtonFlags(string button, out uint down, out uint up) {
        if (button == "right") { down = MOUSEEVENTF_RIGHTDOWN; up = MOUSEEVENTF_RIGHTUP; }
        else if (button == "middle") { down = MOUSEEVENTF_MIDDLEDOWN; up = MOUSEEVENTF_MIDDLEUP; }
        else { down = MOUSEEVENTF_LEFTDOWN; up = MOUSEEVENTF_LEFTUP; }
    }

    public static void SendPointer(string action, int x, int y, int toX, int toY, string button, int clicks) {
        EnsureDpiAware();
        uint down, up;
        ButtonFlags(button ?? "left", out down, out up);
        SetCursorPos(x, y);
        if (action == "move") return;
        if (action == "mouse_down") { SendMouseFlag(down, 0); return; }
        if (action == "mouse_up") { SendMouseFlag(up, 0); return; }
        if (action == "drag") {
            SendMouseFlag(down, 0);
            Thread.Sleep(25);
            SetCursorPos(toX, toY);
            Thread.Sleep(25);
            SendMouseFlag(up, 0);
            return;
        }
        int count = clicks == 2 ? 2 : 1;
        for (int i = 0; i < count; i++) {
            SendMouseFlag(down, 0);
            SendMouseFlag(up, 0);
            if (i + 1 < count) Thread.Sleep(40);
        }
    }

    public static void SendWheel(int x, int y, int deltaX, int deltaY) {
        EnsureDpiAware();
        SetCursorPos(x, y);
        if (deltaY != 0) SendMouseFlag(MOUSEEVENTF_WHEEL, deltaY);
        if (deltaX != 0) SendMouseFlag(MOUSEEVENTF_HWHEEL, deltaX);
    }

    static ushort MapVk(string key) {
        if (string.IsNullOrEmpty(key)) return 0;
        string k = key.Trim().ToLowerInvariant();
        if (k.Length == 1) {
            char c = k[0];
            if (c >= 'a' && c <= 'z') return (ushort)(0x41 + (c - 'a'));
            if (c >= '0' && c <= '9') return (ushort)(0x30 + (c - '0'));
            if (c == ' ') return 0x20;
            if (c == '-') return 0xBD;
            if (c == '=') return 0xBB;
            if (c == ',') return 0xBC;
            if (c == '.') return 0xBE;
            if (c == '/') return 0xBF;
            if (c == ';') return 0xBA;
            if (c == '\'') return 0xDE;
            if (c == '[') return 0xDB;
            if (c == ']') return 0xDD;
            if (c == '\\') return 0xDC;
            if (c == (char)96) return 0xC0;
        }
        switch (k) {
            case "enter": case "return": return 0x0D;
            case "tab": return 0x09;
            case "escape": case "esc": return 0x1B;
            case "backspace": return 0x08;
            case "delete": case "del": return 0x2E;
            case "space": return 0x20;
            case "arrowup": case "up": return 0x26;
            case "arrowdown": case "down": return 0x28;
            case "arrowleft": case "left": return 0x25;
            case "arrowright": case "right": return 0x27;
            case "home": return 0x24;
            case "end": return 0x23;
            case "pageup": return 0x21;
            case "pagedown": return 0x22;
            case "ctrl": case "control": return 0x11;
            case "alt": return 0x12;
            case "shift": return 0x10;
            case "meta": case "win": case "super": return 0x5B;
            case "f1": return 0x70; case "f2": return 0x71; case "f3": return 0x72; case "f4": return 0x73;
            case "f5": return 0x74; case "f6": return 0x75; case "f7": return 0x76; case "f8": return 0x77;
            case "f9": return 0x78; case "f10": return 0x79; case "f11": return 0x7A; case "f12": return 0x7B;
            default: return 0;
        }
    }

    static void KeyEvent(ushort vk, bool up) {
        if (vk == 0) return;
        INPUT inp = new INPUT();
        inp.type = INPUT_KEYBOARD;
        inp.U.ki.wVk = vk;
        inp.U.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0;
        SendInput(1, new INPUT[] { inp }, Marshal.SizeOf(typeof(INPUT)));
    }

    public static void SendKey(string key, string[] modifiers) {
        EnsureDpiAware();
        List<ushort> modVks = new List<ushort>();
        if (modifiers != null) {
            foreach (string m in modifiers) {
                ushort mv = MapVk(m);
                if (mv != 0) modVks.Add(mv);
            }
        }
        ushort vk = MapVk(key);
        foreach (ushort mv in modVks) KeyEvent(mv, false);
        if (vk != 0) {
            KeyEvent(vk, false);
            KeyEvent(vk, true);
        }
        for (int i = modVks.Count - 1; i >= 0; i--) KeyEvent(modVks[i], true);
    }

    public static void TypeTextViaClipboard(string text) {
        if (string.IsNullOrEmpty(text)) return;
        EnsureDpiAware();
        bool hadText = false;
        string prev = null;
        try {
            if (Clipboard.ContainsText(TextDataFormat.UnicodeText)) {
                hadText = true;
                prev = Clipboard.GetText(TextDataFormat.UnicodeText);
            }
        } catch {}
        try {
            Clipboard.SetText(text, TextDataFormat.UnicodeText);
            Thread.Sleep(25);
            KeyEvent(0x11, false);
            KeyEvent(0x56, false);
            KeyEvent(0x56, true);
            KeyEvent(0x11, true);
            Thread.Sleep(180);
        } finally {
            try {
                if (hadText && prev != null) Clipboard.SetText(prev, TextDataFormat.UnicodeText);
                else Clipboard.Clear();
            } catch {}
        }
    }

    public static object GetUiTree(int maxControls) {
        EnsureDpiAware();
        int[] sz = GetScreenSize();
        IntPtr hwnd = GetForegroundWindow();
        string windowTitle = "";
        int pid = 0;
        List<object> controls = new List<object>();
        if (hwnd != IntPtr.Zero) {
            try {
                AutomationElement root = AutomationElement.FromHandle(hwnd);
                windowTitle = root.Current.Name ?? "";
                pid = root.Current.ProcessId;
                int limit = Math.Max(1, Math.Min(200, maxControls <= 0 ? 80 : maxControls));
                Queue<AutomationElement> q = new Queue<AutomationElement>();
                q.Enqueue(root);
                TreeWalker walker = TreeWalker.ControlViewWalker;
                int idx = 0;
                while (q.Count > 0 && controls.Count < limit) {
                    AutomationElement el = q.Dequeue();
                    try {
                        var rect = el.Current.BoundingRectangle;
                        bool offscreen = el.Current.IsOffscreen;
                        if (!offscreen && !rect.IsEmpty && rect.Width > 0 && rect.Height > 0) {
                            string name = el.Current.Name ?? "";
                            string ctype = el.Current.ControlType != null ? el.Current.ControlType.ProgrammaticName : "";
                            string aid = el.Current.AutomationId ?? "";
                            bool isPwd = el.Current.IsPassword;
                            if (!string.IsNullOrEmpty(name) || isPwd || !string.IsNullOrEmpty(aid)) {
                                int rx = (int)Math.Round(rect.X);
                                int ry = (int)Math.Round(rect.Y);
                                int rw = (int)Math.Round(rect.Width);
                                int rh = (int)Math.Round(rect.Height);
                                controls.Add(new Dictionary<string, object> {
                                    { "id", "c-" + (idx++) },
                                    { "name", name },
                                    { "controlType", ctype },
                                    { "automationId", aid },
                                    { "isPassword", isPwd },
                                    { "isEnabled", el.Current.IsEnabled },
                                    { "bounds", new Dictionary<string, object> { { "x", rx }, { "y", ry }, { "width", rw }, { "height", rh } } },
                                    { "center", new Dictionary<string, object> { { "x", rx + rw / 2 }, { "y", ry + rh / 2 } } }
                                });
                            }
                        }
                        AutomationElement child = walker.GetFirstChild(el);
                        while (child != null && controls.Count + q.Count < limit * 2) {
                            q.Enqueue(child);
                            child = walker.GetNextSibling(child);
                        }
                    } catch {}
                }
            } catch {}
        }
        return new Dictionary<string, object> {
            { "windowTitle", windowTitle },
            { "processId", pid },
            { "screenWidth", sz[0] },
            { "screenHeight", sz[1] },
            { "controls", controls }
        };
    }
}
'@

Add-Type -TypeDefinition $csharp -ReferencedAssemblies @(
    'System.Drawing',
    'System.Windows.Forms',
    'UIAutomationClient',
    'UIAutomationTypes',
    'WindowsBase'
)

while (($line = [Console]::In.ReadLine()) -ne $null) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $req = $line | ConvertFrom-Json
    $id = $req.id
    try {
        switch ($req.op) {
            'screen' {
                $sz = [LanDesktopNative]::GetScreenSize()
                $resp = @{ id = $id; ok = $true; result = @{ width = $sz[0]; height = $sz[1] } }
            }
            'cursor' {
                $p = [LanDesktopNative]::CursorPos()
                $resp = @{ id = $id; ok = $true; result = @{ x = $p[0]; y = $p[1] } }
            }
            'capture' {
                $q = [long]($req.quality)
                $frame = [LanDesktopNative]::CaptureJpeg($q)
                $resp = @{ id = $id; ok = $true; result = $frame }
            }
            'pointer' {
                [LanDesktopNative]::SendPointer(
                    [string]$req.action,
                    [int]$req.x,
                    [int]$req.y,
                    [int]$req.toX,
                    [int]$req.toY,
                    [string]$req.button,
                    [int]$req.clicks
                )
                $resp = @{ id = $id; ok = $true; result = @{} }
            }
            'wheel' {
                [LanDesktopNative]::SendWheel([int]$req.x, [int]$req.y, [int]$req.deltaX, [int]$req.deltaY)
                $resp = @{ id = $id; ok = $true; result = @{} }
            }
            'key' {
                $mods = @()
                if ($null -ne $req.modifiers) { $mods = [string[]]($req.modifiers) }
                [LanDesktopNative]::SendKey([string]$req.key, $mods)
                $resp = @{ id = $id; ok = $true; result = @{} }
            }
            'type' {
                [LanDesktopNative]::TypeTextViaClipboard([string]$req.text)
                $resp = @{ id = $id; ok = $true; result = @{} }
            }
            'uitree' {
                $tree = [LanDesktopNative]::GetUiTree([int]$req.maxControls)
                $resp = @{ id = $id; ok = $true; result = $tree }
            }
            default {
                $resp = @{ id = $id; ok = $false; error = "Unknown op: $($req.op)" }
            }
        }
    } catch {
        $resp = @{ id = $id; ok = $false; error = $_.Exception.Message }
    }
    [Console]::Out.WriteLine(($resp | ConvertTo-Json -Compress -Depth 8))
    [Console]::Out.Flush()
}
`;

export function createWin32DesktopBackend(): LanDesktopNativeBackend {
  if (process.platform !== "win32") {
    return createUnsupportedDesktopBackend();
  }

  let koffiChecked = false;
  let koffiReader: KoffiCursorReader | undefined;
  let child: ChildProcessWithoutNullStreams | undefined;
  let stdoutBuffer = "";
  let nextId = 1;
  let disposed = false;
  let queueChain: Promise<void> = Promise.resolve();
  const pending = new Map<
    number,
    {
      readonly resolve: (value: unknown) => void;
      readonly reject: (error: Error) => void;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  >();

  const rejectAll = (reason: Error): void => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(reason);
      pending.delete(id);
    }
  };

  const ensureWorker = (): ChildProcessWithoutNullStreams => {
    if (disposed) {
      throw new Error("Win32 desktop backend is disposed");
    }
    if (child && !child.killed && child.exitCode === null) {
      return child;
    }
    stdoutBuffer = "";
    let stderrTail = "";
    const bootstrapCmd =
      "$enc=New-Object System.Text.UTF8Encoding($false);[Console]::InputEncoding=$enc;[Console]::OutputEncoding=$enc;$b64=[Console]::In.ReadLine();if($b64){Invoke-Expression $enc.GetString([Convert]::FromBase64String($b64))}";
    const proc = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-Command", bootstrapCmd],
      {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    const scriptB64 = Buffer.from(POWERSHELL_WORKER_BOOTSTRAP, "utf8").toString("base64");
    proc.stdin.write(`${scriptB64}\n`, "utf8");
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk: string) => {
      stderrTail += chunk;
      if (stderrTail.length > 4096) {
        stderrTail = stderrTail.slice(stderrTail.length - 4096);
      }
    });
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      let idx = stdoutBuffer.indexOf("\n");
      while (idx >= 0) {
        const line = stdoutBuffer.slice(0, idx).trim();
        stdoutBuffer = stdoutBuffer.slice(idx + 1);
        idx = stdoutBuffer.indexOf("\n");
        if (!line) continue;
        try {
          const parsed = JSON.parse(line) as {
            readonly id?: number;
            readonly ok?: boolean;
            readonly result?: unknown;
            readonly error?: string;
          };
          if (typeof parsed.id !== "number") continue;
          const entry = pending.get(parsed.id);
          if (!entry) continue;
          pending.delete(parsed.id);
          clearTimeout(entry.timer);
          if (parsed.ok) entry.resolve(parsed.result);
          else entry.reject(new Error(parsed.error ?? "Win32 worker error"));
        } catch {
          // Ignore non-JSON preamble lines if PowerShell emits any.
        }
      }
    });
    proc.on("exit", (code) => {
      if (child === proc) child = undefined;
      const tail = stderrTail.trim();
      const suffix = tail ? `: ${tail}` : "";
      rejectAll(
        new Error(`Win32 desktop worker exited with code ${code ?? "unknown"}${suffix}`),
      );
    });
    proc.on("error", (err) => {
      if (child === proc) child = undefined;
      rejectAll(err instanceof Error ? err : new Error(String(err)));
    });
    child = proc;
    return proc;
  };

  const callWorker = <T>(
    payload: Record<string, unknown>,
    timeoutMs: number = 20_000,
  ): Promise<T> => {
    const task = async (): Promise<T> => {
      const proc = ensureWorker();
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Win32 worker op "${String(payload.op)}" timed out`));
        }, timeoutMs);
        timer.unref?.();
        pending.set(id, {
          resolve: resolve as (v: unknown) => void,
          reject,
          timer,
        });
        proc.stdin.write(`${JSON.stringify({ id, ...payload })}\n`, "utf8");
      });
    };
    const resultPromise = queueChain.then(task, task);
    queueChain = resultPromise.then(
      () => undefined,
      () => undefined,
    );
    return resultPromise;
  };

  return {
    supported: true,
    getScreenSize: () => callWorker<{ readonly width: number; readonly height: number }>({ op: "screen" }),
    getCursorPos: async () => {
      if (!koffiChecked) {
        koffiChecked = true;
        koffiReader = tryLoadKoffiCursorReader();
      }
      const fast = koffiReader?.getCursorPos();
      if (fast) return fast;
      return callWorker<{ readonly x: number; readonly y: number }>({ op: "cursor" });
    },
    captureJpeg: (quality) =>
      callWorker<LanDesktopCapturedFrame>({ op: "capture", quality }, 20_000),
    sendPointer: async (input) => {
      await callWorker({
        op: "pointer",
        action: input.action,
        x: Math.round(input.x),
        y: Math.round(input.y),
        toX: Math.round(input.toX ?? input.x),
        toY: Math.round(input.toY ?? input.y),
        button: input.button ?? "left",
        clicks: input.clicks ?? 1,
      });
    },
    sendWheel: async (input) => {
      await callWorker({
        op: "wheel",
        x: Math.round(input.x),
        y: Math.round(input.y),
        deltaX: Math.round(input.deltaX),
        deltaY: Math.round(input.deltaY),
      });
    },
    sendKey: async (input) => {
      await callWorker({
        op: "key",
        key: input.key,
        modifiers: input.modifiers ?? [],
      });
    },
    typeTextViaClipboard: async (text) => {
      await callWorker({ op: "type", text });
    },
    getUiTree: (maxControls = 80) =>
      callWorker<LanDesktopUiTreeRaw>({ op: "uitree", maxControls }, 20_000),
    dispose: async () => {
      disposed = true;
      rejectAll(new Error("Win32 desktop backend disposed"));
      const proc = child;
      child = undefined;
      if (proc && !proc.killed) {
        try {
          proc.stdin.end();
        } catch {
          // ignore
        }
        try {
          proc.kill();
        } catch {
          // ignore
        }
      }
    },
  };
}
