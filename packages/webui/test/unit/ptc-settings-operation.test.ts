// Body validation for the two PTC-switch operations.
//
// Only the wire contract lives here. The narrow surface is the point: the shared
// config file holds masked plaintext keys, so `setPtcSwitch` accepts exactly one
// boolean and nothing else — a body that carried a second key would be a write
// this operation does not own. The messages are pinned word for word because a
// caller renders them, so a paraphrase is a UI change.

import { describe, expect, it } from "vitest";

import { WebuiErrorCode } from "../../src/shared/envelope.js";
import {
  getPtcSwitchOperation,
  setPtcSwitchOperation,
} from "../../src/server/operation/ptc-settings.js";

describe("getPtcSwitchOperation validation", () => {
  it("accepts an absent body and a present object body", () => {
    expect(getPtcSwitchOperation.validate(undefined)).toEqual({
      ok: true,
      body: undefined,
    });
    expect(getPtcSwitchOperation.validate({})).toEqual({ ok: true, body: undefined });
  });

  it("rejects a non-object body", () => {
    const rejection = {
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: "getPtcSwitch does not take a body",
    };
    expect(getPtcSwitchOperation.validate(null)).toEqual(rejection);
    expect(getPtcSwitchOperation.validate([])).toEqual(rejection);
    expect(getPtcSwitchOperation.validate("nope")).toEqual(rejection);
    expect(getPtcSwitchOperation.validate(42)).toEqual(rejection);
  });
});

describe("setPtcSwitchOperation validation", () => {
  it("passes the enabled boolean through", () => {
    expect(setPtcSwitchOperation.validate({ enabled: true })).toEqual({
      ok: true,
      body: { enabled: true },
    });
    expect(setPtcSwitchOperation.validate({ enabled: false })).toEqual({
      ok: true,
      body: { enabled: false },
    });
  });

  // The operation owns one boolean. `beta.ptc` is deep-merged by the writer, so
  // an accepted sibling key would be a second write this surface never declared.
  it("strips extra keys instead of accepting them", () => {
    expect(
      setPtcSwitchOperation.validate({ enabled: true, mode: "ptc", nested: { x: 1 } }),
    ).toEqual({ ok: true, body: { enabled: true } });
  });

  it("rejects an array, null, a missing enabled, and a non-boolean enabled", () => {
    const notAnObject = {
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: "setPtcSwitch body must be an object",
    };
    expect(setPtcSwitchOperation.validate([])).toEqual(notAnObject);
    expect(setPtcSwitchOperation.validate(null)).toEqual(notAnObject);
    expect(setPtcSwitchOperation.validate("enabled")).toEqual(notAnObject);

    const notABoolean = {
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: "enabled must be a boolean",
    };
    expect(setPtcSwitchOperation.validate({})).toEqual(notABoolean);
    expect(setPtcSwitchOperation.validate({ enabled: "true" })).toEqual(notABoolean);
    expect(setPtcSwitchOperation.validate({ enabled: 1 })).toEqual(notABoolean);
  });
});
