// The Space (资料空间) page.
//
// The page is its own shell surface, like 定时任务 and 远程: the rail stays live
// beside it and a session click is the way back. It renders the owner snapshot
// through a pure view and owns only dialog drafts and the hidden file input.
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
  type ReactElement,
} from "react";
import {
  IconDownload,
  IconFolderPlus,
  IconLink,
  IconStar,
  IconStarFilled,
  IconUpload,
} from "@tabler/icons-react";

import type {
  WebuiSpaceNode,
  WebuiSpaceQuota,
} from "../../../../shared/contracts/space.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import {
  WebuiButton,
  WebuiButtonLink,
  WebuiIconButton,
} from "../../../ui/button.js";
import { PanelFrame } from "../../../ui/content-page.js";
import { WebuiDialog } from "../../../ui/dialog.js";
import {
  FeedbackEmpty,
  FeedbackError,
  FeedbackLiveRegion,
  WebuiSpinner,
} from "../../../ui/feedback.js";
import {
  WebuiField,
  WebuiFileInput,
  WebuiSearchField,
  WebuiTextInput,
} from "../../../ui/field.js";
import { WebuiInline } from "../../../ui/layout-primitives.js";
import {
  WebuiIconClose,
  WebuiIconContextExport,
  WebuiIconContextRename,
  WebuiIconContextTrash,
  WebuiIconFile,
  WebuiIconFolder,
  WebuiIconReload,
  WebuiIconSearch,
  WebuiIconSpace,
} from "../../../shell/icons.js";
import type {
  WebuiSpaceOwner,
  WebuiSpaceSnapshot,
  WebuiSpaceMutation,
  WebuiSpacePreviewState,
} from "../application/space-owner.js";
import { webuiSpaceErrorText } from "../application/space-owner.js";
import {
  formatWebuiSpaceBytes,
  formatWebuiSpaceTime,
  webuiSpaceBreadcrumbs,
} from "../projection/space-format.js";

export interface SpacePageProps {
  readonly owner: WebuiSpaceOwner;
  readonly onClose: () => void;
}

type SpaceDialogState =
  | { readonly kind: "new-folder" }
  | { readonly kind: "rename"; readonly item: WebuiSpaceNode }
  | undefined;

