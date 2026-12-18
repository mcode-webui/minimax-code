// Wire contract record: every exported
// declaration below records its wire purpose, its producer and its
// consumers, verified against the tree. Documentation only.
//
// | Declaration | Wire purpose | Producer | Consumers |
// | --- | --- | --- | --- |
// | `WebuiEnqueueMessageRequest` | Request to enqueue a message (id, content, model, attachments). | Browser `client/platform/transport.ts` (`enqueueMessage`). | `client/features/turn/contracts/execution-port.ts`; runtime `enqueueMessage` (`runtime/port.ts`; `runtime/harness/host-contract.ts`); `server/operation/interaction.ts`. |
// | `WebuiEnqueueMessageResult` | The enqueue outcome (itemId, status, position). | Runtime `enqueueMessage` (`runtime/harness/execution.ts`; CliService). | `client/features/turn/contracts/execution-port.ts`; `client/platform/transport.ts`; `runtime/harness/host-contract.ts`. |
// | `WebuiQueueItem` | One queued message in a session's queue. | Runtime `listQueueMessages` (`runtime/harness/execution.ts`). | `client/features/turn/contracts/execution-port.ts`; `client/features/composer/ui/WebuiComposer.tsx`; `client/features/composer/ui/QueuePanel.tsx`; `server/operation/queue.ts`. |
import type { WebuiAttachmentInput } from "./messages.js";
import type { WebuiModelSelection } from "./models.js";

export interface WebuiEnqueueMessageRequest {
  readonly id: string;
  readonly content: string;
  readonly model?: WebuiModelSelection;
  readonly clientRequestId?: string;
  readonly clientIntent?: string;
  readonly attachments?: readonly WebuiAttachmentInput[];
}

export interface WebuiEnqueueMessageResult {
  readonly itemId?: string;
  readonly status?: string;
  readonly position?: number;
}

/** The queued message's model choice, including its accepted source when the
 *  runtime projects one. Older runtimes omit the source and account metadata. */
export interface WebuiQueueModelInfo {
  readonly providerId?: string;
  readonly modelId?: string;
  readonly variant?: string;
  readonly displayName?: string;
  readonly contextLimit?: number;
  readonly supportedVariants?: readonly string[];
  readonly reasoning?: boolean;
  readonly thinking?: { readonly effort?: string } | null;
  readonly modelSource?: import("./models.js").WebuiModelSource;
  readonly accountLabel?: string;
  readonly resolvedAccountRef?: string;
  readonly available?: boolean;
}

export interface WebuiQueueItem {
  readonly itemId: string;
  readonly sessionId: string;
  readonly status: string;
  readonly content?: string;
  readonly source?: string;
  readonly modelInfo?: WebuiQueueModelInfo;
  readonly failedReason?: string;
  readonly createdAt?: number;
  readonly startedAt?: number;
  readonly finishedAt?: number;
}
