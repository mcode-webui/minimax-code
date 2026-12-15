import { describe, expect, it } from "vitest";
import { WebuiErrorCode } from "../../src/shared/envelope.js";
import {
  cancelPromptSuggestionOperation,
  getMiniAppSuggestionEnabledOperation,
  getPromptSuggestionEnabledOperation,
  getPromptSuggestionOperation,
  setMiniAppSuggestionEnabledOperation,
  setPromptSuggestionEnabledOperation,
} from "../../src/server/operation/prompt-suggestion.js";

describe("prompt suggestion lookup operations", () => {
  for (const operation of [
    getPromptSuggestionOperation,
    cancelPromptSuggestionOperation,
  ] as const) {
    it(`${operation.name} trims and passes only the session id and turnId`, () => {
      expect(
        operation.validate({ id: " session-1 ", turnId: " turn-1 ", extra: 1 }),
      ).toEqual({
        ok: true,
        body: { id: "session-1", turnId: "turn-1" },
      });
    });

    it(`${operation.name} rejects missing ids and non-object bodies`, () => {
      for (const body of [null, [], "nope", 1]) {
        expect(operation.validate(body)).toMatchObject({
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: `${operation.name} body must be an object`,
        });
      }
      expect(operation.validate({ turnId: "turn-1" })).toMatchObject({
        ok: false,
        message: `${operation.name} requires a non-empty session id`,
      });
      expect(operation.validate({ id: "  ", turnId: "turn-1" })).toMatchObject({
        ok: false,
        message: `${operation.name} requires a non-empty session id`,
      });
      expect(operation.validate({ id: "session-1", turnId: " " })).toMatchObject({
        ok: false,
        message: `${operation.name} requires a non-empty turnId`,
      });
    });
  }
});

describe("suggestion switch operations", () => {
  for (const operation of [
    getPromptSuggestionEnabledOperation,
    getMiniAppSuggestionEnabledOperation,
  ] as const) {
    it(`${operation.name} takes no body`, () => {
      expect(operation.validate(undefined)).toEqual({
        ok: true,
        body: undefined,
      });
      expect(operation.validate({})).toEqual({ ok: true, body: undefined });
      expect(operation.validate(null)).toMatchObject({
        ok: false,
        message: `${operation.name} does not take a body`,
      });
    });
  }

  for (const operation of [
    setPromptSuggestionEnabledOperation,
    setMiniAppSuggestionEnabledOperation,
  ] as const) {
    it(`${operation.name} validates and strips to the enabled boolean`, () => {
      expect(operation.validate({ enabled: true, other: "x" })).toEqual({
        ok: true,
        body: { enabled: true },
      });
      expect(operation.validate({ enabled: false })).toEqual({
        ok: true,
        body: { enabled: false },
      });
      expect(operation.validate(null)).toMatchObject({
        ok: false,
        message: `${operation.name} body must be an object`,
      });
      expect(operation.validate({})).toMatchObject({
        ok: false,
        message: "enabled must be a boolean",
      });
      expect(operation.validate({ enabled: "true" })).toMatchObject({
        ok: false,
        message: "enabled must be a boolean",
      });
    });
  }
});
