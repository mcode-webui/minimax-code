// The Launchpad binding: one hook over the Mini App port slice.
//
// Components receive plain commands, not the capability port: the port is the
// binding layer's to call, and a component that held it could call any member of
// the slice. A host without the Launchpad answers `undefined`, which the
// section renders as nothing.
import { useEffect, useMemo, useState } from "react";

import { useWebuiPortSlice } from "../../../bindings/port-slices-context.js";
import { webuiMiniAppPublishUrl } from "../../../../shared/miniapp-links.js";
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationMaintenanceInput,
  WebuiMiniAppCreationMutation,
  WebuiMiniAppIdeasResult,
  WebuiMiniAppLaunchpadState,
  WebuiMiniAppSuggestionMutation,
  WebuiMiniAppSuggestionReviewRequest,
  WebuiMiniAppSuggestionReviewResult,
} from "../../../../shared/contracts/miniapp-launchpad.js";

export interface WebuiMiniAppLaunchpadCommands {
  readonly list: () => Promise<WebuiMiniAppLaunchpadState>;
  readonly create: (input: {
    readonly requestId: string;
    readonly requirements: string;
    readonly workspaceDir?: string;
    readonly sourceSessionId?: string;
    readonly sourceSummary?: string;
    readonly recommendationId?: string;
  }) => Promise<WebuiMiniAppCreation>;
  readonly stop: (creationId: string) => Promise<WebuiMiniAppCreationMutation>;
  readonly remove: (creationId: string) => Promise<WebuiMiniAppCreationMutation>;
  readonly suggestIdeas?: (input: {
    readonly language: "zh" | "en";
  }) => Promise<WebuiMiniAppIdeasResult>;
  readonly maintain?: (
    input: WebuiMiniAppCreationMaintenanceInput,
  ) => Promise<WebuiMiniAppCreation>;
  readonly reviewSuggestion?: (
    input: WebuiMiniAppSuggestionReviewRequest,
  ) => Promise<WebuiMiniAppSuggestionReviewResult>;
  readonly dismissSuggestion?: (
    requestId: string,
  ) => Promise<WebuiMiniAppSuggestionMutation>;
  readonly cancelSuggestion?: (
    requestId: string,
  ) => Promise<WebuiMiniAppSuggestionMutation>;
}

export function useWebuiMiniAppLaunchpad(): WebuiMiniAppLaunchpadCommands | undefined {
  const port = useWebuiPortSlice("miniapp");
  return useMemo(() => {
    if (!port) return undefined;
    const {
      listMiniAppLaunchpad,
      startMiniAppCreation,
      stopMiniAppCreation,
      removeMiniAppCreation,
      suggestMiniAppCreationIdeas,
      maintainMiniAppCreation,
      reviewMiniAppSuggestion,
      dismissMiniAppSuggestion,
      cancelMiniAppSuggestion,
    } = port;
    if (
      typeof listMiniAppLaunchpad !== "function" ||
      typeof startMiniAppCreation !== "function" ||
      typeof stopMiniAppCreation !== "function" ||
      typeof removeMiniAppCreation !== "function"
    )
      return undefined;
    return {
      list: () => listMiniAppLaunchpad.call(port),
      create: (input) => startMiniAppCreation.call(port, input),
      stop: (creationId) => stopMiniAppCreation.call(port, { creationId }),
      remove: (creationId) => removeMiniAppCreation.call(port, { creationId }),
      ...(typeof suggestMiniAppCreationIdeas === "function"
        ? {
            suggestIdeas: (input: { readonly language: "zh" | "en" }) =>
              suggestMiniAppCreationIdeas.call(port, input),
          }
        : {}),
      ...(typeof maintainMiniAppCreation === "function"
        ? {
            maintain: (input: WebuiMiniAppCreationMaintenanceInput) =>
              maintainMiniAppCreation.call(port, input),
          }
        : {}),
      ...(typeof reviewMiniAppSuggestion === "function"
        ? {
            reviewSuggestion: (input: WebuiMiniAppSuggestionReviewRequest) =>
              reviewMiniAppSuggestion.call(port, input),
          }
        : {}),
      ...(typeof dismissMiniAppSuggestion === "function"
        ? {
            dismissSuggestion: (requestId: string) =>
              dismissMiniAppSuggestion.call(port, { requestId }),
          }
        : {}),
      ...(typeof cancelMiniAppSuggestion === "function"
        ? {
            cancelSuggestion: (requestId: string) =>
              cancelMiniAppSuggestion.call(port, { requestId }),
          }
        : {}),
    };
  }, [port]);
}

/**
 * The publish page Desktop's create menu opens, for this account's region.
 *
 * The region arrives with the runtime handshake; until it does, the cn site is
 * shown, which is the product's default region and the same default the docs
 * links use when no scope is known.
 */
export function useWebuiMiniAppPublishUrl(): string {
  const settings = useWebuiPortSlice("settings");
  const [url, setUrl] = useState(() => webuiMiniAppPublishUrl(undefined));
  useEffect(() => {
    let active = true;
    const read = settings?.version;
    if (typeof read !== "function") return undefined;
    void read
      .call(settings)
      .then((version) => {
        if (active) setUrl(webuiMiniAppPublishUrl(version.region));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [settings]);
  return url;
}
