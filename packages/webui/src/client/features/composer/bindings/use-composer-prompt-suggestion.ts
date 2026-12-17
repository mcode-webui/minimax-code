// The composer's read of the application's next-message suggestion owner.
//
// The owner is the application's, not this component's: events can arrive and
// settings can turn the switch off whether or not a composer is mounted. A
// missing provider (SSR, a unit test mounting the view alone) yields no
// suggestion and no error.

import { useSyncExternalStore } from "react";
import { useWebuiApplicationOptional } from "../../../bindings/application-context.js";
import type {
  WebuiPromptSuggestionOwner,
  WebuiPromptSuggestionState,
} from "../application/prompt-suggestion.js";

const EMPTY_STATE: WebuiPromptSuggestionState = {
  enabled: undefined,
  suggestions: {},
};
const noopSubscribe = (): (() => void) => () => undefined;
const emptySnapshot = (): WebuiPromptSuggestionState => EMPTY_STATE;

export interface ComposerPromptSuggestion {
  readonly owner?: WebuiPromptSuggestionOwner;
  readonly enabled: boolean | undefined;
  readonly suggestionText: string | undefined;
}

export function useComposerPromptSuggestion(
  sessionId: string | undefined,
): ComposerPromptSuggestion {
  const owner = useWebuiApplicationOptional()?.promptSuggestions;
  const state = useSyncExternalStore(
    owner ? owner.subscribe : noopSubscribe,
    owner ? owner.getSnapshot : emptySnapshot,
    owner ? owner.getSnapshot : emptySnapshot,
  );
  return {
    ...(owner ? { owner } : {}),
    enabled: state.enabled,
    suggestionText: sessionId ? state.suggestions[sessionId]?.text : undefined,
  };
}
