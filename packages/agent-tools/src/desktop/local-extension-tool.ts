import { defineRuntimeTool, type ToolResult } from '@mavis/agent-core/tools';
import { Type } from '@sinclair/typebox';

import type {
  LocalExtensionToolAdapter,
  LocalExtensionToolInput,
  LocalRuntimeTool,
  LocalRuntimeToolContext,
} from './types.js';

const EXTENSION_ACTIONS = ['init', 'preview', 'inspect', 'test', 'withdraw'] as const;
const PLUGIN_ID = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u;

export const ExtensionToolDef = {
  name: 'extension',
  description:
    'Author a plugin extension (a status band above the composer and workspace pane tabs) with ' +
    'TSX/JSX or h(), package-relative modules and the extension SDK. ' +
    'init scaffolds the package and returns packagePath, the only place to write; ' +
    'preview validates and activates it for this conversation; inspect returns source/runtime ' +
    'diagnostics; withdraw removes the preview; test runs hooks/*.test.tsx in an isolated worker. ' +
    'Every diagnostic carries fix, an edit to apply.',
  schema: Type.Object({
    action: Type.Union(EXTENSION_ACTIONS.map((action) => Type.Literal(action))),
    pluginId: Type.String({
      minLength: 1,
      maxLength: 80,
      pattern: '^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$',
      description: 'Plugin name of the extension package, e.g. sprint-board.',
    }),
    title: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 80,
        description: 'Init only: the extension display name.',
      }),
    ),
    sourcePath: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 4096,
        description: 'Preview or test only: an absolute package directory.',
      }),
    ),
  }),
} as const;

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readAction(value: unknown): string {
  const action = record(value).action;
  return typeof action === 'string' && (EXTENSION_ACTIONS as readonly string[]).includes(action)
    ? action
    : 'unknown';
}

function resultText(response: Record<string, unknown>, isError: boolean): ToolResult {
  const text = JSON.stringify(response);
  return {
    tool_name: 'extension',
    text,
    content: [{ type: 'text', text }],
    details: response,
    ...(isError ? { isError: true } : {}),
  } as ToolResult;
}

function invalidArguments(action: string, message: string): ToolResult {
  return resultText(
    { ok: false, action, error: { code: 'INVALID_ARGUMENTS', message } },
    true,
  );
}

function validateInput(raw: unknown): { ok: true; input: LocalExtensionToolInput } | { ok: false; message: string; action: string } {
  const action = readAction(raw);
  const input = record(raw);
  if (!Object.hasOwn(input, 'pluginId') || typeof input.pluginId !== 'string' || !PLUGIN_ID.test(input.pluginId)) {
    return { ok: false, action, message: 'pluginId is required and must be a plugin name like sprint-board.' };
  }
  if (action === 'unknown') {
    return { ok: false, action, message: 'action must be init, preview, inspect, test or withdraw.' };
  }
  if (action !== 'init' && Object.hasOwn(input, 'title')) {
    return { ok: false, action, message: 'title is only accepted for the init action.' };
  }
  if (action === 'init' && input.title !== undefined && (typeof input.title !== 'string' || input.title.length < 1 || input.title.length > 80)) {
    return { ok: false, action, message: 'title must be a string of 1 to 80 characters.' };
  }
  if (action !== 'preview' && action !== 'test' && Object.hasOwn(input, 'sourcePath')) {
    return { ok: false, action, message: 'sourcePath is only accepted for preview and test.' };
  }
  if (input.sourcePath !== undefined && (typeof input.sourcePath !== 'string' || input.sourcePath.length === 0)) {
    return { ok: false, action, message: 'sourcePath must be a non-empty absolute package directory.' };
  }
  return {
    ok: true,
    input: {
      action: action as LocalExtensionToolInput['action'],
      pluginId: input.pluginId,
      ...(typeof input.title === 'string' ? { title: input.title } : {}),
      ...(typeof input.sourcePath === 'string' ? { sourcePath: input.sourcePath } : {}),
    },
  };
}

function failed(result: unknown): boolean {
  const value = record(result);
  if (value.status === 'invalid' || value.status === 'refused') return true;
  const report = record(value.report);
  return value.status === 'ran' && typeof report.failed === 'number' && report.failed > 0;
}

/** The `extension` authoring tool; only registered when the host has a real extension service. */
export function buildLocalExtensionTool(adapter: LocalExtensionToolAdapter): LocalRuntimeTool {
  return defineRuntimeTool({
    name: ExtensionToolDef.name,
    description: ExtensionToolDef.description,
    schema: ExtensionToolDef.schema,
    execute: async (
      ctx: LocalRuntimeToolContext,
      rawInput: unknown,
      signal?: AbortSignal,
    ): Promise<ToolResult> => {
      const action = readAction(rawInput);
      if (signal?.aborted) {
        return resultText({ ok: false, action, error: { code: 'CANCELLED', message: 'The extension action was cancelled.' } }, true);
      }
      const validated = validateInput(rawInput);
      if (!validated.ok) return invalidArguments(validated.action, validated.message);
      const sessionId = typeof ctx.sessionId === 'string' ? ctx.sessionId : '';
      if (!sessionId) {
        return resultText(
          { ok: false, action: validated.input.action, error: { code: 'INVALID_ARGUMENTS', message: 'A conversation is required.' } },
          true,
        );
      }
      try {
        const result = await adapter.run(
          validated.input,
          {
            sessionId,
            ...(typeof ctx.turnId === 'string' ? { turnId: ctx.turnId } : {}),
            pluginId: validated.input.pluginId,
          },
          signal,
        );
        const isError = failed(result);
        const response = { ok: !isError, action: validated.input.action, result };
        return resultText(response, isError);
      } catch (error) {
        if (signal?.aborted) {
          return resultText({ ok: false, action: validated.input.action, error: { code: 'CANCELLED', message: 'The extension action was cancelled.' } }, true);
        }
        const code =
          typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
            ? (error as { code: string }).code
            : 'INTERNAL_ERROR';
        const message =
          error instanceof Error
            ? error.message
            : code === 'INVALID_ARGUMENTS'
              ? 'Invalid arguments.'
              : 'The extension host could not complete the action.';
        return resultText({ ok: false, action: validated.input.action, error: { code, message } }, true);
      }
    },
  }) as LocalRuntimeTool;
}
