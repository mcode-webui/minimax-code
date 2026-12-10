import { describe, expect, it } from "vitest";

import { toWebuiSessionPage } from "../../src/runtime/harness/result-conversion.js";

/**
 * The rail's list DTO has to carry the Session's mode. `toSessionListItem`
 * spreads the runtime's own view, so this pins the one field the review asked
 * about: a runtime answer with `toolCallMode` must survive the conversion
 * instead of being dropped by an explicit field-by-field mapper.
 */
describe("session list PTC mode", () => {
  it("carries toolCallMode from the runtime session view", () => {
    const page = toWebuiSessionPage({
      sessions: [
        {
          sessionId: "s1",
          agentName: "mavis",
          createdAt: 1,
          updatedAt: 2,
          toolCallMode: "ptc",
        },
        {
          sessionId: "s2",
          agentName: "mavis",
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      hasMore: false,
    } as never);
    expect(page.sessions[0]?.toolCallMode).toBe("ptc");
    expect(page.sessions[1]?.toolCallMode).toBeUndefined();
  });
});
