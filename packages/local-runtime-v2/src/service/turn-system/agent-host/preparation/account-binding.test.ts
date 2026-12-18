import type { IAgentConfig } from '@mavis/protocol';
import { describe, expect, it, vi } from 'vitest';

import {
  captureAgentHostExecutionRequest,
  captureAgentHostSteeringInput,
  type AgentExecutionSnapshot,
  type SessionContext,
} from '@mavis/harness';
import { createModelRouteCoordinator } from '../../../model-system/model-routing.js';
import { attachAccountBinding } from '../../../model-system/account-binding.js';
import { LocalAgentPreparationService } from './local-agent-preparation-service.js';

function session(): SessionContext {
  return {
    sessionId: 'session-prep',
    agentName: 'mavis',
    workspaceDir: '/tmp/workspace',
    sessionType: 'root',
    sessionKind: 'conversation',
    archived: false,
    status: 'idle',
    createdAtMs: 1,
    updatedAtMs: 1,
    modelSource: { kind: 'pinned', accountRef: 'account-b' },
  } as SessionContext;
}

function agentConfig(provider = 'minimax'): IAgentConfig {
  return {
    system_prompt: 'system',
    agent_id: 'agent-native',
    model: { provider, model_id: 'MiniMax-M3', context_window: 1000, max_tokens: 100 },
    tools: [],
    skills: [],
  };
}

describe('LocalAgentPreparationService account binding', () => {
  it('passes the accepted binding to the resolver and scopes the turn until release', async () => {
    const contexts: Array<{
      readonly getter: () => { readonly accessToken?: string } | undefined;
    }> = [];
    const auth = {
      binding: {
        accountRef: 'account-b',
        authorizationRevision: 'rev-account-b-1',
      },
      authContextGetter: () => ({ accessToken: 'token-account-b', loginEpoch: 'epoch-b' }),
      authContextInvalidator: vi.fn(async () => undefined),
    };
    const managedAccounts = {
      snapshot: vi.fn(async () => ({
        revision: 1,
        activeRef: 'account-a',
        accounts: [
          { accountRef: 'account-a', displayName: 'A', status: 'ready' as const },
          { accountRef: 'account-b', displayName: 'B', status: 'ready' as const },
        ],
      })),
      bind: vi.fn(async () => auth.binding),
      open: vi.fn(async () => auth),
    };
    const routing = createModelRouteCoordinator({
      config: () => ({
        dataDir: '/tmp',
        defaultModel: 'minimax/MiniMax-M3',
        provider: {
          minimax: {
            options: { authMode: 'managed-login', baseURL: 'https://agent.minimax.io/mavis/api/v1/llm/v1' },
            models: { 'MiniMax-M3': {} },
          },
        },
      }),
      managedAccounts,
    });
    const modelResolver = {
      resolveModel: vi.fn(async (input: { readonly authBinding?: { readonly authContextGetter: () => unknown } }) => {
        if (input.authBinding) {
          contexts.push({
            getter: input.authBinding.authContextGetter as () => {
              readonly accessToken?: string;
            } | undefined,
          });
        }
        return {
          model: { provider: 'minimax', id: 'MiniMax-M3' },
          apiKey: 'token-account-b',
          headers: { Authorization: 'Bearer token-account-b' },
          managedProvider: true,
        };
      }),
    };
    const configBuilder = {
      buildPrepared: vi.fn(async () => ({
        agentConfig: agentConfig(),
        outputRevisionInstruction: undefined,
      })),
      readRuntimeConfig: () => ({}),
    };
    const preparation = new LocalAgentPreparationService({
      configBuilder: configBuilder as never,
      modelResolver: modelResolver as never,
      modelRouting: routing,
    });
    const binding = {
      modelSource: { kind: 'pinned' as const, accountRef: 'account-b' },
      executionRoute: {
        kind: 'managed' as const,
        principal: auth.binding,
      },
    };
    const input = {
      turnId: 'turn-prep',
      session: session(),
      agent: { agentName: 'mavis', resourceAgentName: 'mavis' } as AgentExecutionSnapshot,
      history: { messages: [] },
      request: {
        provenance: { source: 'api' },
        input: {
          text: 'hello',
          model: attachAccountBinding(
            { providerId: 'minimax', modelId: 'MiniMax-M3' },
            binding,
          ),
        },
      },
    };
    const prepared = await preparation.prepare(input as never);
    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.getter()).toMatchObject({ accessToken: 'token-account-b' });
    expect(managedAccounts.open).toHaveBeenCalledWith(auth.binding);
    const scope = routing.turnScope('turn-prep');
    expect(scope?.accountRef).toBe('account-b');
    expect(scope?.authContextGetter()).toMatchObject({ accessToken: 'token-account-b' });
    expect(routing.activeRoute('session-prep')).toMatchObject({
      kind: 'managed',
      principal: auth.binding,
    });
    // Derived calls in this turn inherit the same bound authorization without re-opening.
    const derived = await preparation.resolveModel({
      sessionId: 'session-prep',
      turnId: 'turn-prep',
      agentConfig: agentConfig(),
    });
    expect(derived.managedProvider).toBe(true);
    expect(managedAccounts.open).toHaveBeenCalledTimes(1);
    routing.releaseTurnScope('turn-prep');
    expect(routing.turnScope('turn-prep')).toBeUndefined();
    expect(routing.activeRoute('session-prep')).toBeUndefined();
    expect(prepared.llm).toBeDefined();
  });
});


