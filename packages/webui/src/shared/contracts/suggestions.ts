// Prompt-suggestion transport contracts.
//
// The suggestion is bound to one exact settled Turn of one Session: the
// runtime caches it briefly and never issues a model request on a read.

export interface WebuiPromptSuggestionRequest {
  readonly id: string;
  readonly turnId: string;
}

export type WebuiPromptSuggestionReadStatus =
  | "ready"
  | "absent"
  | "cancelled"
  | "expired"
  | "disabled"
  | "other_account";

export interface WebuiPromptSuggestionUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface WebuiPromptSuggestionResult {
  readonly status: WebuiPromptSuggestionReadStatus;
  readonly suggestion?: string;
  readonly promptVersion?: string;
  readonly generatedAt?: number;
  readonly elapsedMs?: number;
  readonly usage?: WebuiPromptSuggestionUsage;
}

export interface WebuiCancelPromptSuggestionResult {
  readonly cancelled: boolean;
}
