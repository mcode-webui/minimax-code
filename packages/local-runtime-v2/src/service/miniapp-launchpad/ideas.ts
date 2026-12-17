import { createHash } from 'node:crypto';

import { SessionKind, SessionStatusView } from '@mavis/protocol/local';
import {
  isMiniAppIdea,
  type MiniAppIdea,
} from '@mavis/shared/miniapp-launchpad';

import type { MiniAppSuggestionLanguage } from '../miniapp-suggestion/index.js';

const IDEA_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_SOURCES = 6;
const MAX_IDEAS = 2;
const CACHE_TTL_MS = 60_000;

export interface MiniAppIdeaSourceSession {
  readonly sessionId?: string;
  readonly title?: string;
  readonly archived?: boolean;
  readonly visibility?: string;
  readonly purpose?: string;
  readonly status?: { readonly statusType?: SessionStatusView };
  readonly sessionKind?: SessionKind;
  readonly model?: unknown;
  readonly effectiveModel?: string;
}

export interface MiniAppIdeasPorts {
  listSessions(input: { readonly name: string; readonly limit: number }): Promise<{
    readonly sessions?: readonly MiniAppIdeaSourceSession[];
  }>;
  complete(
    sessionId: string,
    context: string,
    language: MiniAppSuggestionLanguage,
  ): Promise<string>;
  readUserInputs(
    sessionId: string,
    options: { readonly since: number },
  ): Promise<readonly string[]>;
  readExcludedSessionIds(
    accountId: string,
    candidates: readonly string[],
  ): Promise<ReadonlySet<string>>;
  nowMs?: () => number;
}

export function parseMiniAppIdeas(
  text: string,
  sources: readonly {
    readonly sourceSessionId: string;
    readonly sourceTitle: string;
  }[],
): readonly MiniAppIdea[] {
  const parsed = JSON.parse(
    text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim(),
  ) as unknown;
  if (!Array.isArray(parsed) || parsed.length > MAX_IDEAS) {
    throw new Error('invalid_request');
  }
  const seen = new Set<string>();
  const titles = new Set<string>();
  const ideas: MiniAppIdea[] = [];
  for (const raw of parsed.filter(
    (value): value is Record<string, unknown> =>
      Boolean(value) && typeof value === 'object' && !Array.isArray(value),
  )) {
    const source = sources.find(
      (candidate) => candidate.sourceSessionId === raw.sourceSessionId,
    );
    const idea = {
      title: raw.title,
      subtitle: raw.subtitle,
      requirements: raw.requirements,
      sourceSessionId: source?.sourceSessionId,
      sourceTitle: source?.sourceTitle,
    };
    if (!isMiniAppIdea(idea) || seen.has(idea.sourceSessionId)) continue;
    const title = idea.title.trim().toLowerCase();
    if (titles.has(title)) continue;
    seen.add(idea.sourceSessionId);
    titles.add(title);
    ideas.push(idea);
  }
  if (parsed.length && !ideas.length) throw new Error('invalid_request');
  return ideas;
}

/** Prompt for inferring at most two reusable Mini App ideas from recent tasks. */
export function miniAppIdeasSystemPrompt(language: MiniAppSuggestionLanguage): string {
  const output =
    language === 'en'
      ? 'Write title and subtitle in English; requirements in English.'
      : 'title、subtitle、requirements 使用中文。';
  return `根据用户最近的任务对话，提出至多 2 个可复用的 Mini App 点子。只输出 JSON 数组，不要代码围栏或解释。每个元素必须包含 title（<=60字）、subtitle（<=100字）、requirements（<=1200字）、sourceSessionId（必须来自输入）。忽略无法形成可复用应用、仅一次性的对话；不要编造来源会话或数据。${output}`;
}

/** Small account-scoped cache. Failed requests are cooled down, never replaced with fake ideas. */
export class MiniAppIdeas {
  private readonly cache = new Map<
    string,
    {
      readonly fingerprint: string;
      failed: boolean;
      retryAt: number;
      readonly result: Promise<readonly MiniAppIdea[]>;
    }
  >();
  private readonly nowMs: () => number;

  constructor(private readonly ports: MiniAppIdeasPorts) {
    this.nowMs = ports.nowMs ?? Date.now;
  }

