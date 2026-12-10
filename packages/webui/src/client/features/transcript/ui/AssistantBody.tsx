// WebuiAssistantBody — the assistant message body. It renders <WebuiDiffCard>
// at its end.

import { useId, useState, type ReactElement } from "react";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiAgentAvatar } from "../../../ui/agent-avatar.js";
import { WebuiIconAlertTriangle, WebuiIconChevronDown, WebuiIconFileForName } from "../../../shell/icons.js";
import { WebuiInline, WebuiStack } from "../../../ui/layout-primitives.js";
import { WebuiDisclosure, WebuiMotionSlot } from "../../../ui/page.js";
import { ActivityIndicator } from "./ActivityIndicator.js";
import { WebuiFileMedia, WebuiMarkdown } from "./markdown.public.js";
import { basenamePath } from "../../../projection/common/paths.js";
import { parseWebuiMessageFileReference, type WebuiMessageFileReference } from "../projection/message-file-reference.js";
import { webuiActivitySummary } from "../projection/tool-projection.js";
import { MessageAttachments, type MessageAttachment } from "./MessageAttachments.js";
import type { WebuiTurnDiffView } from "../../../../shared/contracts/session.js";
import type { WebuiTranscriptProcessSegment, WebuiTranscriptActivityPart } from "../contracts/transcript-view.js";

import { WebuiDiffCard } from "./DiffCard.js";
import { useWebuiTurnReviewAvailable } from "../../review/bindings/use-turn-review.public.js";
import {
  WebuiActivityGroup,
  type WebuiActivityGroupItem,
  WebuiThinkingBlock,
  WebuiTurnProcess,
} from "./TranscriptPrimitives.js";

interface WebuiTranscriptActivityEntry {
  readonly messageId: string;
  readonly part: WebuiTranscriptActivityPart;
}

interface RenderedWebuiTranscriptActivityRow {
  readonly messageId: string;
  readonly element: ReactElement;
}

