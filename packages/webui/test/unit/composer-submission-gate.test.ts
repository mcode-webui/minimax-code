// The composer's submission gate. The rule lived inline in the component, where
// the property that matters — that the button and Enter accept exactly the same
// submissions — could only be checked by rendering the whole composer. Here it
// is a read with a matrix.

import { describe, expect, it } from "vitest";

import {
  readWebuiComposerModelRefusal,
  readWebuiComposerSubmitGate,
} from "../../src/client/features/composer/projection/submission-gate.js";

const DESTINATION = { canCompose: true, canQueue: false };
const base = {
  draft: "hello",
  attachmentCount: 0,
  commandRunning: false,
  goalSubmitting: false,
} as const;

describe("the composer's submission gate", () => {
  it("accepts a draft when the substrate can send", () => {
    const gate = readWebuiComposerSubmitGate({ ...base, ...DESTINATION });
    expect(gate.sendable).toBe(true);
    expect(gate.submitBlocked).toBe(false);
  });

  it("accepts a queue-only destination: the queue is a destination too", () => {
    const gate = readWebuiComposerSubmitGate({ ...base, canCompose: false, canQueue: true });
    expect(gate.sendable).toBe(true);
    expect(gate.submitBlocked).toBe(false);
  });

  it("refuses when no destination is published, even with a draft", () => {
    const gate = readWebuiComposerSubmitGate({ ...base, canCompose: false, canQueue: false });
    expect(gate.sendable).toBe(false);
    expect(gate.submitBlocked).toBe(true);
  });

  it("refuses an empty submission: no draft and nothing staged", () => {
    const gate = readWebuiComposerSubmitGate({ ...base, ...DESTINATION, draft: "" });
    expect(gate.sendable).toBe(false);
    expect(gate.submitBlocked).toBe(true);
  });

  it("accepts an attachment-only submission", () => {
    const gate = readWebuiComposerSubmitGate({ ...base, ...DESTINATION, draft: "", attachmentCount: 2 });
    expect(gate.sendable).toBe(true);
    expect(gate.submitBlocked).toBe(false);
  });

  it("counts any non-empty draft; the component hands it an already-trimmed one", () => {
    // `draft` here is the composer's derived `messageDraft` (trimmed text plus
    // non-empty url references), so a whitespace-only editor draft arrives as
    // "". The read only answers "is there text", never "is it worth sending".
    const gate = readWebuiComposerSubmitGate({ ...base, ...DESTINATION, draft: "   " });
    expect(gate.submitBlocked).toBe(false);
    expect(
      readWebuiComposerSubmitGate({ ...base, ...DESTINATION, draft: "" }).submitBlocked,
    ).toBe(true);
  });

  it("blocks a second submission while a command runs", () => {
    const gate = readWebuiComposerSubmitGate({ ...base, ...DESTINATION, commandRunning: true });
    expect(gate.sendable).toBe(true);
    expect(gate.submitBlocked).toBe(true);
  });

  it("blocks a second submission while a goal submit is in flight", () => {
    const gate = readWebuiComposerSubmitGate({ ...base, ...DESTINATION, goalSubmitting: true });
    expect(gate.sendable).toBe(true);
    expect(gate.submitBlocked).toBe(true);
  });

  it("keeps the draft out of the gate: refusing never consumes the input", () => {
    // The gate is a pure read of "may a submit start"; it has no way to clear
    // the draft, which is what makes refusal and queue failure safe to show.
    const refused = readWebuiComposerSubmitGate({ ...base, canCompose: false, canQueue: false });
    expect(refused.submitBlocked).toBe(true);
    const stillThere = readWebuiComposerSubmitGate({ ...base, ...DESTINATION });
    expect(stillThere.submitBlocked).toBe(false);
  });

  it("blocks a normal turn for a model refusal but leaves a runnable slash command alone", () => {
    const blocked = readWebuiComposerSubmitGate({
      ...base,
      ...DESTINATION,
      modelBlocked: true,
    });
    expect(blocked.sendable).toBe(true);
    expect(blocked.submitBlocked).toBe(true);
    const command = readWebuiComposerSubmitGate({
      ...base,
      ...DESTINATION,
      commandCanRun: true,
      modelBlocked: true,
    });
    expect(command.submitBlocked).toBe(false);
  });
});

describe("the composer's model submission refusal", () => {
  const managedReady = {
    managedAccounts: true,
    directorySnapshotPresent: true,
    selectedModelPresent: true,
    invalidSource: false,
    modelUnavailable: false,
    sourceKind: "follow-active" as const,
    activeAccountRef: "acct-a",
  };

  it("refuses damaged or unavailable selected sources instead of omitting the selection", () => {
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        invalidSource: true,
      }),
    ).toContain("来源无效");
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        modelUnavailable: true,
      }),
    ).toContain("不可用");
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        statusError: "upstream rejected the credential",
      }),
    ).toBe("upstream rejected the credential");
  });

  it("refuses official sends when the account directory snapshot is missing", () => {
    for (const sourceKind of ["follow-active", "pinned"] as const) {
      expect(
        readWebuiComposerModelRefusal({
          ...managedReady,
          directorySnapshotPresent: false,
          sourceKind,
        }),
      ).toContain("账号目录尚未就绪");
    }
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        selectedModelPresent: false,
        directorySnapshotPresent: false,
      }),
    ).toContain("账号目录尚未就绪");
    // A local provider-owned model does not need the account directory.
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        directorySnapshotPresent: false,
        sourceKind: "provider-owned",
      }),
    ).toBeUndefined();
  });

  it("keeps legacy single-account hosts able to submit follow-active without a directory snapshot", () => {
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        managedAccounts: false,
        directorySnapshotPresent: false,
        activeAccountRef: undefined,
      }),
    ).toBeUndefined();
  });

  it("refuses a pinned account that disappeared or needs reauthorization", () => {
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        sourceKind: "pinned",
        pinnedAccountKnown: false,
        pinnedAccountReady: false,
      }),
    ).toContain("已不可用或已被移除");
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        sourceKind: "pinned",
        pinnedAccountKnown: true,
        pinnedAccountReady: false,
      }),
    ).toContain("重新授权或验证");
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        sourceKind: "pinned",
        pinnedAccountKnown: true,
        pinnedAccountReady: true,
      }),
    ).toBeUndefined();
    // A pinned model is unaffected by an unavailable active account.
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        sourceKind: "pinned",
        pinnedAccountKnown: true,
        pinnedAccountReady: true,
        accountUnavailable: true,
      }),
    ).toBeUndefined();
  });

  it("refuses follow-active without a resolved account and by default credential failure", () => {
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        activeAccountRef: undefined,
      }),
    ).toContain("没有可用的默认账号");
    expect(
      readWebuiComposerModelRefusal({
        ...managedReady,
        accountUnavailable: true,
      }),
    ).toBe("No usable credentials are available for the selected model.");
    expect(
      readWebuiComposerModelRefusal(managedReady),
    ).toBeUndefined();
  });
});
