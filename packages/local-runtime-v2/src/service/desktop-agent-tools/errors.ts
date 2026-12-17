import type { DesktopToolErrorCode } from '@mavis/agent-tools/desktop';

/**
 * The one failure type the desktop Agent tool adapters throw. `code` is a
 * stable value from `DESKTOP_TOOL_ERROR_CODES`, which is what the tool reports
 * and what the metric label counts.
 */
export class DesktopAgentToolError extends Error {
  constructor(
    readonly code: DesktopToolErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DesktopAgentToolError';
  }
}

/** Keeps a thrown Application/Service error's own status or reason. */
export function mapToolError(error: unknown, fallback: string): DesktopAgentToolError {
  if (error instanceof DesktopAgentToolError) return error;
  return new DesktopAgentToolError(
    toolErrorCode(error),
    error instanceof Error ? error.message : fallback,
  );
}

/**
 * A project id the model gave, as the number the Project service takes. The
 * tools take the id as a string on the wire.
 */
export function toProjectId(value: string): number {
  const projectId = Number(value);
  if (!Number.isInteger(projectId) || projectId <= 0) {
    throw new DesktopAgentToolError(
      'INVALID_ARGUMENT',
      `Not a project id: ${value}`,
    );
  }
  return projectId;
}

const STATUS_ERROR_CODES = new Map<number, DesktopToolErrorCode>([
  [400, 'INVALID_ARGUMENT'],
  [404, 'NOT_FOUND'],
  [409, 'CONFLICT'],
]);

function toolErrorCode(error: unknown): DesktopToolErrorCode {
  const candidate = error as
    | { readonly reason?: unknown; readonly status?: unknown; readonly code?: unknown }
    | undefined;
  const reason = candidate?.reason;
  if (typeof reason === 'string' && reason.includes('not-found')) return 'NOT_FOUND';
  if (typeof reason === 'string' && reason.includes('conflict')) return 'CONFLICT';
  if (typeof reason === 'string' && reason.includes('invalid')) return 'INVALID_ARGUMENT';
  const status = candidate?.status;
  if (typeof status === 'number') return STATUS_ERROR_CODES.get(status) ?? 'INTERNAL';
  const code = candidate?.code;
  if (typeof code === 'string') {
    if (code === 'AGENT_NOT_FOUND' || code === 'PROJECT_NOT_FOUND' || code === 'SESSION_NOT_FOUND') {
      return 'NOT_FOUND';
    }
    if (code === 'INVALID_ARGUMENT' || code === 'PROJECT_CONFLICT') return 'INVALID_ARGUMENT';
  }
  return 'INTERNAL';
}