describe('harness canonical snapshots preserve the accepted binding', () => {
  const binding = {
    modelSource: { kind: 'pinned' as const, accountRef: 'account-b' },
    executionRoute: {
      kind: 'managed' as const,
      principal: { accountRef: 'account-b', authorizationRevision: 'rev-account-b-1' },
    },
  };

  function request(model: Record<string, unknown>) {
    return {
      input: { text: 'hello', model },
      provenance: { source: 'api', routingFingerprint: 'api:test' },
      genuineUserQueryText: 'hello',
    } as never;
  }

  it('keeps accountBinding through repeated captures and steering snapshots as detached data', () => {
    const model = attachAccountBinding(
      { providerId: 'minimax', modelId: 'MiniMax-M3' },
      binding,
    );
    const expectedBinding = structuredClone(binding);
    const first = captureAgentHostExecutionRequest(request(model) as never);
    const second = captureAgentHostExecutionRequest(first);
    expect((second.input.model as { accountBinding?: unknown }).accountBinding).toEqual(
      expectedBinding,
    );
    expect((second.input.model as { accountBinding?: unknown }).accountBinding).not.toBe(
      (model as { accountBinding?: unknown }).accountBinding,
    );
    // Mutating the caller-owned source after capture cannot change the snapshot.
    (model as { accountBinding?: { modelSource: { kind: string } } }).accountBinding!.modelSource.kind =
      'provider-owned';
    expect((second.input.model as { accountBinding?: unknown }).accountBinding).toEqual(
      expectedBinding,
    );
    const steering = captureAgentHostSteeringInput({
      input: second.input,
      provenance: second.provenance,
    });
    expect((steering.input.model as { accountBinding?: unknown }).accountBinding).toEqual(
      expectedBinding,
    );
  });

  it('rejects a non-JSON or non-object accountBinding instead of trusting it', () => {
    expect(() =>
      captureAgentHostExecutionRequest(
        request(
          attachAccountBinding(
            { providerId: 'minimax', modelId: 'MiniMax-M3' },
            binding,
          ) as never,
        ) as never,
      ),
    ).not.toThrow();
    expect(() =>
      captureAgentHostExecutionRequest(
        request({ providerId: 'minimax', modelId: 'MiniMax-M3', accountBinding: 'nope' }) as never,
      ),
    ).toThrow();
    expect(() =>
      captureAgentHostExecutionRequest(
        request({
          providerId: 'minimax',
          modelId: 'MiniMax-M3',
          accountBinding: { fn: () => undefined },
        }) as never,
      ),
    ).toThrow();
  });
});
