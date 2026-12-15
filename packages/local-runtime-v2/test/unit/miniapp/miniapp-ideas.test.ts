/**
 * Launchpad creation ideas: source selection, model-output validation, cache
 * and completion exclusion. The model and session query are scripted; no real
 * model request is claimed here.
 */
import { describe, expect, it, vi } from 'vitest';

import { SessionKind, SessionStatusView } from '@mavis/protocol/local';

import {
  MiniAppIdeas,
  parseMiniAppIdeas,
  type MiniAppIdeaSourceSession,
} from '../../../src/service/miniapp-launchpad/index.js';

const SOURCES = [
  { sourceSessionId: 'session-1', sourceTitle: '每周备餐' },
  { sourceSessionId: 'session-2', sourceTitle: '单词复习' },
];

function idea(
  sourceSessionId: string,
  title: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    title,
    subtitle: '重复整理',
    requirements: '保留已确认的规则',
    sourceSessionId,
    sourceTitle: '来源标题',
    ...overrides,
  };
}

function session(
  sessionId: string,
  overrides: Partial<MiniAppIdeaSourceSession> = {},
): MiniAppIdeaSourceSession {
  return {
    sessionId,
    title: `会话 ${sessionId}`,
    archived: false,
    visibility: 'visible',
    status: { statusType: SessionStatusView.Idle },
    sessionKind: SessionKind.Conversation,
    ...overrides,
  };
}

describe('parsing Mini App ideas', () => {
  it('keeps at most two valid, distinct source ideas and maps the source title', () => {
    const ideas = parseMiniAppIdeas(
      JSON.stringify([
        idea('session-1', '备餐清单'),
        idea('session-2', '单词卡'),
      ]),
      SOURCES,
    );
    expect(ideas).toEqual([
      { ...idea('session-1', '备餐清单'), sourceTitle: '每周备餐' },
      { ...idea('session-2', '单词卡'), sourceTitle: '单词复习' },
    ]);
  });

  it('deduplicates titles case-insensitively and strips a json fence', () => {
    const ideas = parseMiniAppIdeas(
      '```json\n' +
        JSON.stringify([
          idea('session-1', 'Meal Plan'),
          idea('session-2', 'meal plan'),
        ]) +
        '\n```',
      SOURCES,
    );
    expect(ideas).toHaveLength(1);
    expect(ideas[0]?.sourceSessionId).toBe('session-1');
  });

  it('rejects invalid output, unknown sources, and more than two entries', () => {
    expect(() => parseMiniAppIdeas('not json', SOURCES)).toThrow();
    expect(() => parseMiniAppIdeas('{}', SOURCES)).toThrow('invalid_request');
    expect(() => parseMiniAppIdeas(JSON.stringify([idea('unknown', 'x')]), SOURCES)).toThrow(
      'invalid_request',
    );
    expect(() =>
      parseMiniAppIdeas(
        JSON.stringify([
          idea('session-1', 'a'),
          idea('session-2', 'b'),
          idea('session-3', 'c'),
        ]),
        [...SOURCES, { sourceSessionId: 'session-3', sourceTitle: '第三' }],
      ),
    ).toThrow('invalid_request');
    expect(parseMiniAppIdeas('[]', SOURCES)).toEqual([]);
  });
});

