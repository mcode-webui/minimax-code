// The Launchpad's creation surface.
//
// Creation runs as an ordinary Session, so this section starts one through the
// runtime and lists what it recorded. It reads from the same Mini App port slice
// the catalogue uses; a host without the Launchpad simply renders nothing.
import { useEffect, useState, useSyncExternalStore, type ReactElement } from "react";

import { useWebuiMiniAppLaunchpad } from "../bindings/use-miniapp-launchpad.js";
import {
  getLaunchpadRevision,
  subscribeLaunchpadRevision,
} from "../application/launchpad-events.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiTextarea } from "../../../ui/field.js";
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationSummary,
} from "../../../../shared/contracts/miniapp-launchpad.js";

const POLL_MS = 5_000;

/** Desktop's confirmed external publish page for Mini Apps (create menu → publish). */
const PUBLISH_URL = "https://agent-plugins.org/specification";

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
export function MiniAppLaunchpadSection(): ReactElement | null {
  const launchpad = useWebuiMiniAppLaunchpad();
  const available = launchpad !== undefined;

  const [open, setOpen] = useState(false);
  const [requirements, setRequirements] = useState("");
  const [creations, setCreations] = useState<readonly WebuiMiniAppCreationSummary[]>([]);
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
        if (!cancelled) setCreations(state.creations);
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

  const submit = async (): Promise<void> => {
    if (!requirements.trim() || busy) return;
    setBusy("create");
    setError(undefined);
    try {
      const creation: WebuiMiniAppCreation = await launchpad!.create({
        requestId: `miniapp-create-${Date.now().toString(36)}`,
        requirements: requirements.trim(),
      });
      setCreations((current) => [
        {
          id: creation.id,
          pluginId: creation.pluginId,
          title: creation.requirements.slice(0, 160),
          status: creation.status,
          createdAt: creation.createdAt,
        },
        ...current,
      ]);
      setRequirements("");
      setOpen(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "创建失败");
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
      setError(failure instanceof Error ? failure.message : "操作失败");
    } finally {
      setBusy(undefined);
    }
  };

  return (
    <section className="webui-miniapp-launchpad" data-testid="miniapp-launchpad">
      <header className="webui-miniapp-launchpad-head">
        <h3>创建 Mini App</h3>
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
            void window.open(PUBLISH_URL, "_blank", "noopener,noreferrer");
          }}
        >
          发布 Mini App
        </WebuiButton>
      </header>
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
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
