// The Launchpad's creation surface.
//
// Creation runs as an ordinary Session, so this section starts one through the
// runtime and lists what it recorded. It reads from the same Mini App port slice
// the catalogue uses; a host without the Launchpad simply renders nothing.
import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";

import {
  useWebuiMiniAppLaunchpad,
  useWebuiMiniAppPublishUrl,
} from "../bindings/use-miniapp-launchpad.js";
import {
  getLaunchpadRevision,
  subscribeLaunchpadRevision,
} from "../application/launchpad-events.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiTextarea } from "../../../ui/field.js";
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationSummary,
  WebuiMiniAppIdea,
} from "../../../../shared/contracts/miniapp-launchpad.js";

const POLL_MS = 5_000;

const STATUS_TEXT: Record<WebuiMiniAppCreationSummary["status"], string> = {
  building: "创建中",
  waiting: "等待你的回答",
  ready: "已完成",
  failed: "失败",
  interrupted: "已中断",
};

/**
 * The creation list and the one form that starts a Session.
 *
 * Polling is the transport: the runtime publishes no push event yet, and a
 * poll while this section is mounted is cheaper than a subscription the host
 * does not have. A closed section keeps no timer.
 */
export interface MiniAppLaunchpadSectionProps {
  readonly language?: "zh" | "en";
}

