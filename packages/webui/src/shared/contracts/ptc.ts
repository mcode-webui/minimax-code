/**
 * The PTC (Programmatic Tool Calling) switch, as the Settings surface sees it.
 *
 * Two facts, not one: `beta.ptc` is the user's explicit choice (absent when the
 * user never chose), and `mode` is what a *new* Session would take right now
 * (the explicit choice, or the build/remote default). The panel shows both so a
 * value that follows the default cannot read as a choice the person made.
 *
 * `source` and `remote` are diagnostics with no identity in them; the remote
 * reason is only present once the isolated WebUI default decided this subject.
 */

export type WebuiPtcSwitchMode = "ptc" | "native";
export type WebuiPtcSwitchSource = "user" | "build" | "remote-webui";

export interface WebuiPtcSwitchView {
  /** What a Session created now would use. */
  readonly mode: WebuiPtcSwitchMode;
  /** What decided `mode`. */
  readonly source: WebuiPtcSwitchSource;
  /** `beta.ptc` as written by the user, absent when following the default. */
  readonly explicit?: boolean;
  /** Why the remote default did or did not decide, when it was consulted. */
  readonly remote?: string;
}

export interface WebuiSetPtcSwitchRequest {
  /** The explicit value to write to `beta.ptc`. */
  readonly enabled: boolean;
}
