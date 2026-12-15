import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ComposerPromptSuggestion } from "../../src/client/features/composer/ui/ComposerPromptSuggestion.js";
import { WebuiComposer } from "../../src/client/features/composer/ui/WebuiComposer.js";
import { createWebuiApplication } from "../../src/client/application/create-application.js";
import { createWebuiSessionStore } from "../../src/client/application/session-store.js";
import { WebuiApplicationProvider } from "../../src/client/bindings/application-context.js";
import {
  isWebuiPromptSuggestionVisible,
  resolveWebuiPromptSuggestionKeyAction,
  type WebuiPromptSuggestionVisibilityInput,
} from "../../src/client/features/composer/projection/prompt-suggestion-visibility.js";

const baseVisibility: WebuiPromptSuggestionVisibilityInput = {
  enabled: true,
  suggestionText: "继续完善测试",
  draft: "",
  attachmentCount: 0,
  urlReferenceCount: 0,
  sending: false,
  goalMode: false,
  planMode: false,
  hasInteraction: false,
  disabled: false,
  overlayOpen: false,
};

describe("prompt suggestion visibility", () => {
  it("shows only in an empty, idle composer", () => {
    expect(isWebuiPromptSuggestionVisible(baseVisibility)).toBe(true);
    const hidden: ReadonlyArray<[string, Partial<WebuiPromptSuggestionVisibilityInput>]> = [
      ["disabled", { enabled: false }],
      ["empty text", { suggestionText: "   " }],
      ["draft", { draft: "typed" }],
      ["attachment", { attachmentCount: 1 }],
      ["url reference", { urlReferenceCount: 1 }],
      ["sending", { sending: true }],
      ["goal mode", { goalMode: true }],
      ["plan mode", { planMode: true }],
      ["interaction", { hasInteraction: true }],
      ["composer disabled", { disabled: true }],
      ["overlay open", { overlayOpen: true }],
    ];
    for (const [reason, override] of hidden) {
      expect(
        isWebuiPromptSuggestionVisible({ ...baseVisibility, ...override }),
        reason,
      ).toBe(false);
    }
  });
});

describe("prompt suggestion key semantics", () => {
  const key = (overrides: Partial<Parameters<typeof resolveWebuiPromptSuggestionKeyAction>[0]> = {}) => ({
    key: "Tab",
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    ...overrides,
  });

  it("accepts with Tab, ArrowRight and Enter, and dismisses with Escape", () => {
    for (const value of ["Tab", "ArrowRight", "Enter"]) {
      expect(
        resolveWebuiPromptSuggestionKeyAction(key({ key: value }), true),
      ).toBe("accept");
    }
    expect(
      resolveWebuiPromptSuggestionKeyAction(key({ key: "Escape" }), true),
    ).toBe("dismiss");
  });

  it("leaves modified, composed and hidden keys alone", () => {
    for (const override of [
      { shiftKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { isComposing: true },
    ]) {
      expect(
        resolveWebuiPromptSuggestionKeyAction(key(override), true),
      ).toBe("none");
    }
    expect(
      resolveWebuiPromptSuggestionKeyAction(key(), false),
    ).toBe("none");
    expect(
      resolveWebuiPromptSuggestionKeyAction(key({ key: "a" }), true),
    ).toBe("none");
  });
});

describe("ComposerPromptSuggestion markup", () => {
  it("renders the suggestion text and the clickable Tab hint", () => {
    const markup = renderToStaticMarkup(
      <ComposerPromptSuggestion
        id="suggestion"
        text="继续完善测试"
        onAccept={() => undefined}
      />,
    );
    expect(markup).toContain('data-testid="composer-prompt-suggestion"');
    expect(markup).toContain('id="suggestion"');
    expect(markup).toContain("继续完善测试");
    expect(markup).toContain('data-testid="composer-prompt-suggestion-accept"');
    expect(markup).toContain("Tab 填入");
    expect(markup).toContain('type="button"');
  });
});

describe("WebuiComposer prompt suggestion wiring", () => {
  function renderComposer(draft: string) {
    const store = createWebuiSessionStore();
    store.updateSession("session-suggestion", (current) => ({
      ...current,
      sending: false,
    }));
    const application = createWebuiApplication({
      openEventChannel: () => ({ subscribe: () => () => undefined }),
      store,
      turns: { resumeSession: async () => undefined },
      turnCapabilities: {
        sendMessage: async () => undefined,
      },
    });
    application.start({ initialSessionId: "session-suggestion" });
    application.events.handleEvent({
      type: "session.start",
      payload: { sessionId: "session-suggestion", turnId: "turn-suggestion" },
      timestamp: 1,
      source: "test",
    });
    application.events.handleEvent({
      type: "session.finish",
      payload: {
        sessionId: "session-suggestion",
        turnId: "turn-suggestion",
        status: "finished",
      },
      timestamp: 2,
      source: "test",
    });
    application.events.handleEvent({
      type: "turn.prompt_suggestion.generated",
      payload: {
        sessionId: "session-suggestion",
        turnId: "turn-suggestion",
        suggestion: "继续完善测试",
      },
      timestamp: 3,
      source: "test",
    });
    const markup = renderToStaticMarkup(
      <WebuiApplicationProvider application={application}>
        {createElement(WebuiComposer, {
          sessionId: "session-suggestion",
          agentName: "main",
          onWorkspaceChange: () => undefined,
          workspaceMenuOpen: false,
          setWorkspaceMenuOpen: () => undefined,
          draft,
          onDraftChange: () => undefined,
          teamModeOff: false,
        } as never)}
      </WebuiApplicationProvider>,
    );
    return { markup, application };
  }

  it("renders the generated suggestion inside the empty composer and hides it when typing", () => {
    const empty = renderComposer("");
    expect(empty.markup).toContain('data-testid="composer-prompt-suggestion"');
    expect(empty.markup).toContain("继续完善测试");
    expect(empty.markup).toContain("Tab 填入");
    empty.application.dispose();

    const typed = renderComposer("我在输入");
    expect(typed.markup).not.toContain('data-testid="composer-prompt-suggestion"');
    typed.application.dispose();
  });
});