describe('reading Mini App ideas from recent conversations', () => {
  it('filters source sessions and passes bounded user input to the model', async () => {
    const sessions: MiniAppIdeaSourceSession[] = [
      session('good-1'),
      session('hidden', { visibility: 'hidden' }),
      session('archived', { archived: true }),
      session('purpose', { purpose: 'miniapp-authoring' }),
      session('untitled', { title: '   ' }),
      session('running', { status: { statusType: SessionStatusView.Started } }),
      session('task', { sessionKind: SessionKind.Task }),
      session('linked'),
      session('good-2'),
    ];
    const listSessions = vi.fn(async () => ({ sessions }));
    const readUserInputs = vi.fn(async (sessionId: string) =>
      sessionId === 'good-1' ? ['每周日列一周菜单'] : ['复习 20 个单词'],
    );
    const readExcludedSessionIds = vi.fn(
      async (_accountId: string, candidates: readonly string[]) =>
        new Set(candidates.filter((id) => id === 'linked')),
    );
    const complete = vi.fn(async () =>
      JSON.stringify([
        idea('good-1', '每周备餐'),
        idea('good-2', '单词复习'),
      ]),
    );
    const ideas = new MiniAppIdeas({
      listSessions,
      complete,
      readUserInputs,
      readExcludedSessionIds,
      nowMs: () => 10_000_000,
    });

    const result = await ideas.read('alice', 'zh');

    expect(listSessions).toHaveBeenCalledWith({ name: 'mavis', limit: 30 });
    expect(readUserInputs).toHaveBeenCalledWith('good-1', {
      since: 10_000_000 - 14 * 24 * 60 * 60 * 1000,
    });
    expect(readUserInputs).not.toHaveBeenCalledWith('hidden', expect.anything());
    expect(complete).toHaveBeenCalledTimes(1);
    const [sessionId, context, language] = complete.mock.calls[0]!;
    expect(sessionId).toBe('good-1');
    expect(language).toBe('zh');
    expect(JSON.parse(String(context))).toEqual([
      {
        sourceSessionId: 'good-1',
        sourceTitle: '会话 good-1',
        messages: ['每周日列一周菜单'],
      },
      {
        sourceSessionId: 'good-2',
        sourceTitle: '会话 good-2',
        messages: ['复习 20 个单词'],
      },
    ]);
    expect(result.map((item) => item.title)).toEqual(['每周备餐', '单词复习']);
  });

  it('caches within a minute, filters completed sessions after inference, and cools down failures', async () => {
    let now = 100_000;
    let excluded = new Set<string>();
    let fail = false;
    let sessions: MiniAppIdeaSourceSession[] = [session('session-1')];
    const complete = vi.fn(async () => {
      if (fail) throw new Error('model offline');
      return JSON.stringify([idea('session-1', '备餐清单')]);
    });
    const ideas = new MiniAppIdeas({
      listSessions: async () => ({ sessions }),
      complete,
      readUserInputs: async () => ['每周菜单'],
      readExcludedSessionIds: async () => excluded,
      nowMs: () => now,
    });

    expect(await ideas.read('alice', 'en')).toHaveLength(1);
    expect(await ideas.read('alice', 'en')).toHaveLength(1);
    expect(complete).toHaveBeenCalledTimes(1);

    excluded = new Set(['session-1']);
    expect(await ideas.read('alice', 'en')).toEqual([]);
    excluded = new Set();

    // A changed source fingerprint starts a new inference once the coalescing window passes.
    sessions = [session('session-1', { title: '会话更新' })];
    now += 61_000;
    fail = true;
    await expect(ideas.read('alice', 'en')).rejects.toThrow('model offline');
    expect(complete).toHaveBeenCalledTimes(2);
    now += 10_000;
    await expect(ideas.read('alice', 'en')).rejects.toThrow('model offline');
    expect(complete).toHaveBeenCalledTimes(2);
    now += 60_000;
    await expect(ideas.read('alice', 'en')).rejects.toThrow('model offline');
    expect(complete).toHaveBeenCalledTimes(3);
  });

  it('returns no ideas without calling the model when no source qualifies', async () => {
    const complete = vi.fn(async () => '[]');
    const ideas = new MiniAppIdeas({
      listSessions: async () => ({ sessions: [] }),
      complete,
      readUserInputs: async () => [],
      readExcludedSessionIds: async () => new Set(),
    });
    expect(await ideas.read('alice', 'zh')).toEqual([]);
    expect(complete).not.toHaveBeenCalled();
  });

  it('limits sources to six recent conversations and calls the model on the first', async () => {
    const sessions = Array.from({ length: 9 }, (_, index) =>
      session(`s-${index + 1}`, { title: `任务 ${index + 1}` }),
    );
    const listed: string[] = [];
    const complete = vi.fn(async (sessionId: string) => {
      listed.push(sessionId);
      return '[]';
    });
    const ideas = new MiniAppIdeas({
      listSessions: async () => ({ sessions }),
      complete,
      readUserInputs: async () => ['用户输入'],
      readExcludedSessionIds: async () => new Set(),
    });
    await ideas.read('alice', 'zh');
    expect(listed).toEqual(['s-1']);
    expect(complete).toHaveBeenCalledTimes(1);
    const context = JSON.parse(String(complete.mock.calls[0]![1])) as unknown[];
    expect(context).toHaveLength(6);
  });
});
