// Visibility and key semantics for the inline next-message suggestion.
//
// Pure functions so the rules can be exercised without a DOM: the composer
// decides whether to render the overlay and how a key press resolves, from the
// same inputs.

export interface WebuiPromptSuggestionVisibilityInput {
  readonly enabled: boolean | undefined;
  readonly suggestionText: string | undefined;
  readonly draft: string;
  readonly attachmentCount: number;
  readonly urlReferenceCount: number;
  readonly sending: boolean;
  readonly goalMode: boolean;
  readonly planMode: boolean;
  readonly hasInteraction: boolean;
  readonly disabled: boolean;
  readonly overlayOpen: boolean;
}

export function isWebuiPromptSuggestionVisible(
  input: WebuiPromptSuggestionVisibilityInput,
): boolean {
  return (
    input.enabled !== false &&
    typeof input.suggestionText === "string" &&
    input.suggestionText.trim().length > 0 &&
    input.draft.length === 0 &&
    input.attachmentCount === 0 &&
    input.urlReferenceCount === 0 &&
    !input.sending &&
    !input.goalMode &&
    !input.planMode &&
    !input.hasInteraction &&
    !input.disabled &&
    !input.overlayOpen
  );
}

export interface WebuiPromptSuggestionKeyInput {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly isComposing: boolean;
}

export type WebuiPromptSuggestionKeyAction = "accept" | "dismiss" | "none";

/**
 * Desktop accepts with Tab, ArrowRight, Enter, or a click on the hint, and
 * dismisses with Escape. Modified keys and IME composition keep their normal
 * meaning.
 */
export function resolveWebuiPromptSuggestionKeyAction(
  event: WebuiPromptSuggestionKeyInput,
  visible: boolean,
): WebuiPromptSuggestionKeyAction {
  if (!visible || event.isComposing) return "none";
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
    return "none";
  }
  if (event.key === "Tab" || event.key === "ArrowRight" || event.key === "Enter") {
    return "accept";
  }
  if (event.key === "Escape") return "dismiss";
  return "none";
}