export function SpacePage({ owner, onClose }: SpacePageProps): ReactElement {
  const snapshot = useSyncExternalStore(
    owner.subscribe,
    owner.getSnapshot,
    owner.getSnapshot,
  );
  const { dom } = useWebuiBrowserCapabilities();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [searchDraft, setSearchDraft] = useState("");
  const [dialog, setDialog] = useState<SpaceDialogState>(undefined);
  const [dialogError, setDialogError] = useState<string | undefined>(undefined);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
  const [uploadBusy, setUploadBusy] = useState(false);

  useEffect(() => {
    if (owner.getSnapshot().status === "idle") {
      void owner.load();
    } else {
      void owner.refresh();
    }
  }, [owner]);

  const submitSearch = (event?: FormEvent): void => {
    event?.preventDefault();
    void owner.search(searchDraft);
  };

  const clearSearch = (): void => {
    setSearchDraft("");
    void owner.search("");
  };

  const openUploadPicker = (): void => {
    fileInputRef.current?.click();
  };

  const handleFiles = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    setUploadBusy(true);
    void owner
      .uploadFiles(
        files.map((file) => ({
          name: file.name,
          body: file,
          sizeBytes: file.size,
        })),
      )
      .finally(() => setUploadBusy(false));
  };

  const submitNameDialog = async (name: string): Promise<void> => {
    if (!dialog) return;
    setDialogError(undefined);
    const result = dialog.kind === "new-folder"
      ? await owner.createFolder(name)
      : await owner.rename(dialog.item, name);
    if (result.ok) {
      setDialog(undefined);
      setDialogError(undefined);
    } else {
      setDialogError(result.message ?? webuiSpaceErrorText(result.code ?? "UPSTREAM"));
    }
  };

  const confirmDelete = async (): Promise<void> => {
    setDeleteBusy(true);
    setDeleteError(undefined);
    const result = await owner.confirmDelete();
    setDeleteBusy(false);
    if (!result.ok) {
      setDeleteError(result.message ?? webuiSpaceErrorText(result.code ?? "UPSTREAM"));
    }
  };

  const quota = snapshot.quota;
  const breadcrumbVisible = snapshot.mode === "folder";
  const isFavorites = snapshot.mode === "favorites";
  const isSearch = snapshot.mode === "search";
  const firstLoading = snapshot.status === "loading" && snapshot.items.length === 0;

  return (
    <>
      <PanelFrame
        ariaLabel="资料空间"
        testId="space-page"
        dataAttributes={{ "data-webui-component": "space-page" }}
        className="min-w-0 flex-1"
        headerMotion="disclosure"
        headerClassName="flex h-[46px] min-w-0 shrink-0 items-center justify-between gap-3 border-b-[0.5px] border-border_default px-4 py-2"
        header={
          <div className="webui-space-heading">
            <span className="webui-space-heading-icon" aria-hidden="true">
              <WebuiIconSpace />
            </span>
            <h1 className="webui-space-title">资料空间</h1>
            {quota ? <QuotaSummary quota={quota} /> : null}
            <WebuiIconButton
              tone="bare"
              label="关闭资料空间"
              data-webui-space-close="true"
              onClick={onClose}
            >
              <WebuiIconClose />
            </WebuiIconButton>
          </div>
        }
      >
        <div className="webui-space-page" data-webui-space-page="true">
          <section className="webui-space-toolbar" aria-label="资料空间操作">
            <form className="webui-space-search" role="search" onSubmit={submitSearch}>
              <WebuiSearchField
                icon={<WebuiIconSearch />}
                label="搜索资料空间文件"
                placeholder="搜索文件"
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    if (searchDraft) setSearchDraft("");
                    if (snapshot.mode === "search") clearSearch();
                  }
                }}
                testId="webui-space-search"
                data-webui-space-search-input="true"
              />
              <WebuiButton
                variant="secondary"
                size="compact"
                type="submit"
                aria-label="搜索"
                data-webui-space-search-submit="true"
              >
                搜索
              </WebuiButton>
            </form>
            <WebuiInline gap="small" className="webui-space-toolbar-actions">
              <WebuiButton
                variant={isFavorites ? "accent-toggle" : "secondary"}
                size="compact"
                aria-pressed={isFavorites}
                data-webui-space-favorites-filter="true"
                onClick={() => {
                  setSearchDraft("");
                  void owner.setFavoriteOnly(!isFavorites);
                }}
              >
                <IconStar size={16} aria-hidden="true" />
                收藏
              </WebuiButton>
              <WebuiButton
                variant="secondary"
                size="compact"
                data-webui-space-new-folder="true"
                onClick={() => {
                  setDialogError(undefined);
                  setDialog({ kind: "new-folder" });
                }}
              >
                <IconFolderPlus size={16} aria-hidden="true" />
                新建文件夹
              </WebuiButton>
              <WebuiButton
                variant="primary"
                size="compact"
                loading={uploadBusy}
                loadingLabel="上传中…"
                data-webui-space-upload-trigger="true"
                onClick={openUploadPicker}
              >
                <IconUpload size={16} aria-hidden="true" />
                上传文件
              </WebuiButton>
              <WebuiIconButton
                tone="bare"
                size="compact"
                label="刷新资料空间"
                data-webui-space-refresh="true"
                onClick={() => void owner.refresh()}
              >
                <WebuiIconReload />
              </WebuiIconButton>
              <WebuiFileInput
                ref={fileInputRef}
                multiple
                data-webui-space-upload-input="true"
                aria-label="选择要上传的文件"
                onChange={handleFiles}
              />
            </WebuiInline>
          </section>

          {snapshot.error ? (
            <FeedbackError
              message={snapshot.error.message}
              dataAttributes={{ "data-webui-space-error": snapshot.error.code }}
              className="webui-space-banner"
              action={
                <WebuiButton
                  variant="secondary"
                  size="compact"
                  data-webui-space-retry="true"
                  onClick={() => void owner.load()}
                >
                  重试
                </WebuiButton>
              }
            />
          ) : null}
          {snapshot.actionError ? (
            <FeedbackError
              message={snapshot.actionError.message}
              dataAttributes={{ "data-webui-space-action-error": snapshot.actionError.code }}
              className="webui-space-banner"
              layout="inline"
              action={
                <WebuiIconButton
                  tone="bare"
                  size="micro"
                  label="关闭错误提示"
                  onClick={() => owner.dismissError()}
                >
                  <WebuiIconClose />
                </WebuiIconButton>
              }
            />
          ) : null}

          {breadcrumbVisible ? (
            <nav className="webui-space-breadcrumb" aria-label="文件夹路径">
              {webuiSpaceBreadcrumbs(snapshot.currentPath).map((crumb, index, crumbs) => (
                <span className="webui-space-breadcrumb-part" key={crumb.path}>
                  {index > 0 ? <span className="webui-space-breadcrumb-sep" aria-hidden="true">/</span> : null}
                  <WebuiButton
                    variant="quiet-action"
                    size="inline"
                    data-webui-space-crumb={crumb.path}
                    aria-current={index === crumbs.length - 1 ? "page" : undefined}
                    onClick={() => void owner.goToPath(crumb.path)}
                  >
                    {crumb.name}
                  </WebuiButton>
                </span>
              ))}
            </nav>
          ) : (
            <div className="webui-space-mode-heading">
              <span data-webui-space-mode={snapshot.mode}>
                {isFavorites ? "已收藏" : `搜索“${snapshot.searchKeyword}”`}
              </span>
              {isSearch ? (
                <WebuiButton
                  variant="quiet-action"
                  size="compact"
                  data-webui-space-search-clear="true"
                  onClick={clearSearch}
                >
                  清除搜索
                </WebuiButton>
              ) : null}
            </div>
          )}

          {snapshot.uploads.length > 0 ? (
            <UploadPanel
              snapshot={snapshot}
              onRetryRename={(id) => void owner.retryUploadAsRename(id)}
              onDismiss={() => owner.dismissUploads()}
            />
          ) : null}

          <div className="webui-space-list" role="list" data-webui-space-list="true">
            {firstLoading ? (
              <div className="webui-space-loading" data-webui-space-loading="true">
                <WebuiSpinner />
                <span>正在加载资料空间...</span>
              </div>
            ) : snapshot.items.length === 0 && snapshot.status === "ready" ? (
              <FeedbackEmpty
                title={isFavorites ? "还没有收藏的文件" : isSearch ? "没有找到匹配的文件" : "这里还没有文件"}
                description={
                  isFavorites
                    ? "在文件上点击收藏星标，收藏的文件会出现在这里。"
                    : isSearch
                      ? "换一个关键词再试试。"
                      : "上传文件或新建文件夹，开始使用资料空间。"
                }
                testId="webui-space-empty"
              />
            ) : (
              <>
                <div className="webui-space-list-header" aria-hidden="true">
                  <span>名称</span>
                  <span>大小</span>
                  <span>更新时间</span>
                  <span>操作</span>
                </div>
                {snapshot.items.map((item) => (
                  <SpaceRow
                    key={item.nodeId}
                    item={item}
                    showPath={snapshot.mode !== "folder"}
                    downloadUrl={item.type === "file" ? owner.previewDownloadUrl(item) : undefined}
                    onOpen={() => {
                      if (item.type === "folder") void owner.openFolder(item);
                      else void owner.openPreview(item);
                    }}
                    onFavorite={() => void owner.toggleFavorite(item)}
                    onRename={() => {
                      setDialogError(undefined);
                      setDialog({ kind: "rename", item });
                    }}
                    onDelete={() => {
                      setDeleteError(undefined);
                      void owner.requestDelete(item);
                    }}
                  />
                ))}
                {snapshot.hasMore && !isSearch ? (
                  <div className="webui-space-load-more">
                    <WebuiButton
                      variant="secondary"
                      size="compact"
                      data-webui-space-load-more="true"
                      onClick={() => void owner.loadMore()}
                    >
                      加载更多
                    </WebuiButton>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </PanelFrame>

      {dialog ? (
        <NameDialog
          key={dialog.kind === "rename" ? `rename-${dialog.item.nodeId}` : "new-folder"}
          open
          title={dialog.kind === "rename" ? "重命名" : "新建文件夹"}
          description={
            dialog.kind === "rename"
              ? `当前名称：${dialog.item.name}`
              : `新文件夹将创建在 ${snapshot.currentPath}`
          }
          initialValue={dialog.kind === "rename" ? dialog.item.name : ""}
          error={dialogError}
          portalTarget={dom.portalTarget()}
          onCancel={() => {
            setDialog(undefined);
            setDialogError(undefined);
          }}
          onSubmit={(name) => void submitNameDialog(name)}
        />
      ) : null}

      {snapshot.deleteTarget ? (
        <DeleteDialog
          item={snapshot.deleteTarget.item}
          affected={snapshot.deleteTarget.affected}
          busy={deleteBusy}
          error={deleteError}
          portalTarget={dom.portalTarget()}
          onCancel={() => {
            if (deleteBusy) return;
            setDeleteError(undefined);
            owner.cancelDelete();
          }}
          onConfirm={() => void confirmDelete()}
        />
      ) : null}

      {snapshot.preview ? (
        <PreviewDialog
          preview={snapshot.preview}
          downloadUrl={owner.previewDownloadUrl(snapshot.preview.item)}
          portalTarget={dom.portalTarget()}
          onClose={() => owner.closePreview()}
        />
      ) : null}
    </>
  );
}

function QuotaSummary({ quota }: { readonly quota: WebuiSpaceQuota }): ReactElement {
  const limited = quota.quotaBytes > 0;
  const full = limited && quota.availableBytes <= 0;
  return (
    <span
      className={`webui-space-quota${full ? " is-full" : ""}`}
      data-webui-space-quota="true"
    >
      {limited
        ? `${formatWebuiSpaceBytes(quota.usedBytes)} / ${formatWebuiSpaceBytes(quota.quotaBytes)}`
        : `${formatWebuiSpaceBytes(quota.usedBytes)} 已使用`}
    </span>
  );
}

function SpaceRow({
  item,
  showPath,
  downloadUrl,
  onOpen,
  onFavorite,
  onRename,
  onDelete,
}: {
  readonly item: WebuiSpaceNode;
  readonly showPath: boolean;
  readonly downloadUrl?: string;
  readonly onOpen: () => void;
  readonly onFavorite: () => void;
  readonly onRename: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  const isFolder = item.type === "folder";
  const isLink = item.link !== undefined;
  const favorite = item.favorited === true;
  return (
    <div
      role="listitem"
      className="webui-space-row"
      data-webui-space-item={item.nodeId}
      data-webui-space-item-type={item.type}
    >
      <button
        type="button"
        className="webui-space-name-button"
        data-webui-space-open={item.nodeId}
        aria-label={isFolder ? `打开文件夹 ${item.name}` : `预览 ${item.name}`}
        onClick={onOpen}
      >
        <span className="webui-space-item-icon" aria-hidden="true">
          {isFolder ? <WebuiIconFolder /> : isLink ? <IconLink size={18} stroke={1.7} /> : <WebuiIconFile />}
        </span>
        <span className="webui-space-name-block">
          <span className="webui-space-name">{item.name}</span>
          <span className="webui-space-subline">
            {isFolder ? "文件夹" : isLink ? "链接" : item.website === true ? "网站" : item.readonly ? "旧版文件" : "文件"}
            {showPath && item.path ? ` · ${item.path}` : ""}
            {item.readonly ? " · 只读" : ""}
          </span>
        </span>
      </button>
      <span className="webui-space-cell webui-space-size">
        {isFolder ? "—" : formatWebuiSpaceBytes(item.sizeBytes)}
      </span>
      <span className="webui-space-cell webui-space-updated">
        {formatWebuiSpaceTime(item.updatedAt)}
      </span>
      <span className="webui-space-row-actions">
        <WebuiIconButton
          tone="bare"
          size="micro"
          label={favorite ? `取消收藏 ${item.name}` : `收藏 ${item.name}`}
          aria-pressed={favorite}
          disabled={item.readonly}
          data-webui-space-favorite={item.nodeId}
          onClick={onFavorite}
        >
          {favorite ? <IconStarFilled size={16} aria-hidden="true" /> : <IconStar size={16} aria-hidden="true" />}
        </WebuiIconButton>
        {downloadUrl ? (
          <WebuiButtonLink
            variant="quiet-action"
            size="inline-tiny"
            href={downloadUrl}
            download={item.name}
            aria-label={`下载 ${item.name}`}
            title={`下载 ${item.name}`}
            data-webui-space-download={item.nodeId}
          >
            <WebuiIconContextExport />
          </WebuiButtonLink>
        ) : null}
        <WebuiIconButton
          tone="bare"
          size="micro"
          label={`重命名 ${item.name}`}
          disabled={item.readonly}
          data-webui-space-rename={item.nodeId}
          onClick={onRename}
        >
          <WebuiIconContextRename />
        </WebuiIconButton>
        <WebuiIconButton
          tone="bare"
          size="micro"
          label={`删除 ${item.name}`}
          disabled={item.readonly}
          data-webui-space-delete={item.nodeId}
          onClick={onDelete}
        >
          <WebuiIconContextTrash />
        </WebuiIconButton>
      </span>
    </div>
  );
}

function UploadPanel({
  snapshot,
  onRetryRename,
  onDismiss,
}: {
  readonly snapshot: WebuiSpaceSnapshot;
  readonly onRetryRename: (id: string) => void;
  readonly onDismiss: () => void;
}): ReactElement {
  const done = snapshot.uploads.filter((entry) => entry.status === "done").length;
  const failed = snapshot.uploads.filter((entry) => entry.status === "error").length;
  const uploading = snapshot.uploads.some((entry) => entry.status === "uploading");
  return (
    <section className="webui-space-uploads" aria-label="上传列表" data-webui-space-uploads="true">
      <div className="webui-space-uploads-header">
        <span className="webui-space-uploads-title">
          {uploading
            ? `正在上传 ${done}/${snapshot.uploads.length}`
            : `上传完成 ${done}/${snapshot.uploads.length}${failed > 0 ? ` · ${failed} 个失败` : ""}`}
        </span>
        <WebuiIconButton
          tone="bare"
          size="micro"
          label="关闭上传列表"
          data-webui-space-uploads-dismiss="true"
          onClick={onDismiss}
        >
          <WebuiIconClose />
        </WebuiIconButton>
      </div>
      <ul className="webui-space-uploads-list">
        {snapshot.uploads.map((entry) => (
          <li key={entry.id} className="webui-space-upload-row" data-webui-space-upload-row={entry.id}>
            <span className="webui-space-upload-name">{entry.name}</span>
            <span className="webui-space-upload-status" data-webui-space-upload-status={entry.status}>
              {entry.status === "uploading"
                ? "上传中…"
                : entry.status === "done"
                  ? "已上传"
                  : entry.error ?? "上传失败"}
            </span>
            {entry.status === "error" && entry.canRetryRename ? (
              <WebuiButton
                variant="secondary"
                size="compact"
                data-webui-space-upload-rename={entry.id}
                onClick={() => onRetryRename(entry.id)}
              >
                保留两者
              </WebuiButton>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function NameDialog({
  open,
  title,
  description,
  initialValue,
  error,
  portalTarget,
  onCancel,
  onSubmit,
}: {
  readonly open: boolean;
  readonly title: string;
  readonly description?: string;
  readonly initialValue: string;
  readonly error?: string;
  readonly portalTarget: HTMLElement | null;
  readonly onCancel: () => void;
  readonly onSubmit: (name: string) => void;
}): ReactElement {
  const [value, setValue] = useState(initialValue);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!value.trim()) return;
    onSubmit(value);
  };
  return (
    <WebuiDialog
      id="webui-space-name-dialog"
      open={open}
      title={title}
      {...(description === undefined ? {} : { description })}
      width="compact"
      portalTarget={portalTarget}
      onClose={onCancel}
      dismissOnEscape
      dismissOnBackdrop
      testId="webui-space-name-dialog"
      footer={
        <WebuiInline gap="small">
          <WebuiButton
            variant="secondary"
            size="dialog"
            data-webui-space-name-cancel="true"
            onClick={onCancel}
          >
            取消
          </WebuiButton>
          <WebuiButton
            variant="primary"
            size="dialog"
            type="submit"
            form="webui-space-name-form"
            disabled={!value.trim()}
            data-webui-space-name-submit="true"
          >
            {title === "重命名" ? "保存" : "创建"}
          </WebuiButton>
        </WebuiInline>
      }
    >
      <form id="webui-space-name-form" onSubmit={submit}>
        <WebuiField
          label={title === "重命名" ? "新名称" : "文件夹名称"}
          required
          error={error}
          control={(props) => (
            <WebuiTextInput
              {...props}
              value={value}
              autoFocus
              placeholder="输入名称"
              data-webui-space-name-input="true"
              onChange={(event) => setValue(event.target.value)}
            />
          )}
        />
      </form>
    </WebuiDialog>
  );
}

function DeleteDialog({
  item,
  affected,
  busy,
  error,
  portalTarget,
  onCancel,
  onConfirm,
}: {
  readonly item: WebuiSpaceNode;
  readonly affected?: { readonly fileCount: number; readonly sizeBytes: number };
  readonly busy: boolean;
  readonly error?: string;
  readonly portalTarget: HTMLElement | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): ReactElement {
  return (
    <WebuiDialog
      id="webui-space-delete-dialog"
      open
      title={`删除「${item.name}」？`}
      description="删除后无法恢复。"
      width="compact"
      role="alertdialog"
      portalTarget={portalTarget}
      onClose={onCancel}
      dismissOnEscape={!busy}
      dismissOnBackdrop={!busy}
      testId="webui-space-delete-dialog"
      footer={
        <WebuiInline gap="small">
          <WebuiButton
            variant="secondary"
            size="dialog"
            disabled={busy}
            data-webui-space-delete-cancel="true"
            onClick={onCancel}
          >
            取消
          </WebuiButton>
          <WebuiButton
            variant="danger"
            size="dialog"
            loading={busy}
            loadingLabel="删除中…"
            data-webui-space-delete-confirm="true"
            onClick={onConfirm}
          >
            删除
          </WebuiButton>
        </WebuiInline>
      }
    >
      <div className="webui-space-delete-body">
        {affected ? (
          <p className="webui-space-delete-impact" data-webui-space-delete-impact="true">
            将删除 {affected.fileCount} 个文件，共 {formatWebuiSpaceBytes(affected.sizeBytes)}。
          </p>
        ) : null}
        {error ? <FeedbackError message={error} dataAttributes={{ "data-webui-space-delete-error": "true" }} /> : null}
      </div>
    </WebuiDialog>
  );
}

function PreviewDialog({
  preview,
  downloadUrl,
  portalTarget,
  onClose,
}: {
  readonly preview: WebuiSpacePreviewState;
  readonly downloadUrl?: string;
  readonly portalTarget: HTMLElement | null;
  readonly onClose: () => void;
}): ReactElement {
  const item = preview.item;
  const safeLink = preview.kind === "link" && /^https?:\/\//iu.test(preview.src ?? "")
    ? preview.src
    : undefined;
  const canDownload = downloadUrl !== undefined && preview.kind !== "link";
  return (
    <WebuiDialog
      id="webui-space-preview-dialog"
      open
      title={item.name}
      width="wide"
      portalTarget={portalTarget}
      onClose={onClose}
      dismissOnEscape
      dismissOnBackdrop
      testId="webui-space-preview-dialog"
      closeLabel="关闭文件预览"
      footer={
        <WebuiInline gap="small">
          {safeLink ? (
            <WebuiButtonLink
              variant="secondary"
              size="dialog"
              href={safeLink}
              target="_blank"
              rel="noreferrer"
              data-webui-space-preview-open="true"
            >
              <IconLink size={16} aria-hidden="true" />
              打开链接
            </WebuiButtonLink>
          ) : null}
          {canDownload && downloadUrl ? (
            <WebuiButtonLink
              variant="primary"
              size="dialog"
              href={downloadUrl}
              download={item.name}
              data-webui-space-preview-download="true"
            >
              <IconDownload size={16} aria-hidden="true" />
              下载
            </WebuiButtonLink>
          ) : null}
        </WebuiInline>
      }
    >
      <div className="webui-space-preview-body" data-webui-space-preview={preview.kind}>
        <PreviewContent preview={preview} safeLink={safeLink} />
      </div>
    </WebuiDialog>
  );
}

function PreviewContent({
  preview,
  safeLink,
}: {
  readonly preview: WebuiSpacePreviewState;
  readonly safeLink?: string;
}): ReactElement {
  switch (preview.kind) {
    case "loading":
      return (
        <FeedbackLiveRegion className="webui-space-preview-state">
          <WebuiSpinner />
          <span>正在加载预览…</span>
        </FeedbackLiveRegion>
      );
    case "text":
      return (
        <>
          <pre className="webui-space-preview-text" data-webui-space-preview-text="true">
            {preview.text ?? ""}
          </pre>
          {preview.truncated ? (
            <p className="webui-space-preview-note" data-webui-space-preview-truncated="true">
              文件较大，仅显示开头部分，完整内容请下载查看。
            </p>
          ) : null}
        </>
      );
    case "image":
      return (
        <img
          className="webui-space-preview-image"
          src={preview.src}
          alt={preview.item.name}
          data-webui-space-preview-image="true"
        />
      );
    case "pdf":
      return (
        <iframe
          className="webui-space-preview-frame"
          src={preview.src}
          title={`预览 ${preview.item.name}`}
          data-webui-space-preview-pdf="true"
        />
      );
    case "audio":
      return (
        <audio
          className="webui-space-preview-audio"
          controls
          src={preview.src}
          data-webui-space-preview-audio="true"
        />
      );
    case "video":
      return (
        <video
          className="webui-space-preview-video"
          controls
          src={preview.src}
          data-webui-space-preview-video="true"
        />
      );
    case "link":
      return safeLink ? (
        <div className="webui-space-preview-link">
          <IconLink size={20} aria-hidden="true" />
          <span className="webui-space-preview-link-url">{safeLink}</span>
        </div>
      ) : (
        <p className="webui-space-preview-note">链接地址不可打开。</p>
      );
    case "unsupported":
      return (
        <p className="webui-space-preview-note" data-webui-space-preview-unsupported="true">
          此文件暂不支持预览，请下载查看。
        </p>
      );
    case "error":
      return (
        <FeedbackError
          message={
            preview.failure?.message ??
            webuiSpaceErrorText(preview.failure?.code ?? "UPSTREAM")
          }
          dataAttributes={{
            "data-webui-space-preview-error": preview.failure?.code ?? "UPSTREAM",
          }}
        />
      );
  }
}
