// Sensitive GUI action redline guard.
// Always intercepts password fields, payment/transfer screens, UAC/admin
// elevation dialogs, and destructive delete confirmations — even under
// "full-access" seat policy.

import type {
  LanDesktopSensitiveCategory,
  LanDesktopSensitiveHit,
  LanDesktopToolName,
  LanDesktopUiControl,
  LanDesktopUiTreeSnapshot,
} from "../../shared/contracts/lan-desktop.js";
import { findControlAtPoint } from "./ui-tree.js";

export class LanDesktopSensitiveInterceptError extends Error {
  readonly status = 423;
  readonly code = "SENSITIVE_ACTION_INTERCEPTED";
  readonly hit: LanDesktopSensitiveHit;

  constructor(hit: LanDesktopSensitiveHit) {
    super(hit.reason);
    this.name = "LanDesktopSensitiveInterceptError";
    this.hit = hit;
  }
}

const SENSITIVE_PATTERNS: readonly {
  readonly category: LanDesktopSensitiveCategory;
  readonly label: string;
  readonly regex: RegExp;
}[] = [
  {
    category: "uac",
    label: "UAC / 管理员提权操作",
    regex: /用户账户控制|user account control|以管理员身份运行|run as administrator|权限提升|提权|\bsudo\b/iu,
  },
  {
    category: "payment",
    label: "支付 / 转账操作",
    regex: /确认支付|立即付款|微信支付|支付宝|收银台|转账|付款|支付|信用卡|pay now|checkout|wire transfer|credit card|\bcvv\b/iu,
  },
  {
    category: "destructive_delete",
    label: "高危删除 / 格式化操作",
    regex: /永久删除|彻底删除|清空回收站|格式化磁盘|删除账户|确认删除|delete permanently|empty recycle bin|format drive|factory reset/iu,
  },
  {
    category: "password",
    label: "密码 / 凭据输入",
    regex: /密码|口令|验证码|安全码|password|passcode|\bpin\b|\botp\b|two-factor|2fa/iu,
  },
];

function matchPattern(text: string): (typeof SENSITIVE_PATTERNS)[number] | undefined {
  if (!text) return undefined;
  for (const pattern of SENSITIVE_PATTERNS) {
    if (pattern.regex.test(text)) return pattern;
  }
  return undefined;
}

export function evaluateSensitiveDesktopAction(input: {
  readonly tool: LanDesktopToolName;
  readonly args?: Record<string, unknown>;
  readonly uiTree?: LanDesktopUiTreeSnapshot;
  readonly targetPoint?: { readonly x: number; readonly y: number };
}): LanDesktopSensitiveHit | null {
  const { tool, args, uiTree, targetPoint } = input;
  if (tool === "desktop_screenshot" || tool === "desktop_ui_tree") {
    return null;
  }

  const windowTitle = uiTree?.windowTitle ?? "";
  let targetControl: LanDesktopUiControl | undefined;
  if (targetPoint && uiTree) {
    targetControl = findControlAtPoint(uiTree, targetPoint.x, targetPoint.y);
  }

  // 1. UI Automation IsPassword flag is always an immediate redline.
  if (targetControl?.isPassword) {
    return {
      category: "password",
      reason: `敏感操作已拦截：目标控件「${targetControl.name || "密码输入框"}」为密码框 (IsPassword=true)，需人工接管。`,
      windowTitle,
      controlName: targetControl.name || targetControl.automationId || "PasswordField",
    };
  }
  const enabledPwdControl = uiTree?.controls.find(
    (c) => c.isPassword && c.isEnabled !== false,
  );
  if (tool === "desktop_type" && enabledPwdControl) {
    return {
      category: "password",
      reason: `敏感操作已拦截：当前窗口「${windowTitle}」包含启用状态的密码框 (IsPassword=true)，禁止 AI 自动输入文本，请人工接管。`,
      windowTitle,
      controlName:
        enabledPwdControl.name || enabledPwdControl.automationId || "PasswordField",
    };
  }

  // 2. Check target control text (name / automationId) for click/mouse/type.
  if (targetControl) {
    const controlText = [targetControl.name, targetControl.automationId ?? ""].join(" ").trim();
    const hit = matchPattern(controlText);
    if (hit) {
      return {
        category: hit.category,
        reason: `敏感操作已拦截：检测到${hit.label}（控件「${targetControl.name || targetControl.automationId}」），已推入统一待审批队列。`,
        matchedText: controlText,
        windowTitle,
        controlName: targetControl.name || targetControl.automationId,
      };
    }
  }

  // 3. Check foreground window title for UAC / payment / destructive delete / password dialogs.
  const windowHit = matchPattern(windowTitle);
  if (windowHit) {
    return {
      category: windowHit.category,
      reason: `敏感操作已拦截：当前前台窗口「${windowTitle}」命中${windowHit.label}红线，已推入统一待审批队列。`,
      matchedText: windowTitle,
      windowTitle,
    };
  }

  // 4. Block system-critical hotkey combinations such as Ctrl+Alt+Delete.
  if (tool === "desktop_hotkey" && args) {
    const key = String(args.key ?? "").toLowerCase();
    const mods = Array.isArray(args.modifiers)
      ? args.modifiers.map((m) => String(m).toLowerCase())
      : [];
    if (mods.includes("ctrl") && mods.includes("alt") && (key === "delete" || key === "del")) {
      return {
        category: "uac",
        reason: "敏感操作已拦截：禁止 AI 发送 Ctrl+Alt+Delete 系统安全组合键，请人工接管。",
        matchedText: "ctrl+alt+delete",
        windowTitle,
      };
    }
  }

  return null;
}
