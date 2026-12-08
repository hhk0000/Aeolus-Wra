import { useEffect, useRef, useState } from "react";
import "./projectArchiveCenter.css";
import {
  downloadArchiveFile,
  formatArchiveDate,
  getArchivedProject,
  latestReportUrl,
  type ArchivedProject,
  type ArchivedReportSummary,
  type ReportHistoryItem,
} from "./projectArchiveApi";

export type HomeView = "active" | "archived" | "history";

const SLOT_LABELS: Record<string, string> = {
  source: "中尺度测风数据",
  energy: "发电量计算表",
  kmz: "机位正备选（KMZ/KML）",
  pressure: "基本风压参考库",
  thunderstorm: "1 h 补充雷暴资料",
};

function typeLabel(type: string, assessmentSource?: string | null): string {
  if (type === "风资源评估") {
    return assessmentSource === "mast"
      ? "风资源评估 · 实际测风塔"
      : "风资源评估 · 中尺度";
  }
  return type || "可研 / 初设";
}

function formatSummaryTags(summary?: ArchivedReportSummary): string[] {
  if (!summary) return [];
  const tags: string[] = [];
  if (summary.analysis_year) tags.push(`${summary.analysis_year} 年`);
  if (summary.primary_count != null) {
    const cap =
      summary.capacity_mw != null
        ? ` / ${Number(summary.capacity_mw)
            .toFixed(2)
            .replace(/\.?0+$/, "")} MW`
        : "";
    tags.push(`正选 ${summary.primary_count} 台${cap}`);
  }
  if (summary.consider_curtailment) {
    tags.push(`限电 ${summary.curtailment_percent ?? 0}%`);
  }
  if (summary.net_energy_mwh != null) {
    tags.push(`${Number(summary.net_energy_mwh).toFixed(2)} MWh/y`);
  }
  return tags;
}

