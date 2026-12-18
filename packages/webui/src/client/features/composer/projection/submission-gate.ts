/**
 * The composer's submission gate, read by both the send button and the editor's
 * Enter handler.
 *
 * It was two expressions inline in the component, which made the one
 * rule — the button and Enter accept exactly the same submissions — impossible
 * to check without rendering the whole composer, and possible to drift apart one
 * edit at a time. As a read it has one definition and one test; the component
 * computes it once per render and hands the same value to both consumers.
 *
 * A normal turn can be sent or queued. A matched runnable slash command uses
 * its own command transport, and does not require either turn destination.
 * Something must still be submitted: a non-empty draft or at least one staged
 * attachment.
 *
 * A submission already in flight blocks the next one: both the slash command
 * runner and a goal submit hold the gate, so a second Enter cannot start a
 * second turn on top of the first.
 */

export interface WebuiComposerSubmitGateInput {
  /** The substrate publishes a send for this session. */
  readonly canCompose: boolean;
  /** The substrate publishes an enqueue for this session. */
  readonly canQueue: boolean;
  /** A matched runnable slash command has its own transport path. */
  readonly commandCanRun?: boolean;
  /** A model/source refusal blocks a turn submission, not a runnable command. */
  readonly modelBlocked?: boolean;
  /** The draft as the editor holds it; whitespace counts, as it always has. */
  readonly draft: string;
  /** How many attachments and URL references are staged. */
  readonly attachmentCount: number;
  /** A slash command is running. */
  readonly commandRunning: boolean;
  /** A goal submission is in flight. */
  readonly goalSubmitting: boolean;
}

export interface WebuiComposerSubmitGate {
  /** There is something to submit and somewhere to submit it. */
  readonly sendable: boolean;
  /** The send button is disabled and Enter does not submit. */
  readonly submitBlocked: boolean;
}

export function readWebuiComposerSubmitGate(
  input: WebuiComposerSubmitGateInput,
): WebuiComposerSubmitGate {
  const hasInput = input.draft.length > 0 || input.attachmentCount > 0;
  const sendable = (input.canCompose || input.canQueue || input.commandCanRun === true) && hasInput;
  return {
    sendable,
    submitBlocked:
      !sendable ||
      input.commandRunning ||
      input.goalSubmitting ||
      (input.modelBlocked === true && input.commandCanRun !== true),
  };
}

/**
 * Why the composer must not submit a turn for the currently selected model.
 *
 * The server is still the authority for account validity and charging; this
 * refusal keeps the browser from sending a request with no trustworthy source,
 * or from omitting a selection so a default account could be charged instead.
 */
export interface WebuiComposerModelRefusalInput {
  readonly managedAccounts: boolean;
  readonly directorySnapshotPresent: boolean;
  readonly selectedModelPresent: boolean;
  readonly invalidSource: boolean;
  readonly modelUnavailable: boolean;
  readonly statusError?: string;
  readonly sourceKind?:
    | "follow-active"
    | "pinned"
    | "provider-owned";
  readonly activeAccountRef?: string;
  /** Whether the pinned account still exists in the directory snapshot. */
  readonly pinnedAccountKnown?: boolean;
  /** Whether the pinned account's directory status is ready. */
  readonly pinnedAccountReady?: boolean;
  readonly accountUnavailable?: boolean;
}

export function readWebuiComposerModelRefusal(
  input: WebuiComposerModelRefusalInput,
): string | undefined {
  if (!input.selectedModelPresent) {
    return input.managedAccounts && !input.directorySnapshotPresent
      ? "账号目录尚未就绪，无法确认执行账号；请刷新账号目录后再发送。"
      : undefined;
  }
  if (input.invalidSource) return "模型来源无效，请重新选择模型。";
  if (input.statusError !== undefined) return input.statusError;
  if (input.modelUnavailable) {
    return "当前模型来源不可用，请改选模型或重新授权该账号。";
  }
  if (input.managedAccounts) {
    if (!input.directorySnapshotPresent && input.sourceKind !== "provider-owned") {
      return "账号目录尚未就绪，无法确认执行账号；请刷新账号目录或选择本地模型后再发送。";
    }
    if (input.directorySnapshotPresent && input.sourceKind === "pinned") {
      if (input.pinnedAccountKnown === false) {
        return "固定账号已不可用或已被移除，请改选其他来源的模型。";
      }
      if (input.pinnedAccountReady === false) {
        return "固定账号需要重新授权或验证，请完成授权后再发送。";
      }
    }
    if (input.sourceKind === "follow-active" && input.activeAccountRef === undefined) {
      return "当前没有可用的默认账号；请先登录或选择具体来源的模型。";
    }
  }
  if (
    input.accountUnavailable === true &&
    input.sourceKind !== "pinned" &&
    input.sourceKind !== "provider-owned"
  ) {
    return "No usable credentials are available for the selected model.";
  }
  return undefined;
}
