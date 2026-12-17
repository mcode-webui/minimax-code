import type {
  ExtensionDiagnostic,
  ExtensionTree,
} from "@mavis/shared/plugin-extension";

export interface WebuiExtensionBandRowView {
  readonly pluginId: string;
  readonly title: string;
  readonly tree: ExtensionTree;
  readonly renderSeq: number;
}

export interface WebuiExtensionPaneView {
  readonly pluginId: string;
  readonly paneId: string;
  readonly title: string;
  readonly tree: ExtensionTree;
  readonly renderSeq: number;
}

export interface WebuiExtensionCommandView {
  readonly pluginId: string;
  readonly name: string;
  readonly description: string;
  readonly argumentHint?: string;
}

export interface WebuiExtensionView {
  readonly band: { readonly rows: readonly WebuiExtensionBandRowView[] } | null;
  readonly panes: readonly WebuiExtensionPaneView[];
  readonly commands: readonly WebuiExtensionCommandView[];
  readonly commandText?: string;
  readonly diagnostics: readonly ExtensionDiagnostic[];
}

export type WebuiExtensionRequest =
  | { readonly action: "read"; readonly sessionId: string }
  | {
      readonly action: "press";
      readonly sessionId: string;
      readonly pluginId: string;
      readonly handle: number;
      readonly renderSeq?: number;
      readonly value?: string | boolean;
      readonly gesture?: "press" | "input" | "select" | "change";
    }
  | {
      readonly action: "command";
      readonly sessionId: string;
      readonly name: string;
      readonly args?: string;
    }
  | {
      readonly action: "closePane";
      readonly sessionId: string;
      readonly pluginId: string;
      readonly paneId: string;
    };

export type WebuiExtensionResponse = WebuiExtensionView;
