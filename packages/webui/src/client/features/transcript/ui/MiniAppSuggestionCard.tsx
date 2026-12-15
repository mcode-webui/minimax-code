// The Mini App recommendation card inside an assistant transcript block.
//
// It is admitted before display, keeps the approved source snapshot bound to
// the creation through `recommendationId`, and exposes the three user outcomes:
// create, dismiss, or cancel an admission that unmounted mid-flight.

import { useEffect, useRef, useState, type ReactElement } from "react";

import type { WebuiTranscriptCommands } from "../contracts/session-read-port.js";
import type { WebuiTranscriptMiniAppSuggestion } from "../projection/miniapp-suggestion.js";
import { webuiMiniAppSuggestionCreationRequest } from "../projection/miniapp-suggestion.js";
import { WebuiButton } from "../../../ui/button.js";
import { FeedbackError } from "../../../ui/feedback.js";
import type { MiniAppSuggestionBrief } from "@mavis/shared/miniapp-suggestion";

type SuggestionCommands = Pick<
  WebuiTranscriptCommands,
  | "reviewMiniAppSuggestion"
  | "dismissMiniAppSuggestion"
  | "cancelMiniAppSuggestion"
  | "startMiniAppCreation"
>;

export function MiniAppSuggestionCard({
  suggestion,
  sessionId,
  commands,
}: {
  readonly suggestion: WebuiTranscriptMiniAppSuggestion;
  readonly sessionId: string;
  readonly commands: SuggestionCommands;
}): ReactElement | null {
  const { brief, requestId, sourceMessageId } = suggestion;
  const review = commands.reviewMiniAppSuggestion;
  const start = commands.startMiniAppCreation;
  const [admitted, setAdmitted] = useState(false);
  const [phase, setPhase] = useState<"checking" | "shown" | "creating" | "created">(
    "checking",
  );
  const [error, setError] = useState<string>();
  const settledRef = useRef(false);

  useEffect(() => {
    if (!review || !start) return undefined;
    let cancelled = false;
    settledRef.current = false;
    void review({ requestId, sessionId, sourceMessageId })
      .then((result) => {
        settledRef.current = true;
        if (cancelled) {
          if (result.admitted) {
            void commands.cancelMiniAppSuggestion?.(requestId).catch(() => undefined);
          }
          return;
        }
        if (result.admitted) {
          setAdmitted(true);
          setPhase("shown");
        }
      })
      .catch((failure: unknown) => {
        settledRef.current = true;
        if (!cancelled) {
          setError(
            failure instanceof Error ? failure.message : "无法确认推荐卡片是否可显示",
          );
        }
      });
    return () => {
      cancelled = true;
      // A card unmounted while its admission is still pending cancels the
      // exposure; once admitted, leaving the page keeps the record restorable.
      if (!settledRef.current) {
        void commands.cancelMiniAppSuggestion?.(requestId).catch(() => undefined);
      }
    };
    // The request identity is stable for this message; the callbacks come from
    // the application's stable command table.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId, sessionId, sourceMessageId, review, start]);

  if (!review || !start) return null;

  const create = async (): Promise<void> => {
    if (phase === "creating" || phase === "created") return;
    setPhase("creating");
    setError(undefined);
    try {
      const creation = await start({
        ...webuiMiniAppSuggestionCreationRequest(
          suggestion,
          sessionId,
          `miniapp-create-${Date.now().toString(36)}-${requestId.slice(-8)}`,
        ),
      });
      setPhase("created");
      // The card has been answered by creating the app; do not offer it again
      // on a later visit to this conversation.
      void commands.dismissMiniAppSuggestion?.(requestId).catch(() => undefined);
      void creation;
    } catch (failure) {
      setPhase("shown");
      setError(failure instanceof Error ? failure.message : "创建 Mini App 失败");
    }
  };

  const dismiss = async (): Promise<void> => {
    if (phase === "creating") return;
    setError(undefined);
    try {
      await commands.dismissMiniAppSuggestion?.(requestId);
      setAdmitted(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "关闭推荐失败");
    }
  };

  if (!admitted) {
    return error ? (
      <p
        className="webui-miniapp-suggestion-error text-text_default_tertiary"
        data-testid="miniapp-suggestion-error"
      >
        {error}
      </p>
    ) : null;
  }

  return (
    <MiniAppSuggestionCardContent
      brief={brief}
      requestId={requestId}
      phase={phase}
      {...(error ? { error } : {})}
      onCreate={() => void create()}
      onDismiss={() => void dismiss()}
    />
  );
}

export interface MiniAppSuggestionCardContentProps {
  readonly brief: MiniAppSuggestionBrief;
  readonly requestId: string;
  readonly phase: "checking" | "shown" | "creating" | "created";
  readonly error?: string;
  readonly onCreate: () => void;
  readonly onDismiss: () => void;
}

/** Pure admitted-card markup; the card owns only admission and action state. */
export function MiniAppSuggestionCardContent({
  brief,
  requestId,
  phase,
  error,
  onCreate,
  onDismiss,
}: MiniAppSuggestionCardContentProps): ReactElement {
  return (
    <section
      className="webui-miniapp-suggestion"
      data-testid="miniapp-suggestion-card"
      data-request-id={requestId}
      aria-label={`Mini App 推荐：${brief.title}`}
    >
      <header className="webui-miniapp-suggestion-head">
        <strong data-testid="miniapp-suggestion-title">{brief.title}</strong>
        <span data-testid="miniapp-suggestion-reason">{brief.reason}</span>
      </header>
      <dl className="webui-miniapp-suggestion-details" data-testid="miniapp-suggestion-details">
        <div>
          <dt>已确认</dt>
          <dd>{brief.accepted}</dd>
        </div>
        <div>
          <dt>固定规则</dt>
          <dd>{brief.rules}</dd>
        </div>
        <div>
          <dt>输入</dt>
          <dd>{brief.inputs}</dd>
        </div>
        <div>
          <dt>输出</dt>
          <dd>{brief.outputs}</dd>
        </div>
      </dl>
      {phase === "created" ? (
        <p data-testid="miniapp-suggestion-created">
          已开始创建，正在打开创作会话。
        </p>
      ) : null}
      {error ? (
        <FeedbackError
          message={error}
          className="webui-miniapp-suggestion-error"
          testId="miniapp-suggestion-error"
        />
      ) : null}
      {phase !== "created" ? (
        <footer className="webui-miniapp-suggestion-actions">
          <WebuiButton
            variant="primary"
            size="compact"
            type="button"
            disabled={phase === "creating"}
            data-testid="miniapp-suggestion-create"
            onClick={onCreate}
          >
            {phase === "creating" ? "正在创建…" : "创建 Mini App"}
          </WebuiButton>
          <WebuiButton
            variant="plain"
            size="compact"
            type="button"
            disabled={phase === "creating"}
            data-testid="miniapp-suggestion-dismiss"
            onClick={onDismiss}
          >
            不用了
          </WebuiButton>
        </footer>
      ) : null}
    </section>
  );
}
