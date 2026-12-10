// PTC (Programmatic Tool Calling) in the transcript, against the built client.
//
// PTC renders an outer `run_code` program call as the ordinary child calls the
// program made. The unit suite proves the projection (`flattenPtcParts`), but
// what a user sees is a different claim: the built client has to mount the
// projected parts into real tool rows, and the outer program must not leave a
// row of its own behind. These two cases follow the two paths the client
// actually receives:
//
// 1. A reload (`getMessages`) hands back the normalised history shape, where
//    calls are named `toolCallId` and a child points at its program with
//    `parentToolCallId`. The earlier projection read only `id`, so this path
//    used to render the outer row and the child independently — the exact
//    regression the first test exists to catch.
// 2. A live turn carries `parts[]` on `agent_message`, with the runtime's
//    snake_case names. A running program has no completed child yet and its
//    own row is hidden, so the transcript owes the reader a running row; if it
//    is missing the turn looks stuck with no tool activity at all.
//
// The running row is a live-only view: `projectLiveGroupViews` only computes
// `ptcProgramRunning` while `isTurnLive(streamPhase)`, so a persisted message
// with a running outer part would additionally need the unit-level live
// projection to mark it. The second case therefore drives a real streaming
// turn (send, then an `agent_message` frame) rather than seeding history.

import { expect } from "@playwright/test";

import {
  configureFixture,
  emitAgentMessage,
  liveIndicator,
  openApp,
  startTurn,
  test,
} from "./harness.mjs";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.stack ?? error.message));
  page.on("console", (message) => { if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR", message.text()); });
});

test("a reloaded PTC turn shows the child call and hides the run_code container", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "ptc-history-assistant",
      role: "assistant",
      msgContent: "Found the things.",
      // The `SessionToolCallView` shape `getMessages` returns for a PTC turn:
      // the program and its child are two normalised tool calls, and the only
      // thing tying them together is the call id.
      toolCalls: [
        {
          toolName: "run_code",
          toolCallId: "outer-1",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ description: "find things" }),
          toolCallResultData: "done",
        },
        {
          toolName: "web_search",
          toolCallId: "child-1",
          parentToolCallId: "outer-1",
          toolCallStatus: 2,
          toolCallArgs: "{}",
          toolCallResultData: "ok",
        },
      ],
      timestamp: 1_700_000_000_010,
    }],
    hasMore: false,
  }));
  await openApp(page, "#session=A");

  // The program's children take its place. The row is inside a collapsed
  // activity disclosure, so it is asserted as present and carrying the child
  // label, not as visible without opening the disclosure first.
  const childRow = page.locator('[data-webui-tool-call="web_search"]');
  await expect(childRow).toHaveCount(1);
  await expect(childRow).toContainText("网页搜索");
  await expect(childRow).toHaveAttribute("data-webui-tool-status", "completed");

  // The outer container must not survive as a second row. Both the DOM hook
  // and the label are checked: a row that renders without the attribute would
  // still be wrong for the reader, and the label is what the hiding is for.
  await expect(page.locator('[data-webui-tool-call="run_code"]')).toHaveCount(0);
  await expect(page.getByText("运行代码")).toHaveCount(0);
});

test("a live PTC program still running shows the running program row", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "Run the synthetic PTC program");
  await expect(liveIndicator(page)).toBeVisible();

  // A streaming turn: the text part keeps the assistant group on screen (a
  // message made only of the hidden outer part projects to no items at all),
  // and the outer `run_code` part carries the live snake_case spelling.
  await emitAgentMessage(page, "A", {
    msg_id: "ptc-live-program",
    parts: [
      { id: "ptc-live-program-text", type: "text", content: "Assembling the program's result." },
      {
        id: "ptc-live-program-outer",
        type: "tool_call",
        tool_call: {
          tool_call_name: "run_code",
          tool_call_id: "outer-live-1",
          tool_call_status: 1,
          tool_call_args: JSON.stringify({ description: "running" }),
        },
      },
    ],
  });

  // The hidden outer row leaves the live activity indicator as the only thing
  // that says the turn is working; this row is the PTC-specific statement of
  // that state.
  const runningRow = page.locator('[data-webui-ptc-program-running="true"]');
  await expect(runningRow).toBeVisible();
  await expect(runningRow).toContainText("运行代码");

  // The container's own row is still hidden while it runs — the running row
  // replaces it rather than sitting beside it.
  await expect(page.locator('[data-webui-tool-call="run_code"]')).toHaveCount(0);
});

test("a PTC media note renders one attachment and adds no second row", async ({ page }) => {
  // §4.3 item 4: the note is text the model reads, not another attachment. The
  // projection test pins the parts; this pins what the reader actually sees.
  await configureFixture(page, () =>
    window.__fixture.setPage("A", {
      messages: [
        {
          msgId: "ptc-media-note",
          role: "assistant",
          msgContent:
            '看这张图\n<media src="https://example.invalid/a.png" name="a.png" />\n[Image: original 100x100, displayed at 50x50. Context.]',
          timestamp: 1_700_000_000_010,
        },
      ],
      hasMore: false,
    }),
  );
  await openApp(page, "#session=A");
  await expect(page.getByTestId("delivered-assets-list")).toHaveCount(1);
  await expect(page.locator(".webui-delivered-asset")).toHaveCount(1);
  // The dimension note stays text: it neither becomes a second asset nor a
  // second delivered-assets list.
  await expect(page.getByText("original 100x100", { exact: false })).toHaveCount(1);
  await expect(page.getByTestId("delivered-assets-list")).toHaveCount(1);
});
