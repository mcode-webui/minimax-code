import type { ExtensionDiagnostic } from "@mavis/shared/plugin-extension";

export class ExtensionHostError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ExtensionHostError";
    this.code = code;
  }
}

export function diagnostic(
  code: string,
  message: string,
  extra: Partial<ExtensionDiagnostic> = {},
): ExtensionDiagnostic {
  return {
    level: "error",
    code,
    message,
    fix: "Read the extension-creator skill and update the package.",
    ...extra,
  };
}

export function warning(
  code: string,
  message: string,
  extra: Partial<ExtensionDiagnostic> = {},
): ExtensionDiagnostic {
  return {
    level: "warning",
    code,
    message,
    fix: "Review the extension package.",
    ...extra,
  };
}

export function errorDiagnostics(error: unknown): ExtensionDiagnostic[] {
  if (error instanceof ExtensionHostError) {
    return [diagnostic(error.code, error.message)];
  }
  return [
    diagnostic(
      "EXTENSION_REGISTER_FAILED",
      error instanceof Error ? error.message : String(error),
    ),
  ];
}
