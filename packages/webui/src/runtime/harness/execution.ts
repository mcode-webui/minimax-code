// Execution, queueing, streaming, active turn, goal and compaction.
//
// Split out of the former `server/host.ts` `createHarnessPortFromHost`; the
// bodies are unchanged, only the module boundary moved.
import type { WebuiHarnessPort } from "../port.js";
import { mergeDesignEvents } from "../design/events.js";
import { toRuntimeModelSelection } from "./session-model-input.js";
import type { WebuiRuntimeHostHandle } from "./host-contract.js";
import { requireCliService, requireHostSlot } from "./requirements.js";
import {
  toWebuiCompactionResult,
  toWebuiEnqueueResult,
  toWebuiEventStream,
  toWebuiStreamResult,
  toRuntimeAttachmentRequest,
} from "./result-conversion.js";

export function createExecutionAdapter(
  host: WebuiRuntimeHostHandle,
): Pick<WebuiHarnessPort, "getActiveTurn" | "isGoalEnabled" | "getGoal" | "createGoal" | "patchGoal" | "clearGoal" | "sendMessage" | "enqueueMessage" | "resumeSession" | "watchEvents" | "abortSession" | "getPromptSuggestion" | "cancelPromptSuggestion" | "listQueueMessages" | "deleteQueueItem" | "steerQueueItem" | "requestCompaction"> {
  return {
    async getActiveTurn(request) {
      return requireCliService(host).getActiveTurn(request.id);
    },

    async isGoalEnabled() {
      return { enabled: requireCliService(host).isGoalEnabled() };
    },

    async getGoal(request) {
      return requireCliService(host).getGoal(request.sessionId);
    },

    async createGoal(request) {
      return requireCliService(host).createGoal(request);
    },

    async patchGoal(request) {
      const { sessionId, ...patch } = request;
      return requireCliService(host).patchGoal(sessionId, patch);
    },

    async clearGoal(request) {
      return { success: await requireCliService(host).clearGoal(request.sessionId) };
    },

    async sendMessage(request, signal) {
      const { model, ...rest } = request;
      const runtimeRequest = model
        ? { ...rest, model: toRuntimeModelSelection(model) }
        : rest;
      return toWebuiStreamResult(
        await requireCliService(host).sendMessage(
          toRuntimeAttachmentRequest(runtimeRequest),
          signal ? { signal } : {},
        ),
      );
    },

    async enqueueMessage(request) {
      const { model, ...rest } = request;
      const runtimeRequest = model
        ? { ...rest, model: toRuntimeModelSelection(model) }
        : rest;
      return toWebuiEnqueueResult(
        await requireCliService(host).enqueueMessage(
          toRuntimeAttachmentRequest(runtimeRequest),
          {},
        ),
      );
    },

    async resumeSession(request, signal) {
      return toWebuiStreamResult(
        await requireCliService(host).resumeSession(request, signal ? { signal } : {}),
      );
    },

    watchEvents(signal) {
      // Converted, and not drained: this stream runs for the life of the
      // application, so each event is copied as it is pulled rather than
      // collected. The runtime's payload is a per-type union of interfaces and
      // the wire declares an open record — a union of interfaces cannot satisfy
      // an index signature however alike the two look.
      const source = toWebuiEventStream(requireCliService(host).watchEvents(signal));
      const withDesign = host.design
        ? mergeDesignEvents(source, host.design.events.watch(signal), signal)
        : source;
      return host.watchAccountEvents
        ? mergeDesignEvents(withDesign, host.watchAccountEvents(signal), signal)
        : withDesign;
    },

    async abortSession(request) {
      return requireCliService(host).abortSession(request);
    },

    async getPromptSuggestion(request) {
      const service = requireCliService(host);
      return requireHostSlot(
        service.getPromptSuggestion,
        "getPromptSuggestion",
      ).call(service, request);
    },

    async cancelPromptSuggestion(request) {
      const service = requireCliService(host);
      return requireHostSlot(
        service.cancelPromptSuggestion,
        "cancelPromptSuggestion",
      ).call(service, request);
    },

    async listQueueMessages(request) {
      return requireCliService(host).listQueueMessages(request);
    },

    async deleteQueueItem(request) {
      return requireCliService(host).deleteQueueItem(request);
    },

    async steerQueueItem(request) {
      const result = await requireCliService(host).steerSession({
        id: request.id,
        queueItemId: request.itemId,
      });
      if (!result.success || !result.queueItemId || !result.turnId) {
        throw new Error("Runtime did not return the steered queue item and turn identities.");
      }
      return { success: true, queueItemId: result.queueItemId, turnId: result.turnId };
    },

    async requestCompaction(request) {
      // `cliService.requestCompaction` is optional on the harness. The
      // outer `cliService` guard stays even though the rest of the harness
      // port now goes through `requireCliService`: this is the one method
      // that the runner explicitly drives, so the failure message has to
      // be specific (the `/compact` slash command tells the user the host
      // does not support conversation compaction; folding the two errors
      // into one would only mention the CLI service).
      const cliService = requireCliService(host);
      return toWebuiCompactionResult(
        await requireHostSlot(
          cliService.requestCompaction,
          "requestCompaction",
        ).call(cliService, request),
      );
    },
  };
}
