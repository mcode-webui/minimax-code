/** Persisted account-scoped suggestion policy. */
export interface MiniAppSuggestionEntry {
  readonly requestId: string;
  readonly sessionId: string;
  readonly sourceMessageId: string;
  readonly exposedAt: number;
  dismissedAt?: number;
  invalidated?: boolean;
}

export interface MiniAppSuggestionGenerated {
  readonly sessionId: string;
  readonly generatedAt: number;
}

export interface MiniAppSuggestionPolicyState {
  timeZone: string;
  entries: MiniAppSuggestionEntry[];
  generated?: MiniAppSuggestionGenerated[];
  cancelledRequestIds?: string[];
  historyUnusableSince?: number;
  lastHistoryCleanupAt?: number;
}

export interface MiniAppSuggestionState {
  suggestionPolicy?: MiniAppSuggestionPolicyState;
}

export interface MiniAppSuggestionRequest {
  readonly requestId: string;
  readonly sessionId: string;
  readonly sourceMessageId: string;
}

export type MiniAppSuggestionRefusalReason =
  | 'cancelled'
  | 'dismissed'
  | 'history_unusable'
  | 'frequency_limited'
  | 'session_suggested';

export interface MiniAppSuggestionDecision {
  readonly admitted: boolean;
  readonly reason?: MiniAppSuggestionRefusalReason | 'admitted';
}

export interface MiniAppSuggestionExposeInput extends MiniAppSuggestionRequest {
  readonly prepareOnly?: boolean;
}

export interface MiniAppSuggestionReviewResult {
  readonly admitted: boolean;
  readonly reason?: string;
}

export interface MiniAppSuggestionPreference {
  readonly enabled: boolean;
  readonly enabledSince?: number;
}

export interface MiniAppSuggestionAccountPreferencePort {
  read(): MiniAppSuggestionPreference | undefined;
  write(enabled: boolean): MiniAppSuggestionPreference | undefined;
}

export type MiniAppSuggestionLanguage = 'zh' | 'en';

export interface MiniAppSuggestionToolCall {
  readonly toolName?: string;
  readonly toolCallStatus?: number;
  readonly toolCallResultData?: unknown;
}

/** Transport-neutral message shape used to build review material. */
export interface MiniAppReviewMessage {
  readonly msgId?: string;
  readonly role?: string;
  readonly msgContent?: string;
  readonly turnId?: string;
  readonly finishReason?: string;
  readonly toolCalls?: readonly MiniAppSuggestionToolCall[];
}

export interface MiniAppReviewMaterial {
  readonly material: string;
  readonly legacyTag: boolean;
  readonly revision: string;
  readonly authoringReference: string;
}

export interface MiniAppSuggestionReviewSource extends MiniAppReviewMaterial {
  review(signal: AbortSignal): Promise<boolean | 'unavailable' | 'needs_turn'>;
}

export interface MiniAppSuggestionReviewSourceReader {
  read(
    accountId: string,
    input: {
      readonly requestId: string;
      readonly sessionId: string;
      readonly sourceMessageId: string;
    },
    signal: AbortSignal,
  ): Promise<MiniAppReviewMaterial | undefined>;
}

export interface MiniAppSuggestionQualityPort {
  review(
    sessionId: string,
    messageId: string,
    material: string,
    signal: AbortSignal,
  ): Promise<boolean | 'unavailable' | 'needs_turn'>;
}

export interface MiniAppSuggestionReferencePort {
  referenceForCreation(
    accountId: string,
    sessionId: string,
    recommendationId: string,
  ): Promise<string | undefined>;
}
