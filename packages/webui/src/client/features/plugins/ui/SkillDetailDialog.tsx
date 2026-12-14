// The skill detail dialog: one skill opened from the catalogue.
//
// The reference surface is a narrow modal — header, then two tabs, preview and
// code: the preview renders the `SKILL.md` body as Markdown, and the code tab
// shows the same file verbatim, monospaced and scrollable. The content is one
// string, so there is no "source vs rendered" drift: both tabs read the same
// text, and only one of them interprets it.
//
// The dialog owns the two tabs' selected state because that is display state;
// the read, the install and the failure belong to the owner.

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
  readonly useCount?: number;
  readonly installed: boolean;
}

export type WebuiSkillDetailTab = "preview" | "code";

export interface SkillDetailDialogProps {
  readonly open: boolean;
  readonly loading: boolean;
  readonly error?: string;
  readonly header?: WebuiSkillDetailHeader;
  /** The `SKILL.md` body; empty when the source could not supply it. */
  readonly content: string;
  /**
   * Why the body is empty, when it is. The dialog states it instead of showing
   * an empty preview that would read as "this skill has no content".
   */
  readonly contentNote?: string;
  readonly busy: boolean;
  readonly onInstall: () => void;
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
  contentNote,
  busy,
  onInstall,
  onClose,
}: SkillDetailDialogProps): ReactElement {
  const [tab, setTab] = useState<WebuiSkillDetailTab>("preview");
  const { dom } = useWebuiBrowserCapabilities();
  const portalTarget = dom.portalTarget();
  return (
    <WebuiDialog
      id="plugin-skill-detail-dialog"
      testId="plugin-skill-detail-dialog"
      open={open}
      loading={loading}
      width="compact"
      portalTarget={portalTarget}
      dismissOnEscape
      onClose={onClose}
      title={
        header ? (
          <span className="webui-plugin-detail-title">
            <span className="webui-plugin-detail-icon webui-plugin-detail-icon--skill" aria-hidden="true">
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
          <WebuiButton
            className="webui-plugin-detail-primary"
            variant="primary"
            size="dialog"
            disabled={busy || header.installed}
            onClick={onInstall}
          >
            {header.installed ? "已添加" : "安装"}
          </WebuiButton>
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
              <pre
                className="webui-plugin-skill-code"
                data-testid="plugin-skill-detail-code"
              >
                <code>{content}</code>
              </pre>
            )
          ) : (
            <FeedbackEmpty
              title="暂无内容"
              {...(contentNote ? { description: contentNote } : {})}
            />
          )}
        </div>
      )}
    </WebuiDialog>
  );
}