function renderActivityParts(
  entries: readonly WebuiTranscriptActivityEntry[],
  streaming: boolean,
  authoritativeDiffAvailable: boolean,
  processExpanded: boolean,
  processingStartedAtMs?: number,
  onOpenFile?: (reference: WebuiMessageFileReference) => void,
  workspaceDir?: string,
  collapsedVisiblePart?: WebuiTranscriptActivityPart,
  collapseNestedThinking = false,
): RenderedWebuiTranscriptActivityRow[] {
  const rows: RenderedWebuiTranscriptActivityRow[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    const { messageId, part } = entry;
    if (part.type === "text" && !processExpanded && part === collapsedVisiblePart) continue;
    if (part.type === "asset_list" && !processExpanded) continue;
    if (part.type === "tool" || part.type === "thinking") {
      const activityItems: WebuiActivityGroupItem[] = [];
      let cursor = index;
      while (cursor < entries.length) {
        const next = entries[cursor]?.part;
        if (next?.type === "thinking") {
          const thoughtTexts = [next.text];
          let durationMs = next.durationMs;
          cursor += 1;
          while (entries[cursor]?.part.type === "thinking") {
            const thought = entries[cursor]?.part;
            if (thought?.type === "thinking") {
              thoughtTexts.push(thought.text);
              durationMs ??= thought.durationMs;
            }
            cursor += 1;
          }
          activityItems.push({ type: "thinking", text: thoughtTexts.join("\n\n"), ...(durationMs !== undefined ? { durationMs } : {}), ...(streaming ? { streaming: true } : {}) });
          continue;
        }
        if (next?.type === "tool") {
          activityItems.push({ type: "tool", tool: next.tool });
          cursor += 1;
          continue;
        }
        break;
      }
      const tools = activityItems.flatMap((item) => item.type === "tool" ? [item.tool] : []);
      const thoughts = activityItems.filter((item): item is Extract<WebuiActivityGroupItem, { type: "thinking" }> => item.type === "thinking");
      if (tools.length > 0 && thoughts.length > 0) {
        rows.push({ messageId, element: <WebuiActivityGroup key={`${messageId}-activity-${index}`} tools={tools} activityItems={activityItems} authoritativeDiffAvailable={authoritativeDiffAvailable} showStreamingStatus={false} initiallyExpanded /> });
      } else if (tools.length > 0) {
        rows.push({ messageId, element: <WebuiActivityGroup key={`${messageId}-tools-${index}`} tools={tools} authoritativeDiffAvailable={authoritativeDiffAvailable} /> });
      } else {
        thoughts.forEach((thought, thoughtIndex) => rows.push({ messageId, element: <WebuiThinkingBlock key={`${messageId}-thinking-${index}-${thoughtIndex}`} text={thought.text} durationMs={thought.durationMs} streaming={streaming} processingStartedAtMs={processingStartedAtMs} summaryLabel="思考 1 次" showDetailHeading showStreamingStatus={false} initiallyExpanded={!collapseNestedThinking} /> }));
      }
      index = cursor - 1;
    } else if (part.type === "text") {
      rows.push({ messageId, element: <div className="webui-assistant-answer" key={`${messageId}-ordered-text-${index}`} data-webui-message-kind="assistant"><WebuiMarkdown source={part.text} streaming={streaming} onOpenFile={onOpenFile} workspaceDir={workspaceDir} /></div> });
    } else if (part.type === "cognitive" || part.type === "compaction") {
      rows.push({ messageId, element: <WebuiThinkingBlock key={`${messageId}-${part.type}-${index}`} text={part.text} streaming={streaming} processingStartedAtMs={processingStartedAtMs} summaryLabel={part.type === "compaction" ? "上下文整理" : "思考过程"} showDetailHeading={part.type !== "compaction"} showStreamingStatus={false} initiallyExpanded={part.type === "cognitive"} /> });
    } else if (part.type === "delegation") {
      rows.push({ messageId, element: <div className="webui-agent-delegation" key={`${messageId}-delegation-${index}`} data-webui-agent-activity="delegation" data-active={streaming && index === entries.length - 1 ? "true" : undefined}><span className="webui-agent-delegation-summary"><WebuiAgentAvatar agentName={String(part.message.fromAgent ?? "Agent")} size="tiny" /><span className="webui-agent-activity-title">{`${String(part.message.fromAgent ?? "Agent")} 发给 ${String(part.message.toAgent ?? "Agent")}`}</span></span>{typeof part.message.content === "string" ? <WebuiMarkdown source={part.message.content} onOpenFile={onOpenFile} workspaceDir={workspaceDir} /> : null}</div> });
    } else if (part.type === "agent_joined") {
      const agents: Record<string, unknown>[] = [];
      while (entries[index]?.part.type === "agent_joined") {
        const joined = entries[index]?.part;
        if (joined?.type === "agent_joined") agents.push(joined.agent);
        index += 1;
      }
      index -= 1;
      rows.push({ messageId, element: <WebuiAgentJoinedGroup key={`${messageId}-joined-${index}`} agents={agents} /> });
    } else if (part.type === "runtime_warning") {
      rows.push({ messageId, element: <div className="webui-runtime-warning" key={`${messageId}-runtime-warning-${index}`} data-webui-runtime-warning="true" role="note"><span className="webui-runtime-warning-title"><WebuiIconAlertTriangle className="webui-runtime-warning-icon" /><span>{part.title}</span>{part.meta ? <span className="webui-runtime-warning-meta">{part.meta}</span> : null}</span><WebuiMarkdown source={part.text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} /></div> });
    } else {
      rows.push({ messageId, element: <WebuiDeliveredAssets key={`${messageId}-assets-${index}`} assets={part.assets} workspaceDir={workspaceDir} onOpenFile={onOpenFile} /> });
    }
  }
  return rows;
}

