// The skill detail dialog: one skill opened from the catalogue.
//
// The reference surface is a narrow modal — header, then two tabs, preview and
// code: the preview renders the `SKILL.md` body as Markdown and the code tab shows
// the same file verbatim. Both read one string, so the two cannot drift.
//
// Where that string comes from is the part that used to be wrong: a skill whose
// body the caller already has (a plugin's own skill, or a marketplace row that
// carried `content`) is shown immediately, and only a skill with no body and a
// package URL is downloaded. Downloading first and ignoring what was already in
// hand is what made the body look permanently missing.
//
// The download is a command, not a side effect: it reports its own state, keeps the
// reason a read failed, and can be retried without closing the dialog.

import { useState, type ReactElement } from "react";
import { IconFileCode } from "@tabler/icons-react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import { FeedbackEmpty, FeedbackError, FeedbackSkeleton } from "../../../ui/feedback.js";
import { WebuiSegmentedControl } from "../../../ui/segmented-control.js";
import { WebuiMarkdown } from "../../transcript/ui/markdown.public.js";

/** What the header can say about a skill without reading its body. */
export interface WebuiSkillDetailHeader {
  readonly skillName: string;
  readonly displayName: string;
  readonly description?: string;
  readonly author?: string;
  readonly sourceLabel?: string;
  readonly locationUri?: string;
  /** Milliseconds since the epoch, as the skill record carries it. */
  readonly createdAtMs?: number;
  readonly useCount?: number;
  readonly installed: boolean;
}

export type WebuiSkillDetailTab = "preview" | "code";

export interface SkillDetailDialogProps {
  readonly open: boolean;
  readonly loading: boolean;
  readonly error?: string;
  readonly header?: WebuiSkillDetailHeader;
  /** The `SKILL.md` body: what the caller already had, or what a read returned. */
  readonly content: string;
  /**
   * The package a missing body can still be read from.
   *
   * Absent with an empty body means nothing in this client can supply one, and the
   * dialog says that instead of offering a button that would do nothing.
   */
  readonly sourceUrl?: string;
  readonly contentNote?: string;
  readonly downloading?: boolean;
  readonly downloadError?: string;
  readonly onDownload?: () => void;
  readonly busy: boolean;
  readonly onInstall?: () => void;
  readonly installDisabledReason?: string;
  /** Start a conversation with this skill. */
  readonly onTry?: (() => void) | undefined;
  readonly onClose: () => void;
}

const TABS: readonly { readonly value: WebuiSkillDetailTab; readonly label: string }[] = [
  { value: "preview", label: "预览" },
  { value: "code", label: "代码" },
];

export function SkillDetailDialog({
  open,
  loading,
  error,
  header,
  content,
  sourceUrl,
  contentNote,
  downloading = false,
  downloadError,
  onDownload,
  busy,
  onInstall,
  installDisabledReason,
  onTry,
  onClose,
}: SkillDetailDialogProps): ReactElement {
  const [tab, setTab] = useState<WebuiSkillDetailTab>("preview");
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  const canDownload = !!sourceUrl && !!onDownload;
  const installDisabled = busy || header?.installed === true || !onInstall;
  return (
    <WebuiDialog
      id="plugin-skill-detail-dialog"
      testId="plugin-skill-detail-dialog"
      open={open}
      loading={loading}
      width="compact"
      widthPx={602}
      // The reference window: `h-[min(614px,calc(100vh-40px))]`, and the body
      // inside it scrolls.
      heightPx={614}
      portalTarget={portalTarget}
      dismissOnEscape
      onClose={onClose}
      title={
        header ? (
          <span className="webui-plugin-detail-title">
            <span
              className="webui-plugin-detail-icon webui-plugin-detail-icon--skill"
              aria-hidden="true"
            >
              <IconFileCode size={22} stroke={1.6} />
            </span>
            <span className="webui-plugin-detail-name">
              {header.displayName || header.skillName}
            </span>
          </span>
        ) : (
          "技能详情"
        )
      }
      description={header?.description || undefined}
      footer={
        header ? (
          <>
            {onTry ? (
              <WebuiButton variant="secondary" size="dialog" disabled={busy} onClick={onTry}>
                试用
              </WebuiButton>
            ) : null}
            <WebuiButton
              className="webui-plugin-detail-primary"
              variant="primary"
              size="dialog"
              disabled={installDisabled}
              {...(installDisabled && installDisabledReason
                ? { title: installDisabledReason }
                : {})}
              onClick={() => {
                if (!installDisabled) onInstall?.();
              }}
            >
              {header.installed ? "已添加" : "安装"}
            </WebuiButton>
          </>
        ) : undefined
      }
    >
      {error ? (
        <FeedbackError message={error} />
      ) : !header ? (
        loading ? (
          <FeedbackSkeleton rows={6} />
        ) : (
          <FeedbackEmpty title="该技能暂无详情" />
        )
      ) : (
        <div className="webui-plugin-skill-detail" data-testid="plugin-skill-detail-body">
          <dl className="webui-plugin-skill-meta">
            {header.author ? (
              <>
                <dt>作者</dt>
                <dd>{header.author}</dd>
              </>
            ) : null}
            {header.sourceLabel ? (
              <>
                <dt>来源</dt>
                <dd>{header.sourceLabel}</dd>
              </>
            ) : null}
            {typeof header.useCount === "number" ? (
              <>
                <dt>使用</dt>
                <dd>{header.useCount} 次</dd>
              </>
            ) : null}
            {header.locationUri ? (
              <>
                <dt>位置</dt>
                <dd className="webui-plugin-skill-meta-path">{header.locationUri}</dd>
              </>
            ) : null}
            {typeof header.createdAtMs === "number" ? (
              <>
                <dt>创建</dt>
                <dd>{new Date(header.createdAtMs).toLocaleDateString()}</dd>
              </>
            ) : null}
          </dl>
          <WebuiSegmentedControl
            ariaLabel="技能详情视图"
            options={TABS}
            value={tab}
            onChange={setTab}
            className="webui-plugin-skill-tabs"
            testId="plugin-skill-detail-tabs"
          />
          {content ? (
            tab === "preview" ? (
              <div className="webui-plugin-skill-preview" data-testid="plugin-skill-detail-preview">
                <WebuiMarkdown source={content} />
              </div>
            ) : (
              <pre className="webui-plugin-skill-code" data-testid="plugin-skill-detail-code">
                <code>{content}</code>
              </pre>
            )
          ) : downloading ? (
            <FeedbackSkeleton rows={4} />
          ) : (
            <>
              <FeedbackEmpty
                title="暂无内容"
                description={
                  downloadError ||
                  (canDownload
                    ? "可以读取这个技能包里的 SKILL.md。"
                    : (contentNote ?? "该技能的来源没有提供 SKILL.md 内容。"))
                }
              />
              {canDownload ? (
                <WebuiButton
                  variant="secondary"
                  size="compact"
                  data-testid="plugin-skill-detail-download"
                  onClick={onDownload}
                >
                  {downloadError ? "重试读取" : "读取 SKILL.md"}
                </WebuiButton>
              ) : null}
            </>
          )}
        </div>
      )}
    </WebuiDialog>
  );
}