export function MiniAppLaunchpadSection({
  language = "zh",
}: MiniAppLaunchpadSectionProps = {}): ReactElement | null {
  const launchpad = useWebuiMiniAppLaunchpad();
  const publishUrl = useWebuiMiniAppPublishUrl();
  const available = launchpad !== undefined;

  const [open, setOpen] = useState(false);
  const [requirements, setRequirements] = useState("");
  const [creations, setCreations] = useState<readonly WebuiMiniAppCreationSummary[]>([]);
  const [ideas, setIdeas] = useState<readonly WebuiMiniAppIdea[]>([]);
  const [ideasBusy, setIdeasBusy] = useState(false);
  const [ideasError, setIdeasError] = useState<string>();
  const [recoverPluginId, setRecoverPluginId] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const revision = useSyncExternalStore(
    subscribeLaunchpadRevision,
    getLaunchpadRevision,
    getLaunchpadRevision,
  );

  useEffect(() => {
    if (!available) return undefined;
    let cancelled = false;
    const read = async (): Promise<void> => {
      try {
        const state = await launchpad!.list();
        if (!cancelled) {
          setCreations(Array.isArray(state?.creations) ? state.creations : []);
        }
      } catch (failure) {
        // A logged-out or restarting host is reported, not shown as "no records".
        if (!cancelled) setError(failure instanceof Error ? failure.message : "无法读取创建记录");
      }
    };
    void read();
    const timer = setInterval(() => void read(), POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // The event signal refreshes immediately; the poll stays as the fallback.
  }, [available, launchpad, revision]);

  if (!available) return null;

  const toSummary = (creation: WebuiMiniAppCreation): WebuiMiniAppCreationSummary => ({
    id: creation.id,
    pluginId: creation.pluginId,
    title: (creation.requirements || creation.sourceTitle || creation.pluginId).slice(0, 160),
    status: creation.status,
    createdAt: creation.createdAt,
    ...(creation.sessionId ? { sessionId: creation.sessionId } : {}),
    ...(creation.sourceSessionId ? { sourceSessionId: creation.sourceSessionId } : {}),
    ...(creation.recommendationId ? { recommendationId: creation.recommendationId } : {}),
  });

  const rememberCreation = (creation: WebuiMiniAppCreation): void => {
    setCreations((current) => [
      toSummary(creation),
      ...current.filter((item) => item.id !== creation.id),
    ]);
  };

  const submit = async (): Promise<void> => {
    if (!requirements.trim() || busy) return;
    setBusy("create");
    setError(undefined);
    try {
      const creation: WebuiMiniAppCreation = await launchpad!.create({
        requestId: `miniapp-create-${Date.now().toString(36)}`,
        requirements: requirements.trim(),
      });
      rememberCreation(creation);
      setRequirements("");
      setOpen(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "创建失败");
    } finally {
      setBusy(undefined);
    }
  };

  const loadIdeas = async (): Promise<void> => {
    if (!launchpad?.suggestIdeas || ideasBusy) return;
    setIdeasBusy(true);
    setIdeasError(undefined);
    try {
      const result = await launchpad.suggestIdeas({ language });
      setIdeas(Array.isArray(result?.ideas) ? result.ideas.slice(0, 2) : []);
    } catch (failure) {
      setIdeas([]);
      setIdeasError(
        failure instanceof Error ? failure.message : "无法生成建议，请稍后再试",
      );
    } finally {
      setIdeasBusy(false);
    }
  };

  const createFromIdea = async (idea: WebuiMiniAppIdea): Promise<void> => {
    if (busy) return;
    setBusy(`idea-${idea.sourceSessionId}`);
    setError(undefined);
    try {
      const creation = await launchpad!.create({
        requestId: `miniapp-create-${Date.now().toString(36)}`,
        requirements: idea.requirements,
        sourceSessionId: idea.sourceSessionId,
      });
      rememberCreation(creation);
      setIdeas([]);
      setOpen(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "创建失败");
    } finally {
      setBusy(undefined);
    }
  };

  const maintain = async (
    creation: WebuiMiniAppCreationSummary,
    recover: boolean,
  ): Promise<void> => {
    if (!launchpad?.maintain || busy) return;
    setBusy(`maintain-${creation.id}`);
    setError(undefined);
    setRecoverPluginId(undefined);
    try {
      await launchpad.maintain({ pluginId: creation.pluginId, recover });
      const state = await launchpad.list();
      setCreations(state.creations);
    } catch (failure) {
      const code = launchpadErrorCode(failure);
      if (
        !recover &&
        (code === "maintenance_archived" || code === "maintenance_missing")
      ) {
        setRecoverPluginId(creation.pluginId);
      }
      setError(failure instanceof Error ? failure.message : "维护失败");
    } finally {
      setBusy(undefined);
    }
  };

  const run = async (id: string, action: () => Promise<unknown>): Promise<void> => {
    setBusy(id);
    setError(undefined);
    try {
      await action();
      const state = await launchpad!.list();
      setCreations(state.creations);
    } catch (failure) {
      setError(
        launchpadErrorCode(failure) === "busy"
          ? "该创建正在另一个客户端运行，请在那里停止后再试。"
          : failure instanceof Error
            ? failure.message
            : "操作失败",
      );
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section className="webui-miniapp-launchpad" data-testid="miniapp-launchpad">
      <header className="webui-miniapp-launchpad-head">
        <h3>创建 Mini App</h3>
        {launchpad.suggestIdeas ? (
          <WebuiButton
            variant="secondary"
            size="compact"
            disabled={ideasBusy}
            data-testid="miniapp-launchpad-suggest-ideas"
            onClick={() => void loadIdeas()}
          >
            {ideasBusy ? "正在生成建议…" : "根据近期对话生成建议"}
          </WebuiButton>
        ) : null}
        <WebuiButton
          variant="secondary"
          size="compact"
          data-testid="miniapp-launchpad-open"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "收起" : "用一句话创建"}
        </WebuiButton>
        <WebuiButton
          variant="plain"
          size="compact"
          data-testid="miniapp-launchpad-publish"
          onClick={() => {
            void window.open(publishUrl, "_blank", "noopener,noreferrer");
          }}
        >
          发布 Mini App
        </WebuiButton>
      </header>
      {ideasError ? (
        <p
          className="text-text_default_tertiary"
          data-testid="miniapp-launchpad-ideas-error"
        >
          {ideasError}
        </p>
      ) : null}
      {ideas.length > 0 ? (
        <ul
          className="webui-miniapp-launchpad-ideas"
          data-testid="miniapp-launchpad-ideas"
        >
          {ideas.map((idea, index) => (
            <li
              key={`${idea.sourceSessionId}-${idea.title}`}
              data-testid={`miniapp-launchpad-idea-${index}`}
            >
              <strong>{idea.title}</strong>
              <span>{idea.subtitle}</span>
              <small>来源：{idea.sourceTitle}</small>
              <WebuiButton
                variant="primary"
                size="compact"
                disabled={Boolean(busy)}
                data-testid={`miniapp-launchpad-idea-create-${index}`}
                onClick={() => void createFromIdea(idea)}
              >
                用这个点子创建
              </WebuiButton>
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <div className="webui-miniapp-launchpad-form">
          <WebuiTextarea
            value={requirements}
            rows={3}
            placeholder="描述你想让 Mini App 做什么"
            data-testid="miniapp-launchpad-requirements"
            onChange={(event) => setRequirements(event.currentTarget.value)}
          />
          <WebuiButton
            variant="primary"
            size="compact"
            disabled={!requirements.trim() || busy === "create"}
            data-testid="miniapp-launchpad-create"
            onClick={() => void submit()}
          >
            {busy === "create" ? "创建中…" : "创建"}
          </WebuiButton>
        </div>
      ) : null}
      {error ? (
        <p className="text-text_default_tertiary" data-testid="miniapp-launchpad-error">
          {error}
        </p>
      ) : null}
      {creations.length > 0 ? (
        <ul className="webui-miniapp-launchpad-list" data-testid="miniapp-launchpad-list">
          {creations.map((creation) => (
            <li key={creation.id} data-testid={`miniapp-launchpad-item-${creation.id}`}>
              <span>{creation.title}</span>
              <span data-status={creation.status}>{STATUS_TEXT[creation.status]}</span>
              {creation.status !== "ready" ? (
                <WebuiButton
                  variant="plain"
                  size="compact"
                  disabled={busy === creation.id}
                  data-testid={`miniapp-launchpad-stop-${creation.id}`}
                  onClick={() => void run(creation.id, () => launchpad!.stop(creation.id))}
                >
                  停止
                </WebuiButton>
              ) : null}
              {creation.status !== "ready" ? (
                <WebuiButton
                  variant="plain"
                  size="compact"
                  disabled={busy === creation.id}
                  data-testid={`miniapp-launchpad-remove-${creation.id}`}
                  onClick={() => void run(creation.id, () => launchpad!.remove(creation.id))}
                >
                  移除
                </WebuiButton>
              ) : null}
              {creation.status === "ready" && launchpad.maintain ? (
                <WebuiButton
                  variant="plain"
                  size="compact"
                  disabled={busy === `maintain-${creation.id}`}
                  data-testid={`miniapp-launchpad-maintain-${creation.id}`}
                  onClick={() => void maintain(creation, false)}
                >
                  维护
                </WebuiButton>
              ) : null}
              {creation.status === "ready" &&
              launchpad.maintain &&
              recoverPluginId === creation.pluginId ? (
                <WebuiButton
                  variant="plain"
                  size="compact"
                  disabled={busy === `maintain-${creation.id}`}
                  data-testid={`miniapp-launchpad-recover-${creation.id}`}
                  onClick={() => void maintain(creation, true)}
                >
                  恢复维护
                </WebuiButton>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function launchpadErrorCode(failure: unknown): string | undefined {
  if (failure && typeof failure === "object" && "code" in failure) {
    const code = (failure as { readonly code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  const message = failure instanceof Error ? failure.message : "";
  for (const code of ["maintenance_archived", "maintenance_missing"]) {
    if (message.includes(code)) return code;
  }
  return undefined;
}
