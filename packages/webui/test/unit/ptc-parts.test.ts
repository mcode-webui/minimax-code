import { describe, expect, it } from "vitest";
import {
  flattenPtcParts,
  isPtcOuterCall,
  ptcErrorText,
  ptcParentToolCallId,
  ptcRunCodeTitle,
  type WebuiPtcToolPart,
} from "../../src/client/features/transcript/projection/ptc-parts.js";
import { projectMessageParts } from "../../src/client/features/transcript/projection/message-parts.js";
import {
  toolCallLabel,
  toolCallName,
} from "../../src/client/features/transcript/projection/tool-projection.js";

function toolPart(id: string, tool: Record<string, unknown>): WebuiPtcToolPart {
  return { id, type: "tool_call", toolCall: { id, ...tool } };
}

const outerDone = {
  tool_call_name: "run_code",
  tool_call_status: 2,
  tool_call_args: JSON.stringify({ description: "抓取三条新闻并汇总" }),
  tool_call_result_data: "程序执行完成",
};

function child(id: string, parent: string, name: string): Record<string, unknown> {
  return {
    tool_call_name: name,
    tool_call_status: 2,
    tool_call_args: "{}",
    tool_call_result_data: `${name} ok`,
    parent_tool_call_id: parent,
  };
}

describe("PTC parts projection", () => {
  it("recognises the outer run_code call and reads both parent spellings", () => {
    expect(isPtcOuterCall(outerDone)).toBe(true);
    expect(isPtcOuterCall({ ...outerDone, parent_tool_call_id: "outer-0" })).toBe(false);
    expect(isPtcOuterCall({ ...outerDone, tool_call_name: "bash" })).toBe(false);
    expect(
      isPtcOuterCall({
        ...outerDone,
        plugin_provenances: [{ pluginName: "demo" }],
      }),
    ).toBe(false);
    expect(ptcParentToolCallId({ parent_tool_call_id: "outer-1" })).toBe("outer-1");
    expect(ptcParentToolCallId({ parentToolCallId: "outer-2" })).toBe("outer-2");
    expect(ptcParentToolCallId({})).toBeUndefined();
  });

  it("leaves a native transcript unchanged, without cost", () => {
    const parts: WebuiPtcToolPart[] = [
      { id: "t1", type: "text", content: "hello" },
      toolPart("a", { tool_call_name: "bash", tool_call_status: 2 }),
    ];
    const result = flattenPtcParts(parts);
    expect(result.parts).toBe(parts);
    expect(result.hasHiddenRunningProgram).toBe(false);
  });

  it("replaces the outer row with its child calls in place", () => {
    const parts: WebuiPtcToolPart[] = [
      { id: "t1", type: "text", content: "开始" },
      toolPart("outer-1", outerDone),
      toolPart("c1", child("c1", "outer-1", "web_search")),
      toolPart("c2", child("c2", "outer-1", "web_fetch")),
      { id: "t2", type: "text", content: "结束" },
    ];
    const result = flattenPtcParts(parts);
    expect(result.parts.map((part) => part.id)).toEqual(["t1", "c1", "c2", "t2"]);
    expect(result.hasHiddenRunningProgram).toBe(false);
  });

  it("hides a running program with no child yet and reports it", () => {
    const parts: WebuiPtcToolPart[] = [
      toolPart("outer-1", { ...outerDone, tool_call_status: 1 }),
    ];
    const result = flattenPtcParts(parts);
    expect(result.parts).toEqual([]);
    expect(result.hasHiddenRunningProgram).toBe(true);
  });

  it("keeps the outer row only when the program itself failed and showed no child", () => {
    const failed: WebuiPtcToolPart[] = [
      toolPart("outer-1", {
        ...outerDone,
        tool_call_status: 3,
        tool_call_result_data: "",
        error: "程序超时",
      }),
    ];
    const failedResult = flattenPtcParts(failed);
    expect(failedResult.parts.map((part) => part.id)).toEqual(["outer-1"]);

    const failedWithChild: WebuiPtcToolPart[] = [
      toolPart("outer-1", { ...outerDone, tool_call_status: 3, error: "程序超时" }),
      toolPart("c1", child("c1", "outer-1", "bash")),
    ];
    expect(flattenPtcParts(failedWithChild).parts.map((part) => part.id)).toEqual(["c1"]);
  });

  it("keeps a child whose parent is not a PTC outer call", () => {
    const parts: WebuiPtcToolPart[] = [
      toolPart("c1", child("c1", "some-other-call", "bash")),
    ];
    expect(flattenPtcParts(parts).parts.map((part) => part.id)).toEqual(["c1"]);
  });

  it("extracts the program error the way the desktop client does", () => {
    expect(ptcErrorText({ error: "直接错误" })).toBe("直接错误");
    expect(
      ptcErrorText({
        tool_call_result_data:
          '执行片段\n<ptc_error type="tool">工具参数不合法</ptc_error>\n之后',
      }),
    ).toBe("工具参数不合法");
    expect(
      ptcErrorText({
        tool_call_result_data:
          'Unknown tool "nope".\n\nReceived arguments:\n{"a":1}',
      }),
    ).toBe('Unknown tool "nope".');
    expect(ptcErrorText({ tool_call_result_data: "一切正常" })).toBeUndefined();
    expect(ptcErrorText({})).toBeUndefined();
  });

  it("titles the outer row with the program description", () => {
    expect(ptcRunCodeTitle(outerDone)).toBe("抓取三条新闻并汇总");
    expect(ptcRunCodeTitle({ tool_call_name: "run_code" })).toBeUndefined();
    expect(toolCallLabel({ tool_call_name: "run_code" })).toBe("运行代码");
  });

  it("flattens PTC calls through the real message projection", () => {
    const parts = projectMessageParts({
      msgId: "m1",
      role: "assistant",
      toolCalls: [
        { id: "outer-1", ...outerDone },
        { id: "c1", ...child("c1", "outer-1", "web_search") },
        { id: "c2", ...child("c2", "outer-1", "web_fetch") },
      ],
    });
    expect(
      parts.flatMap((part) =>
        part.type === "tool_call" ? [toolCallName(part.toolCall)] : [],
      ),
    ).toEqual(["web_search", "web_fetch"]);
  });

  it("groups the real history wire shape, which names calls by toolCallId", () => {
    // `SessionToolCallView` (what getMessages returns after a reload) has no
    // `id` field: the call is `toolCallId` and a child points at its program
    // with `parentToolCallId`. The earlier projection only read `id`, so every
    // reloaded call got a positional part id and grouping silently degraded to
    // a live-only feature.
    const parts = projectMessageParts({
      msgId: "history-1",
      role: "assistant",
      toolCalls: [
        {
          toolName: "run_code",
          toolCallId: "call-outer",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ description: "抓取三条新闻" }),
          toolCallResultData: "done",
        },
        {
          toolName: "web_search",
          toolCallId: "call-child-1",
          parentToolCallId: "call-outer",
          toolCallStatus: 2,
          toolCallArgs: "{}",
          toolCallResultData: "ok",
        },
        {
          toolName: "web_fetch",
          toolCallId: "call-child-2",
          parentToolCallId: "call-outer",
          toolCallStatus: 2,
          toolCallArgs: "{}",
          toolCallResultData: "ok",
        },
      ],
    });
    expect(
      parts.flatMap((part) =>
        part.type === "tool_call" ? [toolCallName(part.toolCall)] : [],
      ),
    ).toEqual(["web_search", "web_fetch"]);
  });

  it("groups ordered runtime parts whose tool_call also uses the call-id spelling", () => {
    const parts = projectMessageParts({
      msgId: "history-2",
      role: "assistant",
      parts: [
        { id: "part-text-1", type: "text", content: "开始" },
        {
          id: "part-outer",
          type: "tool_call",
          tool_call: {
            toolName: "run_code",
            toolCallId: "call-outer",
            toolCallStatus: 2,
            toolCallArgs: JSON.stringify({ description: "重排" }),
            toolCallResultData: "done",
          },
        },
        {
          id: "part-child",
          type: "tool_call",
          tool_call: {
            toolName: "bash",
            toolCallId: "call-child",
            parentToolCallId: "call-outer",
            toolCallStatus: 2,
            toolCallArgs: "{}",
            toolCallResultData: "ok",
          },
        },
        { id: "part-text-2", type: "text", content: "结束" },
      ],
    });
    expect(parts.map((part) => part.id)).toEqual(["part-text-1", "part-child", "part-text-2"]);
  });

  it("flattens ordered persisted parts without reordering the text", () => {
    const parts = projectMessageParts({
      msgId: "m2",
      role: "assistant",
      parts: [
        { id: "t1", type: "text", content: "开始" },
        { id: "outer-1", type: "tool_call", tool_call: { id: "outer-1", ...outerDone } },
        { id: "c1", type: "tool_call", tool_call: { id: "c1", ...child("c1", "outer-1", "bash") } },
        { id: "t2", type: "text", content: "结束" },
      ],
    });
    expect(parts.map((part) => part.id)).toEqual(["t1", "c1", "t2"]);
  });
});