function WebuiDeliveredAssets({ assets, workspaceDir, onOpenFile }: {
  readonly assets: readonly Record<string, unknown>[];
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: WebuiMessageFileReference) => void;
}): ReactElement | null {
  if (assets.length === 0) return null;
  return <WebuiStack as="ul" gap="small" className="webui-delivered-assets" data-testid="delivered-assets-list">{assets.map((asset, index) => {
    const src = typeof asset.src === "string" ? asset.src : "";
    const name = String(asset.name ?? (basenamePath(src) || "文件"));
    const caption = typeof asset.caption === "string" && asset.caption !== name ? asset.caption : undefined;
    const reference = src ? parseWebuiMessageFileReference(src, workspaceDir) : undefined;
    const label = <WebuiInline as="span" inline gap="tight"><span className="webui-delivered-asset-icon" aria-hidden="true"><WebuiIconFileForName fileName={src} /></span><span>{name}</span></WebuiInline>;
    return <li key={`${src}-${index}`} className="webui-delivered-asset" data-deleted={asset.deleted === true ? "true" : undefined}>{reference && onOpenFile ? <a className="webui-message-file-link" href={reference.path} title={reference.path} data-webui-file-reference={reference.path} onClick={(event) => { event.preventDefault(); onOpenFile(reference); }}>{label}</a> : <span>{label}</span>}{caption ? <span className="webui-delivered-asset-caption"> — {caption}</span> : null}{asset.deleted === true ? <span className="webui-delivered-asset-deleted">已删除</span> : null}{reference ? <WebuiFileMedia path={reference.path} /> : null}</li>;
  })}</WebuiStack>;
}

function WebuiAgentJoinedGroup({
  agents,
}: {
  readonly agents: readonly Record<string, unknown>[];
}): ReactElement | null {
  const [expanded, setExpanded] = useState(false);
  const disclosureId = useId();
  if (agents.length === 0) return null;
  return (
    <section className="webui-agent-joined-group" data-webui-agent-activity="agent-joined-group">
      <WebuiButton
        variant="plain"
        size="regular"
        className="webui-agent-joined-toggle"
        aria-expanded={expanded}
        aria-controls={disclosureId}
        aria-label="分配任务"
        onClick={() => setExpanded((value) => !value)}
      >
        <span>分配任务</span>
        <WebuiMotionSlot kind="disclosure-transform" rotation={expanded ? 0 : -90}>
          <WebuiIconChevronDown className="webui-agent-joined-chevron" aria-hidden="true" />
        </WebuiMotionSlot>
      </WebuiButton>
      <WebuiDisclosure id={disclosureId} open={expanded} className="webui-agent-joined-disclosure">
        <div className="webui-agent-joined-list" data-testid="agent-task-list">
          {agents.map((agent, index) => {
            const name = String(agent.agentName ?? agent.name ?? "Agent");
            const title = String(agent.title ?? name);
            return (
              <div
                className="webui-agent-joined-row"
                key={String(agent.sessionId ?? `${name}-${index}`)}
                data-testid="agent-task-row"
                data-webui-agent-task-session={typeof agent.sessionId === "string" ? agent.sessionId : undefined}
              >
                <WebuiAgentAvatar agent={agent} size="compact" />
                <span className="webui-agent-joined-name">@{name}</span>
                <span className="webui-agent-joined-title">{title}</span>
              </div>
            );
          })}
        </div>
      </WebuiDisclosure>
    </section>
  );
}

