// The Space (资料空间) page.
//
// The page is its own shell surface, like 定时任务 and 远程: the rail stays live
// beside it and a session click is the way back. It renders the owner snapshot
// through a pure view and owns only dialog drafts and the hidden file input.
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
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
import { WebuiSegmentedControl } from "../../../ui/segmented-control.js";
import { WebuiMotion, WebuiMotionSlot } from "../../../ui/page.js";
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
  WebuiSelectMenu,
  WebuiTextInput,
} from "../../../ui/field.js";
import { WebuiInline } from "../../../ui/layout-primitives.js";
import { useWebuiToast, useWebuiToastError } from "../../../ui/toast.js";
import {
  WebuiIconClose,
  WebuiIconContextExport,
  WebuiIconContextRename,
  WebuiIconContextTrash,
  WebuiIconFileForName,
  WebuiIconReload,
  WebuiIconSearch,
} from "../../../shell/icons.js";
import type {
  WebuiSpaceOwner,
  WebuiSpaceSnapshot,
  WebuiSpaceMutation,
  WebuiSpacePreviewState,
} from "../application/space-owner.js";
import { webuiSpaceErrorText } from "../application/space-owner.js";
import {
  type SpaceCategory,
  extensionOf,
  spaceCategories,
  spaceSortOptions,
  visibleSpaceItems,
  webuiSpacePreviewKind,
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
  const [layout, setLayout] = useState<"flow" | "grid">("flow");
  const [category, setCategory] = useState<SpaceCategory>("all");
  const [sort, setSort] = useState("updated");
  const [searchDraft, setSearchDraft] = useState("");
  const [dialog, setDialog] = useState<SpaceDialogState>(undefined);
  const [dialogError, setDialogError] = useState<string | undefined>(undefined);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | undefined>(undefined);
  const [uploadBusy, setUploadBusy] = useState(false);
  const toast = useWebuiToast();
  useWebuiToastError(
    snapshot.actionError?.message,
    snapshot.actionError
      ? { dataAttributes: { "data-webui-space-action-error": snapshot.actionError.code } }
      : undefined,
  );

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
      if (dialog.kind === "new-folder" && layout === "flow" && snapshot.mode === "folder") {
        setCategory("folder");
      }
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
      return;
    }
    toast.success("已删除。");
  };

  const quota = snapshot.quota;
  const breadcrumbVisible = snapshot.mode === "folder";
  const isFavorites = snapshot.mode === "favorites";
  const isSearch = snapshot.mode === "search";
  const fileView = layout === "flow" && !isFavorites && category !== "folder";
  const recursive = fileView && !isSearch && snapshot.status === "ready";
  const gallery = recursive ? snapshot.gallery : undefined;
  const needsGallery = recursive && (!gallery || gallery.paused === true);
  useEffect(() => {
    if (needsGallery) void owner.loadGallery();
  }, [owner, needsGallery]);
  useEffect(() => () => owner.pauseGallery(), [owner, recursive]);
  const source = useMemo(() => fileView
    ? gallery?.files ?? snapshot.items.filter((item) => item.type === "file")
    : snapshot.items, [fileView, gallery, snapshot.items]);
  const items = useMemo(
    () => visibleSpaceItems(source, isFavorites ? "favorites" : category, sort),
    [source, category, isFavorites, sort],
  );
  const listRef = useRef<HTMLDivElement>(null);
  // Keep DOM and keyboard order chronological. Each tile spans just enough
  // rows for its cover, including late image decodes and viewport changes.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (layout !== "flow" || !list || !items.length) return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const slot = entry.target.parentElement;
        const height = entry.borderBoxSize[0]?.blockSize ?? entry.target.getBoundingClientRect().height;
        slot?.style.setProperty("--space-rows", String(Math.ceil(height / 4)));
      }
    });
    list.querySelectorAll(".webui-space-tile").forEach(tile => observer.observe(tile));
    return () => observer.disconnect();
  }, [layout, items]);
  const loading = recursive ? !gallery || gallery.loading : snapshot.status === "loading";
  const hasMore = recursive ? !!gallery?.pending.length : snapshot.hasMore;
  const firstLoading = loading && !items.length;

  return (
    <>
      <PanelFrame
        ariaLabel="资料空间"
        testId="space-page"
        dataAttributes={{ "data-webui-component": "space-page" }}
        className="webui-space-frame min-w-0 flex-1"
        bodyClassName="webui-space-body min-h-0 flex-1 overflow-y-auto"
        headerMotion="disclosure"
        headerClassName="webui-space-header"
        header={
          <div className="webui-space-heading">
            <div>
              <h1 className="webui-space-title">资料空间</h1>
              {quota ? <QuotaSummary quota={quota} /> : null}
            </div>
            <WebuiInline gap="small" className="webui-space-toolbar-actions">
              <WebuiIconButton
                tone="bare"
                size="compact"
                label="刷新资料空间"
                data-webui-space-refresh="true"
                onClick={() => void owner.refresh()}
              >
                <WebuiIconReload />
              </WebuiIconButton>
              <WebuiButton
                variant="outline"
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
              <WebuiFileInput
                ref={fileInputRef}
                multiple
                data-webui-space-upload-input="true"
                aria-label="选择要上传的文件"
                onChange={handleFiles}
              />
              <WebuiIconButton
                tone="bare"
                label="关闭资料空间"
                data-webui-space-close="true"
                onClick={onClose}
              >
                <WebuiIconClose />
              </WebuiIconButton>
            </WebuiInline>
          </div>
        }
      >
        <div className="webui-space-page" data-webui-space-page="true">
          <section className="webui-space-toolbar" aria-label="资料空间操作">
            <div className="webui-space-categories" role="group" aria-label="文件分类">
              {spaceCategories.map(({ value, label }) => {
                const active = value === (isFavorites ? "favorites" : category);
                return (
                  <WebuiButton
                    key={value}
                    variant={active ? "accent-toggle" : "quiet-action"}
                    size="compact"
                    aria-pressed={active}
                    data-webui-space-category={value}
                    data-webui-space-favorites-filter={value === "favorites" ? "true" : undefined}
                    onClick={() => {
                      if (value === "favorites" || isFavorites) {
                        setSearchDraft("");
                        void owner.setFavoriteOnly(value === "favorites" && !isFavorites);
                      }
                      setCategory(value === "favorites" ? "all" : value);
                    }}
                  >
                    {label}
                    {value === "all" ? <span className="webui-space-count">{source.length}{hasMore || loading ? "+" : ""}</span> : null}
                  </WebuiButton>
                );
              })}
            </div>
            <form className="webui-space-search" role="search" onSubmit={submitSearch}>
              <WebuiSearchField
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
              <WebuiIconButton
                tone="bare"
                size="compact"
                type="submit"
                label="搜索"
                data-webui-space-search-submit="true"
              >
                <WebuiIconSearch />
              </WebuiIconButton>
            </form>
            <div className="webui-space-sort">
              <span className="sr-only" id="space-sort-label">文件排序</span>
              <WebuiSelectMenu
                id="space-sort"
                labelId="space-sort-label"
                aria-label="文件排序"
                options={spaceSortOptions}
                value={sort}
                onChange={setSort}
              />
            </div>
            <WebuiSegmentedControl
              ariaLabel="资料空间视图"
              options={[{ value: "flow", label: "瀑布流" }, { value: "grid", label: "网格" }]}
              value={layout}
              variant="page-header"
              itemTestIdPrefix="space-layout"
              onChange={setLayout}
            />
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
          {breadcrumbVisible && snapshot.currentPath === "/" ? null : breadcrumbVisible ? (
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

          <div ref={listRef} className="webui-space-list" role="list" data-webui-space-list="true">
            {firstLoading ? (
              <div className="webui-space-loading" data-webui-space-loading="true">
                <WebuiSpinner />
                <span>正在加载资料空间...</span>
              </div>
            ) : items.length === 0 && snapshot.status === "ready" ? (
              <FeedbackEmpty
                title={hasMore ? "已加载的文件中暂无匹配项" : category !== "all" ? "没有匹配此分类的文件" : isFavorites ? "还没有收藏的文件" : isSearch ? "没有找到匹配的文件" : "这里还没有文件"}
                description={
                  hasMore ? "加载更多文件，或切换分类。" : category !== "all" ? "选择其他分类或查看全部文件。" : isFavorites
                    ? "在文件上点击收藏星标，收藏的文件会出现在这里。"
                    : isSearch
                      ? "换一个关键词再试试。"
                      : "上传文件或新建文件夹，开始使用资料空间。"
                }
                testId="webui-space-empty"
              />
            ) : (
              <WebuiMotion
                kind="surface"
                state="enter"
                direction={layout === "grid" ? "none" : "up"}
                className="webui-space-gallery"
                role="presentation"
                data-webui-space-layout={layout}
              >
                {items.map((item) => (
                  <SpaceTile
                    key={item.nodeId}
                    item={item}
                    thumbnailUrl={owner.thumbnailUrl(item)}
                    showPath={snapshot.mode !== "folder" || (recursive && item.path !== snapshot.currentPath + item.name)}
                    downloadUrl={item.type === "file" ? owner.previewDownloadUrl(item) : undefined}
                    onOpen={() => {
                      if (item.type === "folder") {
                        setCategory("all");
                        setSearchDraft("");
                        void owner.openFolder(item);
                      } else void owner.openPreview(item);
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
              </WebuiMotion>
            )}
            {(hasMore || gallery?.loading) && !isSearch && !firstLoading ? (
              <div className="webui-space-load-more">
                <WebuiButton
                  variant="secondary"
                  size="compact"
                  data-webui-space-load-more="true"
                  disabled={loading}
                  onClick={() => void (recursive ? owner.loadGallery() : owner.loadMore())}
                >
                  {loading ? "正在加载…" : gallery?.failed ? "部分目录未能加载，点击重试" : "加载更多"}
                </WebuiButton>
              </div>
            ) : null}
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
      {limited ? <meter aria-label="资料空间用量" value={quota.usedBytes} max={quota.quotaBytes} /> : null}
      {limited
        ? `${formatWebuiSpaceBytes(quota.usedBytes)} / ${formatWebuiSpaceBytes(quota.quotaBytes)}`
        : `${formatWebuiSpaceBytes(quota.usedBytes)} 已使用`}
    </span>
  );
}

function SpaceCover({
  item,
  thumbnailUrl,
}: {
  readonly item: WebuiSpaceNode;
  readonly thumbnailUrl?: string;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  const kind = item.type === "folder" ? "folder" : webuiSpacePreviewKind(item);
  const extension = extensionOf(item.name).slice(0, 7).toUpperCase();
  return (
    <span className="webui-space-cover" data-cover={kind} aria-hidden="true">
      {kind === "folder" ? (
        <span className="webui-space-folder"><span /></span>
      ) : kind === "audio" ? (
        <span className="webui-space-wave">
          {Array.from({ length: 36 }, (_, index) => (
            <span key={index} style={{ height: `${8 + Math.abs(Math.sin(index * .84) * Math.sin(index * .19)) * 76}%` }} />
          ))}
        </span>
      ) : kind === "pdf" ? (
        <span className="webui-space-poster">
          <strong>{item.name.replace(/\.pdf$/iu, "")}</strong>
          <span>
            {Array.from({ length: 24 }, (_, index) => (
              <span key={index} style={{ transform: `rotate(${index * 3 - 52}deg)` }} />
            ))}
          </span>
        </span>
      ) : kind === "text" ? (
        <span className="webui-space-paper">
          <strong>{item.name}</strong>
          <span />
        </span>
      ) : thumbnailUrl && !failed && kind === "image" ? (
        <img loading="lazy" decoding="async" alt="" src={thumbnailUrl} onError={() => setFailed(true)} />
      ) : thumbnailUrl && !failed && kind === "video" ? (
        <video muted playsInline preload="metadata" src={thumbnailUrl} onError={() => setFailed(true)} />
      ) : kind === "video" ? null : (
        <span className="webui-space-art-icon">
          {kind === "link" ? <IconLink size={44} /> : <WebuiIconFileForName fileName={item.name} />}
          <strong>{item.name}</strong>
        </span>
      )}
      {kind === "video" ? <span className="webui-space-play" /> : null}
      {kind !== "folder" ? <span className="webui-space-extension">{kind === "link" ? "LINK" : extension || "FILE"}</span> : null}
    </span>
  );
}

// Stable pseudo-random heights keep each file in place across re-renders.
function coverRatio(nodeId: string): string {
  let seed = 2166136261;
  for (let i = 0; i < nodeId.length; i++) {
    seed = Math.imul(seed ^ nodeId.charCodeAt(i), 16777619);
  }
  // Mix the high bits too, since adjacent IDs often differ only in their suffix.
  seed = Math.imul(seed ^ (seed >>> 13), 1274126177);
  return `100 / ${72 + ((seed >>> 0) % 71)}`;
}

function SpaceTile({
  thumbnailUrl,
  item,
  showPath,
  downloadUrl,
  onOpen,
  onFavorite,
  onRename,
  onDelete,
}: {
  readonly item: WebuiSpaceNode;
  readonly thumbnailUrl?: string;
  readonly showPath: boolean;
  readonly downloadUrl?: string;
  readonly onOpen: () => void;
  readonly onFavorite: () => void;
  readonly onRename: () => void;
  readonly onDelete: () => void;
}): ReactElement {
  const [videoRequested, setVideoRequested] = useState(false);
  const isVideo = webuiSpacePreviewKind(item) === "video";
  const isFolder = item.type === "folder";
  const isLink = item.link !== undefined;
  const favorite = item.favorited === true;
  return (
    <div
      role="listitem"
      className="webui-space-slot"
      style={{ "--cover-ratio": coverRatio(item.nodeId) } as CSSProperties}
      data-webui-space-item={item.nodeId}
      data-webui-space-item-type={item.type}
    >
      <WebuiMotion
        kind="card"
        motionRole="icon"
        hoverable
        className="webui-space-tile"
        onMouseEnter={isVideo ? () => setVideoRequested(true) : undefined}
        onFocus={isVideo ? () => setVideoRequested(true) : undefined}
      >
        <button
          type="button"
          className="webui-space-name-button"
          data-webui-space-open={item.nodeId}
          aria-label={isFolder ? `打开文件夹 ${item.name}` : `预览 ${item.name}`}
          onClick={onOpen}
        >
          <SpaceCover key={item.updatedAt} item={item} thumbnailUrl={isVideo && !videoRequested ? undefined : thumbnailUrl} />
          <WebuiMotionSlot kind="feedback-opacity">
            <span className="webui-space-name-block" title={showPath && item.path ? item.path : item.name}>
              <span className="webui-space-name">{item.name}</span>
              <span className="webui-space-subline">
                {isFolder ? "文件夹" : isLink ? "链接" : item.website ? "网站" : formatWebuiSpaceBytes(item.sizeBytes)}
                {item.readonly ? " · 只读" : ""} · {formatWebuiSpaceTime(item.updatedAt)}
              </span>
              {showPath && item.path ? <span className="webui-space-subline">{item.path}</span> : null}
            </span>
          </WebuiMotionSlot>
        </button>
        <WebuiMotionSlot kind="feedback-opacity">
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
        </WebuiMotionSlot>
      </WebuiMotion>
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
  useWebuiToastError(error, { dataAttributes: { "data-webui-space-delete-error": "true" } });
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
