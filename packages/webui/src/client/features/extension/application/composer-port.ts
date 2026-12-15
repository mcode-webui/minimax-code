import type { WebuiUiRequestReply } from "../../../../shared/contracts/stream.js";
import { isTurnLive } from "../../turn/contracts/stream-state.js";
import type { WebuiStreamState } from "../../turn/contracts/stream-state.js";

const MAX_PROMPT_LENGTH = 100_000;
const MAX_SUGGESTION_LENGTH = 120;
const FILL_MODES = new Set(["replace", "append"]);

export interface WebuiComposerPortState {
  readonly selectedSessionId?: string;
  readonly draft: string;
  readonly phase: WebuiStreamState["phase"];
  readonly dialogOpen: boolean;
  readonly dismissed: boolean;
  readonly fillDraft: (text: string, mode: "replace" | "append") => void;
  readonly showSuggestion: (text: string) => void;
}

/**
 * Answers one runtime `ui.request` for the extension composer port.
 *
 * The port is bound to the session on screen: a request for another session is
 * refused instead of reading or changing the visible draft. The refusal
 * reasons mirror Desktop's composer query semantics.
 */
export function answerWebuiComposerRequest(
  input: {
    readonly operation: string;
    readonly sessionId?: string;
    readonly target: Readonly<Record<string, unknown>>;
  },
  state: WebuiComposerPortState,
): WebuiUiRequestReply | undefined {
  if (
    input.operation !== "composer.fill" &&
    input.operation !== "composer.suggest" &&
    input.operation !== "composer.read"
  ) {
    return undefined;
  }
  if (!input.sessionId || input.sessionId !== state.selectedSessionId) {
    return {
      ok: false,
      code: "SESSION_NOT_ACTIVE",
      message: "That conversation is not the one on screen, so the composer was left untouched.",
    };
  }
  const pluginId = input.target.pluginId;
  if (typeof pluginId !== "string" || pluginId.trim() === "") {
    return { ok: false, code: "INVALID_ARGUMENT", message: "composer query needs a pluginId." };
  }
  if (input.operation === "composer.read") {
    return { ok: true, data: { draft: state.draft } };
  }
  if (input.operation === "composer.fill") {
    const text = input.target.text;
    const mode = input.target.mode;
    if (
      typeof text !== "string" ||
      text.length > MAX_PROMPT_LENGTH ||
      (mode !== "replace" && mode !== "append")
    ) {
      return {
        ok: false,
        code: "INVALID_ARGUMENT",
        message: "composer.fill takes { text, mode: 'replace' | 'append' }.",
      };
    }
    if (state.dialogOpen) {
      return { ok: true, data: { written: false, reason: "modal" } };
    }
    if (mode === "replace" && state.draft !== "") {
      return { ok: true, data: { written: false, reason: "draft" } };
    }
    state.fillDraft(text, mode);
    return { ok: true, data: { written: true } };
  }
  const text = input.target.text;
  if (
    typeof text !== "string" ||
    text.trim() === "" ||
    text.length > MAX_SUGGESTION_LENGTH ||
    /[\r\n]/u.test(text)
  ) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "composer.suggest takes a non-blank one-line text.",
    };
  }
  if (state.phase === "idle") {
    return { ok: true, data: { shown: false, reason: "no-turn" } };
  }
  if (state.dismissed) {
    return { ok: true, data: { shown: false, reason: "dismissed" } };
  }
  if (isTurnLive(state.phase)) {
    return { ok: true, data: { shown: false, reason: "turn-running" } };
  }
  if (state.draft !== "") {
    return { ok: true, data: { shown: false, reason: "draft-not-empty" } };
  }
  state.showSuggestion(text);
  return { ok: true, data: { shown: true } };
}

/** Appends one piece of text to an existing draft without collapsing lines. */
export function appendWebuiComposerDraft(draft: string, text: string): string {
  if (draft === "") return text;
  return draft.endsWith("\n") ? `${draft}${text}` : `${draft}\n${text}`;
}

export function isWebuiComposerDialogOpen(): boolean {
  if (typeof document === "undefined") return false;
  const dialog = document.querySelector(
    'dialog[open], [role="dialog"][aria-modal="true"], [aria-modal="true"]',
  );
  return dialog !== null;
}