  async read(
    accountId: string,
    language: MiniAppSuggestionLanguage,
  ): Promise<readonly MiniAppIdea[]> {
    const result = await this.readCached(accountId, language);
    // Creation can complete while inference is in flight. Recheck before returning cached or new ideas.
    const excluded = await this.ports.readExcludedSessionIds(
      accountId,
      result.map((idea) => idea.sourceSessionId),
    );
    return result.filter((idea) => !excluded.has(idea.sourceSessionId));
  }

  private async readCached(
    accountId: string,
    language: MiniAppSuggestionLanguage,
  ): Promise<readonly MiniAppIdea[]> {
    const sources = await this.readSources(accountId);
    if (!sources.length) return [];
    const fingerprint = createHash('sha256')
      .update(JSON.stringify(sources))
      .digest('hex');
    const context = JSON.stringify(
      sources.map(({ modelKey: _modelKey, ...source }) => source),
    );
    const key = `${accountId}:${language}`;
    const cached = this.cache.get(key);
    const now = this.nowMs();
    if (
      cached &&
      cached.fingerprint === fingerprint &&
      (!cached.failed || cached.retryAt > now)
    ) {
      return cached.result;
    }
    // Coalesce bursts and limit inference to at most once per minute even as conversations change.
    if (cached && cached.retryAt > now) {
      return (await cached.result).filter((idea) =>
        sources.some((source) => source.sourceSessionId === idea.sourceSessionId),
      );
    }
    const result = this.generate(sources, context, language);
    this.pruneCache();
    this.cache.set(key, {
      fingerprint,
      failed: false,
      retryAt: now + CACHE_TTL_MS,
      result,
    });
    try {
      return await result;
    } catch (error) {
      const entry = this.cache.get(key);
      if (entry?.result === result) {
        entry.retryAt = this.nowMs() + CACHE_TTL_MS;
        entry.failed = true;
      }
      throw error;
    }
  }

  private pruneCache(): void {
    const oldest = this.cache.keys().next().value;
    if (this.cache.size >= 8 && oldest) this.cache.delete(oldest);
  }

  private async readSources(accountId: string): Promise<
    readonly {
      readonly sourceSessionId: string;
      readonly sourceTitle: string;
      readonly messages: readonly string[];
      readonly modelKey: string;
    }[]
  > {
    const { sessions } = await this.ports.listSessions({
      name: 'mavis',
      limit: 30,
    });
    const candidates = (sessions ?? []).filter(
      (session) =>
        Boolean(session.sessionId) &&
        !session.archived &&
        session.visibility !== 'hidden' &&
        !session.purpose &&
        Boolean(session.title?.trim()) &&
        session.status?.statusType === SessionStatusView.Idle &&
        (session.sessionKind === SessionKind.Conversation ||
          session.sessionKind === SessionKind.Unknown),
    );
    const excluded = await this.ports.readExcludedSessionIds(
      accountId,
      candidates.flatMap((session) =>
        session.sessionId ? [session.sessionId] : [],
      ),
    );
    const sources: {
      sourceSessionId: string;
      sourceTitle: string;
      messages: readonly string[];
      modelKey: string;
    }[] = [];
    for (const session of candidates.filter(
      (candidate) => candidate.sessionId && !excluded.has(candidate.sessionId),
    )) {
      if (sources.length === MAX_SOURCES) break;
      if (!session.sessionId || !session.title) continue;
      const messages = await this.ports.readUserInputs(session.sessionId, {
        since: this.nowMs() - IDEA_LOOKBACK_MS,
      });
      if (messages.length) {
        sources.push({
          sourceSessionId: session.sessionId,
          sourceTitle: session.title.slice(0, 500),
          messages,
          modelKey: JSON.stringify(session.model ?? session.effectiveModel ?? null),
        });
      }
    }
    return sources;
  }

  private async generate(
    sources: readonly {
      readonly sourceSessionId: string;
      readonly sourceTitle: string;
    }[],
    context: string,
    language: MiniAppSuggestionLanguage,
  ): Promise<readonly MiniAppIdea[]> {
    const first = sources[0];
    if (!first) return [];
    return parseMiniAppIdeas(
      await this.ports.complete(first.sourceSessionId, context, language),
      sources,
    );
  }

  close(): void {
    this.cache.clear();
  }
}
