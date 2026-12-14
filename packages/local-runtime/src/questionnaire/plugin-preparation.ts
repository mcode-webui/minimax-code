// Inline Plugin recommendation cards.
//
// The card is a synthetic single-step questionnaire so the existing reply
// validator and pause/resume lifecycle accept "ready"; the UI renders the card
// from `modePayload.pluginPreparation`, not from that step.

import {
  PLUGIN_PREPARATION_READY_OPTION_ID,
  PLUGIN_PREPARATION_STEP_ID,
  type AskQuestionnairePresentation,
  type AskQuestionnaireRequest,
  type AskUserToolInput,
  type PluginPreparationRequest,
} from '@mavis/shared/questionnaire';

export const PLUGIN_PREPARATION_MODE = 'plugin-preparation';

/** Inline card: never replaces the composer and has no step navigation. */
export const PLUGIN_PREPARATION_PRESENTATION: AskQuestionnairePresentation = Object.freeze({
  replaceComposer: false,
  showProgress: false,
  allowBackNavigation: false,
});

export function pluginPreparationToolInput(input: {
  readonly title: string;
  readonly question: string;
}): AskUserToolInput {
  return {
    title: input.title,
    steps: [
      {
        id: PLUGIN_PREPARATION_STEP_ID,
        question: input.question,
        options: [{ id: PLUGIN_PREPARATION_READY_OPTION_ID, label: 'Ready' }],
      },
    ],
  };
}

export function readPluginPreparationRequest(
  request: Pick<AskQuestionnaireRequest, 'mode' | 'modePayload'>,
): PluginPreparationRequest | undefined {
  return request.mode === PLUGIN_PREPARATION_MODE
    ? request.modePayload?.pluginPreparation
    : undefined;
}
