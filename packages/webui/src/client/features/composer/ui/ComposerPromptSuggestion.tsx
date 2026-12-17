// Inline next-message suggestion shown in the empty composer.
//
// The runtime already validates the text (non-empty, at most 120 characters,
// no line breaks). The overlay only draws it and accepts it; the keyboard path
// in WebuiComposer and the hint button both call the same accept handler.

import type { ReactElement } from "react";

export interface ComposerPromptSuggestionProps {
  readonly id?: string;
  readonly text: string;
  readonly hint?: string;
  readonly testId?: string;
  readonly onAccept: () => void;
}

export function ComposerPromptSuggestion({
  id,
  text,
  hint = "Tab 填入",
  testId = "composer-prompt-suggestion",
  onAccept,
}: ComposerPromptSuggestionProps): ReactElement {
  return (
    <div
      id={id}
      className="webui-composer-prompt-suggestion"
      data-testid={testId}
      data-prompt-suggestion-layout="true"
    >
      <span className="webui-composer-prompt-suggestion-text">{text}</span>
      <button
        type="button"
        className="webui-composer-prompt-suggestion-hint"
        data-testid={`${testId}-accept`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={onAccept}
      >
        {hint}
      </button>
    </div>
  );
}