export function WebuiAssistantBody({
  messageId,
  sessionId,
  workspaceDir,
  assistantMessageId,
  turnId,
  changeSetId,
  initialDiff,
  onOpenFile,
  onOpenTurnReview,
  thinking,
  thinkingDurationMs,
  processingStartedAtMs,
  totalRequestDurationMs,
  totalOutputTokens,
  wallClockDurationMs,
  tools,
  answers,
  attachments,
  streaming = false,
  ptcProgramRunning = false,
  processSegments,
  processInitiallyExpanded,
  processForceExpanded,
}: {
  readonly messageId: string;
  readonly sessionId?: string;
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: WebuiMessageFileReference) => void;
  readonly onOpenTurnReview?: (view: WebuiTurnDiffView, selectedPath?: string) => void;
  readonly assistantMessageId?: string;
  readonly turnId?: string;
  readonly changeSetId?: string;
  readonly initialDiff?: WebuiTurnDiffView;

  readonly thinking?: string;
  readonly thinkingDurationMs?: number;
  readonly processingStartedAtMs?: number;
  /** Sum of `usage.requestDurationMs` across the turn's assistant messages
   *  when the runtime reports it. Falls back to `wallClockDurationMs`. */
  readonly totalRequestDurationMs?: number;
  /** Sum of `usage.outputTokens` across the turn's assistant messages. */
  readonly totalOutputTokens?: number;
  /** Wall-clock duration computed from message timestamps inside the turn
   *  (oldest user → newest assistant). Used when the runtime doesn't emit
   *  a per-request duration. */
  readonly wallClockDurationMs?: number;
  readonly tools?: readonly Record<string, unknown>[];
  readonly answers: readonly string[];
  readonly attachments?: readonly MessageAttachment[];
  readonly streaming?: boolean;
  /** A running PTC program whose own row the transcript hides. */
  readonly ptcProgramRunning?: boolean;
  readonly processSegments?: readonly WebuiTranscriptProcessSegment[];
  readonly processInitiallyExpanded?: boolean;
  readonly processForceExpanded?: boolean;
}): ReactElement {
  const segments = processSegments?.length
    ? processSegments
    : [
        {
          messageId,
          ...(thinking ? { thinking } : {}),
          ...(thinkingDurationMs !== undefined ? { thinkingDurationMs } : {}),
          ...(tools?.length ? { tools } : {}),
        } satisfies WebuiTranscriptProcessSegment,
      ];
  const processTextParts = segments.flatMap((segment) =>
    (segment.activityParts ?? []).filter(
      (part): part is Extract<WebuiTranscriptActivityPart, { type: "text" }> => part.type === "text",
    ),
  );
  const primaryAnswerPart = processTextParts[processTextParts.length - 1];
  // One activity disclosure is built for each run between assistant
  // replies. Keep each part's source message so rows can be returned to their
  // original segment, but group over the flattened sequence so a tool round
  // split across messageIds does not create a second disclosure.
  const orderedProcessEntries: WebuiTranscriptActivityEntry[] = segments.flatMap((segment) => {
    if (segment.activityParts?.length) return segment.activityParts.map((part) => ({ messageId: segment.messageId, part }));
    return [
      ...(segment.thinking?.trim()
        ? [{ messageId: segment.messageId, part: { type: "thinking", text: segment.thinking, ...(segment.thinkingDurationMs !== undefined ? { durationMs: segment.thinkingDurationMs } : {}) } satisfies WebuiTranscriptActivityPart }]
        : []),
      ...(segment.tools ?? []).map((tool) => ({ messageId: segment.messageId, part: { type: "tool", tool } satisfies WebuiTranscriptActivityPart })),
    ];
  });
  const deliveredEntries = orderedProcessEntries.flatMap((entry) => entry.part.type === "asset_list"
    ? [{ messageId: entry.messageId, assets: entry.part.assets }]
    : []);
  const processSummaryParts = [
    ...(() => {
      const count = orderedProcessEntries.filter((entry) => entry.part.type === "thinking").length;
      return count > 0 ? [`思考 ${count} 次`] : [];
    })(),
    ...(() => {
      const toolsInProcess = orderedProcessEntries.flatMap((entry) => entry.part.type === "tool" ? [entry.part.tool] : []);
      return toolsInProcess.length > 0 ? [webuiActivitySummary(toolsInProcess)] : [];
    })(),
  ];
  const hasExpandableProcessContent = Boolean(
    thinking?.trim() ||
    tools?.length ||
    processSegments?.some((segment) => segment.activityParts?.length),
  );
  const activityEntryCount = orderedProcessEntries.filter((entry) => entry.part.type !== "text").length;
  const hasMergedActivity = activityEntryCount > 1;
  // A runtime warning is a notification the reader came to see. Without this
  // a turn whose only non-thinking activity is the warning renders it inside
  // the collapsed process disclosure — delivered, but invisible. Any warning
  // in the entries expands the disclosure, which is a superset of that case
  // and the intended behaviour: a warning is never delivered collapsed.
  const hasRuntimeWarning = orderedProcessEntries.some((entry) => entry.part.type === "runtime_warning");
  const expandProcessByDefault = processInitiallyExpanded ?? (
    hasMergedActivity || hasRuntimeWarning || orderedProcessEntries.filter((entry) => entry.part.type === "thinking").length === 1
  );
  const hasProcessDuration =
    typeof processingStartedAtMs === "number" ||
    typeof totalRequestDurationMs === "number" ||
    typeof wallClockDurationMs === "number";
  // Whether the runtime can answer a turn diff at all: the owner holds the
  // capability, and this decides whether edit-tool output may be read as the
  // authoritative diff (see `WebuiActivityGroup`).
  const authoritativeDiffAvailable = useWebuiTurnReviewAvailable();
  const renderProcessContent = (processExpanded: boolean) => {
    const renderedRows = renderActivityParts(
      orderedProcessEntries,
      streaming,
      authoritativeDiffAvailable,
      processExpanded,
      processingStartedAtMs,
      onOpenFile,
      workspaceDir,
      primaryAnswerPart,
      hasMergedActivity,
    );
    return (
      <WebuiStack gap="large" className="activity-group-content webui-turn-process-segments">
        {segments.map((segment, index) => <div key={`${segment.messageId}-${index}`} className="webui-turn-process-segment">
          {renderedRows.filter((row) => row.messageId === segment.messageId).map((row) => row.element)}
        </div>)}
      </WebuiStack>
    );
  };
  return (
    <WebuiStack
      gap="roomy"
      className="webui-assistant-body text-sm"
      data-webui-assistant-body={messageId}
    >
      {hasExpandableProcessContent || hasProcessDuration ? (
        <WebuiTurnProcess
          active={streaming}
          startedAtMs={processingStartedAtMs}
          {...(!streaming && totalRequestDurationMs !== undefined
            ? { endedAtMs: (processingStartedAtMs ?? 0) + totalRequestDurationMs }
            : {})}
          tokenCount={
            !streaming && typeof totalOutputTokens === "number"
              ? totalOutputTokens
              : answers.reduce((sum, answer) => sum + answer.length, 0)
          }
          requestDurationMs={totalRequestDurationMs}
          wallClockDurationMs={wallClockDurationMs}
          hasExpandableContent={hasExpandableProcessContent}
          summaryPrefix={processSummaryParts.join("，")}
          forceExpanded={processForceExpanded}
          initiallyExpanded={expandProcessByDefault}
          showLiveActivity={streaming && Boolean(thinking?.trim())}
          children={renderProcessContent}
          collapsedContent={(expanded) => !expanded && (primaryAnswerPart || deliveredEntries.length > 0)
            ? <WebuiStack gap="roomy">
                {primaryAnswerPart ? <div className="mt-2 webui-assistant-answer" data-webui-message-kind="assistant"><WebuiMarkdown source={primaryAnswerPart.text} streaming={streaming} onOpenFile={onOpenFile} workspaceDir={workspaceDir} /></div> : null}
                {deliveredEntries.map((entry, index) => <WebuiDeliveredAssets key={`${entry.messageId}-delivered-${index}`} assets={entry.assets} workspaceDir={workspaceDir} onOpenFile={onOpenFile} />)}
              </WebuiStack>
            : null}
        />
      ) : null}
      {/* The outer `run_code` row is hidden while the program runs; this row is
       *  the only thing that says the turn is still working rather than stuck. */}
      {ptcProgramRunning ? (
        <div className="webui-tool-row webui-ptc-program-running" data-webui-ptc-program-running="true">
          <span className="webui-tool-label">运行代码 · 运行中</span>
          <ActivityIndicator aria-hidden="true" />
        </div>
      ) : null}
      {primaryAnswerPart && !hasExpandableProcessContent ? (
        <div className="webui-assistant-answer" data-webui-message-kind="assistant">
          <WebuiMarkdown source={primaryAnswerPart.text} streaming={streaming} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />
        </div>
      ) : processTextParts.length > 0 ? null : answers.map((answer, index) => (
        <div
          key={`${messageId}-answer-${index}`}
          className="webui-assistant-answer"
          data-webui-message-kind="assistant"
        >
          <WebuiMarkdown source={answer} streaming={streaming} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />
        </div>
      ))}
      {/* The diff card sits after the assistant body so the
       * edited-files summary sits at the end of the message. */}
      <WebuiDiffCard
        sessionId={sessionId}
        workspaceDir={workspaceDir}
        assistantMessageId={assistantMessageId ?? messageId}
        turnId={turnId}
        changeSetId={changeSetId}
        initialView={initialDiff}
        onReview={onOpenTurnReview}
      />
      {attachments?.length ? (
        <MessageAttachments attachments={attachments} />
      ) : null}
    </WebuiStack>
  );
}