export default function ProjectArchiveCenter({
  homeView,
  onChangeHomeView,
  projects,
  selectedId,
  reportHistory,
  reportHistoryTotal,
  historyLoading,
  reportTypes,
  onOpenProject,
  onOpenProjectById,
  onArchiveProject,
  onRestoreProject,
  onBatchRestoreProjects,
  onSwitchType,
  onRequestDelete,
  onRequestBatchDelete,
  onDeleteHistoryItem,
  onCreateProject,
  onNotice,
  onRefreshHistory,
}: {
  homeView: HomeView;
  onChangeHomeView: (view: HomeView) => void;
  projects: ArchivedProject[];
  selectedId: string;
  reportHistory: ReportHistoryItem[];
  reportHistoryTotal: number;
  historyLoading: boolean;
  reportTypes: readonly string[];
  onOpenProject: (project: ArchivedProject, page: number) => void;
  onOpenProjectById: (projectId: string, page: number) => void;
  onArchiveProject: (project: ArchivedProject) => void;
  onRestoreProject: (project: ArchivedProject) => void;
  onBatchRestoreProjects: (projects: ArchivedProject[]) => void;
  onSwitchType: (project: ArchivedProject, nextType: string) => void;
  onRequestDelete: (project: ArchivedProject) => void;
  onRequestBatchDelete: (projects: ArchivedProject[]) => void;
  onDeleteHistoryItem: (item: ReportHistoryItem) => void;
  onCreateProject: () => void;
  onNotice: (message: string) => void;
  onRefreshHistory: (params?: { q?: string; type?: string }) => void;
}) {
  const [activeQuery, setActiveQuery] = useState("");
  const [archivedQuery, setArchivedQuery] = useState("");
  const [archivedType, setArchivedType] = useState("全部");
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyType, setHistoryType] = useState("全部");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const filesDialog = useRef<HTMLDialogElement>(null);
  const [filesTarget, setFilesTarget] = useState<ArchivedProject | null>(null);
  const [filesDetail, setFilesDetail] = useState<ArchivedProject | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);

  const activeProjects = projects.filter((p) => p.status === "active");
  const archivedProjects = projects.filter((p) => p.status === "archived");

  const visibleActive = activeQuery.trim()
    ? activeProjects.filter((p) =>
        (p.name + p.region)
          .toLowerCase()
          .includes(activeQuery.trim().toLowerCase()),
      )
    : activeProjects;

  const visibleArchived = archivedProjects.filter((p) => {
    if (archivedType !== "全部" && p.type !== archivedType) return false;
    const q = archivedQuery.trim().toLowerCase();
    if (!q) return true;
    return (p.name + p.region).toLowerCase().includes(q);
  });

  const archivedIdSet = new Set(archivedProjects.map((p) => p.id));
  const validChecked = checkedIds.filter((id) => archivedIdSet.has(id));
  const checkedSet = new Set(validChecked);
  const checkedProjects = archivedProjects.filter((p) => checkedSet.has(p.id));
  const visibleCheckedCount = visibleArchived.filter((p) =>
    checkedSet.has(p.id),
  ).length;
  const allVisibleChecked =
    visibleArchived.length > 0 &&
    visibleCheckedCount === visibleArchived.length;
  const someVisibleChecked =
    visibleCheckedCount > 0 && visibleCheckedCount < visibleArchived.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleChecked;
    }
  }, [someVisibleChecked]);

  function toggleOne(id: string) {
    setCheckedIds((prev) => {
      const next = prev.filter((item) => archivedIdSet.has(item));
      return next.includes(id)
        ? next.filter((item) => item !== id)
        : [...next, id];
    });
  }

  function toggleAllVisible() {
    const visibleIds = visibleArchived.map((p) => p.id);
    if (allVisibleChecked) {
      const visibleSet = new Set(visibleIds);
      setCheckedIds((prev) =>
        prev.filter((id) => archivedIdSet.has(id) && !visibleSet.has(id)),
      );
    } else {
      setCheckedIds((prev) => [
        ...new Set([
          ...prev.filter((id) => archivedIdSet.has(id)),
          ...visibleIds,
        ]),
      ]);
    }
  }

  useEffect(() => {
    if (homeView !== "history") return;
    const timer = window.setTimeout(() => {
      onRefreshHistory({
        q: historyQuery.trim() || undefined,
        type: historyType === "全部" ? undefined : historyType,
      });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [homeView, historyQuery, historyType, onRefreshHistory]);

  async function openFilesModal(project: ArchivedProject) {
    setFilesTarget(project);
    setFilesDetail(null);
    setFilesLoading(true);
    filesDialog.current?.showModal();
    try {
      const detail = await getArchivedProject(project.id);
      setFilesDetail(detail);
    } catch (cause) {
      onNotice((cause as Error).message || "无法加载项目资料。");
    } finally {
      setFilesLoading(false);
    }
  }

  async function handleDownloadLatest(
    projectId: string,
    fallbackName: string,
    busyKey: string,
  ) {
    setDownloadingId(busyKey);
    try {
      const saved = await downloadArchiveFile(
        latestReportUrl(projectId),
        fallbackName,
      );
      if (saved) onNotice(`已下载最新报告：${saved}`);
    } catch (cause) {
      onNotice((cause as Error).message || "下载报告失败。");
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleDownloadFile(href: string, name: string) {
    setDownloadingId(href);
    try {
      const saved = await downloadArchiveFile(href, name);
      if (saved) onNotice(`已下载资料：${saved}`);
    } catch (cause) {
      onNotice((cause as Error).message || "下载资料失败。");
    } finally {
      setDownloadingId(null);
    }
  }

  const slotEntries = filesDetail?.files
    ? Object.entries(filesDetail.files).filter(
        (entry): entry is [string, NonNullable<(typeof entry)[1]>] =>
          entry[1] != null,
      )
    : [];
  const engineeringEntries = filesDetail?.engineering_files ?? [];

  return (
    <div className="pac-shell">
      <div className="pac-stat-band" aria-label="项目与归档概览">
        <button
          type="button"
          className={`pac-stat-cell ${homeView === "active" ? "is-active" : ""}`}
          aria-pressed={homeView === "active"}
          onClick={() => onChangeHomeView("active")}
        >
          <span className="pac-stat-label">进行中的项目</span>
          <strong className="pac-stat-value">{activeProjects.length}</strong>
          <span className="pac-stat-hint">按最近活跃排序</span>
        </button>

        <button
          type="button"
          className={`pac-stat-cell ${homeView === "archived" ? "is-active" : ""}`}
          aria-pressed={homeView === "archived"}
          onClick={() => onChangeHomeView("archived")}
        >
          <span className="pac-stat-label">历史项目</span>
          <strong className="pac-stat-value">{archivedProjects.length}</strong>
          <span className="pac-stat-hint">已归档 · 列表查看 →</span>
        </button>

        <button
          type="button"
          className={`pac-stat-cell ${homeView === "history" ? "is-active" : ""}`}
          aria-pressed={homeView === "history"}
          onClick={() => onChangeHomeView("history")}
        >
          <span className="pac-stat-label">历史记录</span>
          <strong className="pac-stat-value">{reportHistoryTotal}</strong>
          <span className="pac-stat-hint">报告生成流水 →</span>
        </button>
      </div>

      {homeView === "active" && (
        <section className="home-paper pac-paper" aria-label="进行中的项目">
          <div className="pac-section-head">
            <div className="pac-section-title">
              <h2>
                进行中的项目 <span>{visibleActive.length}</span>
              </h2>
              <span className="pac-section-sub">
                仅展示当前推进中的活跃项目；完成后可归档至「历史项目」
              </span>
            </div>
            {activeProjects.length > 6 && (
              <label className="search">
                <input
                  aria-label="筛选进行中的项目"
                  placeholder="快速筛选名称或地区"
                  value={activeQuery}
                  onChange={(e) => setActiveQuery(e.target.value)}
                />
              </label>
            )}
          </div>

          {visibleActive.length === 0 ? (
            <div className="pac-empty">
              <p>
                {activeQuery.trim()
                  ? "未找到匹配的进行中项目。"
                  : archivedProjects.length > 0
                    ? "当前没有进行中的项目，所有项目已归档至「历史项目」。"
                    : "还没有创建项目，点击右上角「新建项目」开始风资源分析。"}
              </p>
              <div className="pac-empty-actions">
                <button
                  type="button"
                  className="ww-button primary"
                  onClick={onCreateProject}
                >
                  新建项目
                </button>
                {archivedProjects.length > 0 && (
                  <button
                    type="button"
                    className="ww-button"
                    onClick={() => onChangeHomeView("archived")}
                  >
                    查看历史项目（{archivedProjects.length}）
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="pac-active-grid">
              {visibleActive.map((p) => {
                const isSelected = p.id === selectedId;
                const latest = p.latest_report;
                return (
                  <article
                    key={p.id}
                    className={`pac-card ${isSelected ? "is-selected" : ""}`}
                  >
                    <div className="pac-card-top">
                      <div className="pac-card-title-wrap">
                        <div className="pac-card-badges">
                          <span className="pac-type-pill">
                            {typeLabel(p.type, p.assessment_source)}
                          </span>
                          {isSelected && (
                            <span className="pac-current-pill">当前</span>
                          )}
                        </div>
                        <h3 title={p.name}>{p.name}</h3>
                      </div>
                      <details className="project-more pac-more">
                        <summary
                          aria-label={`项目 ${p.name} 更多操作`}
                          title="更多操作"
                        >
                          ···
                        </summary>
                        <div className="project-more-menu">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.currentTarget
                                .closest("details")
                                ?.removeAttribute("open");
                              onArchiveProject(p);
                            }}
                          >
                            归档至历史项目
                          </button>
                          {reportTypes
                            .filter((choice) => choice !== p.type)
                            .map((choice) => (
                              <button
                                key={choice}
                                type="button"
                                onClick={(event) => {
                                  event.currentTarget
                                    .closest("details")
                                    ?.removeAttribute("open");
                                  onSwitchType(p, choice);
                                }}
                              >
                                切换为「{choice}」
                              </button>
                            ))}
                          <button
                            type="button"
                            className="project-more-danger"
                            onClick={(event) => {
                              event.currentTarget
                                .closest("details")
                                ?.removeAttribute("open");
                              onRequestDelete(p);
                            }}
                          >
                            删除项目
                          </button>
                        </div>
                      </details>
                    </div>

                    <div className="pac-card-meta">
                      <span>{p.region || "地区待填写"}</span>
                      <span>
                        最近活跃 {formatArchiveDate(p.last_active_at)}
                      </span>
                      <span>
                        {(p.file_count ?? 0) > 0
                          ? `已归档 ${p.file_count} 份资料`
                          : "等待导入资料"}
                      </span>
                      {latest && (
                        <span
                          className="pac-latest-note"
                          title={latest.filename}
                        >
                          最新报告 {formatArchiveDate(latest.generated_at)}
                        </span>
                      )}
                    </div>

                    <div className="pac-card-actions">
                      <button
                        type="button"
                        className="ww-button primary"
                        onClick={() => onOpenProject(p, 1)}
                      >
                        进入项目
                      </button>
                      {latest && (
                        <button
                          type="button"
                          className="ww-button"
                          disabled={downloadingId === `card-${p.id}`}
                          title={`下载最新归档报告：${latest.filename}`}
                          onClick={() =>
                            void handleDownloadLatest(
                              p.id,
                              latest.filename,
                              `card-${p.id}`,
                            )
                          }
                        >
                          {downloadingId === `card-${p.id}`
                            ? "下载中…"
                            : "下载最新报告"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="ww-button"
                        onClick={() => void openFilesModal(p)}
                      >
                        项目资料
                      </button>
                      <button
                        type="button"
                        className="ww-button pac-archive-btn"
                        title="移入历史项目列表"
                        onClick={() => onArchiveProject(p)}
                      >
                        归档
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {homeView === "archived" && (
        <section className="home-paper pac-paper" aria-label="历史项目列表">
          <div className="pac-section-head">
            <div className="pac-section-title">
              <button
                type="button"
                className="ww-button pac-back-btn"
                onClick={() => onChangeHomeView("active")}
              >
                ← 返回进行中
              </button>
              <h2>
                历史项目 <span>{visibleArchived.length}</span>
              </h2>
            </div>
            <div className="home-controls">
              <div className="segments">
                {["全部", ...reportTypes].map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    className={archivedType === choice ? "chosen" : ""}
                    aria-pressed={archivedType === choice}
                    onClick={() => setArchivedType(choice)}
                  >
                    {choice}
                  </button>
                ))}
              </div>
              <label className="search">
                <input
                  aria-label="搜索历史项目"
                  placeholder="搜索项目名称或地区"
                  value={archivedQuery}
                  onChange={(e) => setArchivedQuery(e.target.value)}
                />
              </label>
            </div>
          </div>

          {visibleArchived.length === 0 ? (
            <div className="pac-empty">
              <p>
                {archivedQuery.trim() || archivedType !== "全部"
                  ? "未找到匹配的历史项目。"
                  : "暂无已归档的历史项目。在「进行中的项目」点击「归档」后，项目会收进这里。"}
              </p>
            </div>
          ) : (
            <>
              {checkedProjects.length > 0 && (
                <div
                  className="pac-batch-bar"
                  role="region"
                  aria-label="批量操作"
                >
                  <span className="pac-batch-count">
                    已选 {checkedProjects.length} 项
                  </span>
                  <div className="pac-batch-actions">
                    <button
                      type="button"
                      className="ww-button"
                      onClick={() => {
                        onBatchRestoreProjects(checkedProjects);
                        setCheckedIds([]);
                      }}
                    >
                      批量恢复为进行中
                    </button>
                    <button
                      type="button"
                      className="ww-button project-delete-confirm"
                      onClick={() => onRequestBatchDelete(checkedProjects)}
                    >
                      批量删除（{checkedProjects.length}）
                    </button>
                    <button
                      type="button"
                      className="ww-button"
                      onClick={() => setCheckedIds([])}
                    >
                      取消选择
                    </button>
                  </div>
                </div>
              )}
              <div className="pac-table-wrap">
                <table className="ww-result-table pac-table is-archived">
                  <thead>
                    <tr>
                      <th scope="col" className="pac-col-check">
                        <input
                          ref={selectAllRef}
                          type="checkbox"
                          aria-label="全选当前列表历史项目"
                          checked={allVisibleChecked}
                          onChange={toggleAllVisible}
                        />
                      </th>
                      <th scope="col">项目名称</th>
                      <th scope="col" className="pac-col-type">
                        类型
                      </th>
                      <th scope="col" className="pac-col-region">
                        地区
                      </th>
                      <th scope="col" className="pac-col-date">
                        日期
                      </th>
                      <th scope="col" className="pac-col-actions">
                        操作
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleArchived.map((p) => {
                      const latest = p.latest_report;
                      const isChecked = checkedSet.has(p.id);
                      return (
                        <tr
                          key={p.id}
                          className={isChecked ? "is-checked" : undefined}
                        >
                          <td className="pac-col-check">
                            <input
                              type="checkbox"
                              aria-label={`选择历史项目 ${p.name}`}
                              checked={isChecked}
                              onChange={() => toggleOne(p.id)}
                            />
                          </td>
                          <th scope="row" className="pac-cell-name">
                            <div className="pac-name-primary">{p.name}</div>
                            {latest && (
                              <div
                                className="pac-name-sub"
                                title={latest.filename}
                              >
                                最新报告：{latest.filename}
                              </div>
                            )}
                          </th>
                          <td className="pac-col-type">
                            <span className="pac-type-pill">
                              {typeLabel(p.type, p.assessment_source)}
                            </span>
                          </td>
                          <td className="pac-col-region">{p.region || "—"}</td>
                          <td className="pac-cell-date pac-col-date">
                            {formatArchiveDate(
                              p.archived_at ?? p.last_active_at,
                            )}
                          </td>
                          <td className="pac-cell-actions pac-col-actions">
                            <div className="pac-action-group">
                              <button
                                type="button"
                                className="pac-action-btn is-primary"
                                onClick={() => onOpenProject(p, 1)}
                              >
                                进入
                              </button>
                              {latest && (
                                <button
                                  type="button"
                                  className="pac-action-btn"
                                  disabled={downloadingId === `arch-${p.id}`}
                                  title={latest.filename}
                                  onClick={() =>
                                    void handleDownloadLatest(
                                      p.id,
                                      latest.filename,
                                      `arch-${p.id}`,
                                    )
                                  }
                                >
                                  {downloadingId === `arch-${p.id}`
                                    ? "下载中"
                                    : "最新报告"}
                                </button>
                              )}
                              <button
                                type="button"
                                className="pac-action-btn"
                                onClick={() => void openFilesModal(p)}
                              >
                                资料
                              </button>
                              <button
                                type="button"
                                className="pac-action-btn"
                                title="移回进行中的项目"
                                onClick={() => onRestoreProject(p)}
                              >
                                恢复
                              </button>
                              <button
                                type="button"
                                className="pac-action-btn is-danger"
                                onClick={() => onRequestDelete(p)}
                              >
                                删除
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {homeView === "history" && (
        <section className="home-paper pac-paper" aria-label="报告生成历史记录">
          <div className="pac-section-head">
            <div className="pac-section-title">
              <button
                type="button"
                className="ww-button pac-back-btn"
                onClick={() => onChangeHomeView("active")}
              >
                ← 返回进行中
              </button>
              <h2>
                历史记录 <span>{reportHistoryTotal}</span>
              </h2>
              <span className="pac-section-sub">
                记录平台生成过的全部项目报告（归档仅保留各项目最新 1 份文件）
              </span>
            </div>
            <div className="home-controls">
              <div className="segments">
                {["全部", ...reportTypes].map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    className={historyType === choice ? "chosen" : ""}
                    aria-pressed={historyType === choice}
                    onClick={() => setHistoryType(choice)}
                  >
                    {choice}
                  </button>
                ))}
              </div>
              <label className="search">
                <input
                  aria-label="搜索报告生成记录"
                  placeholder="搜索项目名称、地区或报告名"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                />
              </label>
            </div>
          </div>

          {historyLoading && reportHistory.length === 0 ? (
            <p className="ww-inline-note" role="status">
              正在读取报告生成记录…
            </p>
          ) : reportHistory.length === 0 ? (
            <div className="pac-empty">
              <p>
                {historyQuery.trim() || historyType !== "全部"
                  ? "未找到匹配的报告生成记录。"
                  : "尚无报告生成记录。在项目中生成 Word 评估报告后，会自动在此留存生成记录。"}
              </p>
            </div>
          ) : (
            <div className="pac-table-wrap">
              <table className="ww-result-table pac-table is-history">
                <thead>
                  <tr>
                    <th scope="col" className="pac-col-date">
                      生成时间
                    </th>
                    <th scope="col" className="pac-col-name">
                      项目名称
                    </th>
                    <th scope="col" className="pac-col-type">
                      类型
                    </th>
                    <th scope="col" className="pac-col-region">
                      地区
                    </th>
                    <th scope="col">报告与摘要</th>
                    <th scope="col" className="pac-col-actions">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {reportHistory.map((item) => {
                    const tags = formatSummaryTags(item.summary);
                    return (
                      <tr key={item.id}>
                        <th scope="row" className="pac-cell-date pac-col-date">
                          {formatArchiveDate(item.generated_at)}
                        </th>
                        <td className="pac-cell-name pac-col-name">
                          <div className="pac-name-primary">
                            {item.project_name || "未命名项目"}
                            {item.project_id && !item.project_exists && (
                              <span className="pac-deleted-tag">已删除</span>
                            )}
                          </div>
                        </td>
                        <td className="pac-col-type">
                          <span className="pac-type-pill">
                            {item.project_type || "风资源评估"}
                          </span>
                        </td>
                        <td className="pac-col-region">{item.region || "—"}</td>
                        <td>
                          <div
                            className="pac-report-name"
                            title={item.filename}
                          >
                            {item.filename}
                          </div>
                          {tags.length > 0 && (
                            <div className="pac-summary-tags">
                              {tags.map((tag) => (
                                <span key={tag} className="pac-summary-tag">
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="pac-cell-actions pac-col-actions">
                          <div className="pac-action-group">
                            {item.project_id &&
                              item.latest_report_available && (
                                <button
                                  type="button"
                                  className="pac-action-btn is-primary"
                                  disabled={downloadingId === `hist-${item.id}`}
                                  onClick={() =>
                                    void handleDownloadLatest(
                                      item.project_id!,
                                      item.filename,
                                      `hist-${item.id}`,
                                    )
                                  }
                                >
                                  {downloadingId === `hist-${item.id}`
                                    ? "下载中"
                                    : "下载最新"}
                                </button>
                              )}
                            {item.project_id && item.project_exists && (
                              <button
                                type="button"
                                className="pac-action-btn"
                                onClick={() =>
                                  onOpenProjectById(item.project_id!, 1)
                                }
                              >
                                进入
                              </button>
                            )}
                            <button
                              type="button"
                              className="pac-action-btn is-danger"
                              onClick={() => onDeleteHistoryItem(item)}
                            >
                              删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <dialog
        ref={filesDialog}
        className="modal pac-files-dialog"
        aria-labelledby="pac-files-title"
        onClose={() => {
          setFilesTarget(null);
          setFilesDetail(null);
        }}
      >
        <div className="pac-dialog-head">
          <div>
            <h2 id="pac-files-title">项目归档资料</h2>
            <p className="pac-dialog-sub">{filesTarget?.name}</p>
          </div>
          <button
            type="button"
            className="ww-button"
            onClick={() => filesDialog.current?.close()}
          >
            关闭
          </button>
        </div>

        {filesLoading ? (
          <p className="ww-inline-note" role="status">
            正在读取项目归档资料…
          </p>
        ) : (
          <div className="pac-files-body">
            <div className="pac-files-group">
              <h4>最新归档报告（仅保留最新 1 版）</h4>
              {filesDetail?.latest_report && filesTarget ? (
                <div className="pac-file-row">
                  <div className="pac-file-info">
                    <strong>{filesDetail.latest_report.filename}</strong>
                    <small>
                      生成于{" "}
                      {formatArchiveDate(
                        filesDetail.latest_report.generated_at,
                      )}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="ww-button primary"
                    disabled={downloadingId === `modal-${filesTarget.id}`}
                    onClick={() =>
                      void handleDownloadLatest(
                        filesTarget.id,
                        filesDetail.latest_report!.filename,
                        `modal-${filesTarget.id}`,
                      )
                    }
                  >
                    {downloadingId === `modal-${filesTarget.id}`
                      ? "下载中…"
                      : "另存为"}
                  </button>
                </div>
              ) : (
                <p className="pac-muted-text">该项目尚未生成归档报告。</p>
              )}
            </div>

            <div className="pac-files-group">
              <h4>当前生效输入资料</h4>
              {slotEntries.length === 0 && engineeringEntries.length === 0 ? (
                <p className="pac-muted-text">该项目尚未归档输入资料。</p>
              ) : (
                <div className="pac-file-list">
                  {slotEntries.map(([slot, file]) => {
                    const href = `/api/v1/reports/assessment/files/${encodeURIComponent(file.id)}/download`;
                    return (
                      <div className="pac-file-row" key={slot}>
                        <div className="pac-file-info">
                          <span className="pac-slot-tag">
                            {SLOT_LABELS[slot] ?? slot}
                          </span>
                          <strong>{file.name}</strong>
                        </div>
                        <button
                          type="button"
                          className="ww-button"
                          disabled={downloadingId === href}
                          onClick={() =>
                            void handleDownloadFile(href, file.name)
                          }
                        >
                          {downloadingId === href ? "下载中…" : "下载"}
                        </button>
                      </div>
                    );
                  })}
                  {engineeringEntries.map((file) => {
                    const href = `/api/v1/files/${encodeURIComponent(file.id)}/download`;
                    return (
                      <div className="pac-file-row" key={file.id}>
                        <div className="pac-file-info">
                          <span className="pac-slot-tag">工程测风资料</span>
                          <strong>{file.name}</strong>
                        </div>
                        <button
                          type="button"
                          className="ww-button"
                          disabled={downloadingId === href}
                          onClick={() =>
                            void handleDownloadFile(href, file.name)
                          }
                        >
                          {downloadingId === href ? "下载中…" : "下载"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
