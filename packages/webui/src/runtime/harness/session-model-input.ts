// Wire model selections carry `thinking: null` to mean "reset to the model's
// default", while the runtime's `ModelSelectionInput` omits thinking for the
// same intent. This converts the wire shape once, keeping the source fields
// B's model routing reads (`modelSource`, `expectedAccountRevision`).

import type { WebuiModelSelection } from "../../shared/contracts/models.js";

export type WebuiRuntimeModelSelection = Omit<WebuiModelSelection, "thinking"> & {
  readonly thinking?: { readonly effort?: string };
};

export function toRuntimeModelSelection(
  model: WebuiModelSelection,
): WebuiRuntimeModelSelection {
  const { thinking, ...rest } = model;
  return {
    ...rest,
    ...(thinking !== undefined && thinking !== null
      ? { thinking: { ...(thinking.effort !== undefined ? { effort: thinking.effort } : {}) } }
      : {}),
  };
}
