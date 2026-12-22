import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { getHealth } from "./api";
import { migrateLegacyProjects } from "./app/migrateLegacyProjects";
import ProjectArchiveCenter from "./features/wind-workspace/ProjectArchiveCenter";
import {
  deleteArchivedProject,
  deleteReportHistoryItem,
  listArchivedProjects,
  listReportHistory,
  updateArchivedProject,
  type ArchivedProject,
  type ReportHistoryItem,
} from "./features/wind-workspace/projectArchiveApi";
import type { GalleryTarget } from "./features/wind-workspace/ResultsWorkspace";
import Icon from "./app/Icon";
import { Sidebar, Topbar } from "./app/WorkspaceChrome";
import {
  loadReadingSettings,
  readingKey,
  ChartPaletteContext,
  RoseStyleContext,
  type ReadingSettings,
} from "./app/chartReading";
import ProfileDialog from "./app/ProfileDialog";
import DeleteProjectDialog from "./app/DeleteProjectDialog";
import CreateProjectDialog from "./app/CreateProjectDialog";
import {
  loadProfile,
  loadTheme,
  themeKey,
  type Profile,
  type ThemeId,
} from "./app/profile";
import {
  engineeringReport,
  reportTypes,
  reportTypeFor,
  type EngineeringSource,
  type ReportType,
} from "./app/projectTypes";
import { parseLocation, sections, type HomeView } from "./app/navigation";
import { useNavigation } from "./app/useNavigation";
import { createWorkspace } from "./features/wind-workspace/model";
import type { WorkspaceState } from "./features/wind-workspace/model";
import {
  loadWorkspaceCache,
  restoreCachedRuns,
  saveWorkspaceCache,
} from "./features/wind-workspace/cache";

const MesoscaleWorkspace = lazy(
  () => import("./features/wind-workspace/MesoscaleWorkspace"),
);
const SavedRunPreview = lazy(
  () => import("./features/wind-workspace/SavedRunPreview"),
);
const AnalysisWorkspace = lazy(
  () => import("./features/wind-workspace/AnalysisWorkspace"),
);
const ResultsWorkspace = lazy(() =>
  import("./features/wind-workspace/ResultsWorkspace").then(
    ({ ResultsWorkspace }) => ({ default: ResultsWorkspace }),
  ),
);
const ReportOutline = lazy(() =>
  import("./features/wind-workspace/ResultsWorkspace").then(
    ({ ReportOutline }) => ({ default: ReportOutline }),
  ),
);
const StandardsLibrary = lazy(() =>
  import("./features/wind-workspace/StandardsLibrary").then(
    ({ StandardsLibrary }) => ({ default: StandardsLibrary }),
  ),
);
const ReviewWorkspace = lazy(() =>
  import("./features/wind-workspace/StandardsLibrary").then(
    ({ ReviewWorkspace }) => ({ default: ReviewWorkspace }),
  ),
);

type Project = ArchivedProject & {
  engineeringSource?: EngineeringSource;
};

function workspaceKeyFor(id?: string): number {
  if (!id) return -2;
  if (/^\d+$/.test(id)) {
    const parsed = Number(id);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 1) + 1_000_000;
}

function engineeringWorkspaceFor(
  project: Project | undefined,
  workspaces: Record<number, WorkspaceState>,
  draftSource: EngineeringSource = "feasibility",
) {
  const key = workspaceKeyFor(project?.id);
  const feasibility = project ? key : -2;
  const initial = project ? -key - 10 : -3;
  const preferred = project ? project.engineeringSource : draftSource;
  if (
    workspaces[initial] &&
    (!workspaces[feasibility] || preferred === "initial")
  ) {
    return initial;
  }
  return feasibility;
}

function LoadingWorkspace() {
  return (
    <div className="workspace-loading" role="status">
      正在加载工作区…
    </div>
  );
}
export default function App() {
  const location = parseLocation(window.location.search);
  return location.kind === "snapshot" ? (
    <Suspense fallback={<LoadingWorkspace />}>
      <SavedRunPreview
        runId={location.runId}
        correlationId={location.correlationId}
        initialView={location.initialView}
      />
    </Suspense>
  ) : (
    <WorkspaceApp />
  );
}
function WorkspaceApp() {
  const shellRef = useRef<HTMLDivElement>(null);

  const {
    navigation: { page, homeView, project: selected, viewHistory },
    current: navigationRef,
    navigate,
  } = useNavigation();
  const setHomeView = useCallback(
    (homeView: HomeView) => navigate({ homeView }),
    [navigate],
  );
  const [profileOpen, setProfileOpen] = useState(false);
  const openProfile = useCallback(() => setProfileOpen(true), []);
  const closeProfile = useCallback(() => setProfileOpen(false), []);
  const [profile, setProfile] = useState(loadProfile);
  const [chartReading, setChartReading] = useState(loadReadingSettings);
  const [theme, setTheme] = useState<ThemeId>(loadTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(themeKey, theme);
    } catch {
      /* Ignore storage access issues */
    }
  }, [theme]);

  const [draftReportType, setDraftReportType] = useState<ReportType>();
  const [draftEngineeringSource, setDraftEngineeringSource] =
    useState<EngineeringSource>("feasibility");

  useEffect(() => {
    let frame = 0;
    const syncScroll = () => {
      frame = 0;
      const shell = shellRef.current;
      if (!shell) return;
      const y = window.scrollY;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const progress = max > 24 ? Math.min(1, Math.max(0, y / max)) : 0;
      shell.style.setProperty("--scroll-progress", progress.toFixed(4));
      shell.dataset.scrolled = y > 10 ? "true" : "false";
      shell.dataset.scrollTop = y > 240 ? "true" : "false";
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(syncScroll);
    };
    syncScroll();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [page]);

  const [galleryJobId, setGalleryJobId] = useState<string>();
  const [galleryTarget, setGalleryTarget] = useState<GalleryTarget>();

  const [projects, setProjects] = useState<Project[]>([]);

  const [reportHistory, setReportHistory] = useState<ReportHistoryItem[]>([]);
  const [reportHistoryTotal, setReportHistoryTotal] = useState(0);
  const [reportCount, setReportCount] = useState(0);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const archiveRequest = useRef(0);
  const historyRequest = useRef(0);
  const historyFilter = useRef<{ q?: string; type?: string }>(undefined);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [modal, setModal] = useState(false);
  const [deleteCandidates, setDeleteCandidates] = useState<ArchivedProject[]>(
    [],
  );
  const [notice, setNotice] = useState("");
  const saveProfile = useCallback(
    (next: Profile, reading: ReadingSettings, nextTheme: ThemeId) => {
      localStorage.setItem(readingKey, JSON.stringify(reading));
      setChartReading(reading);
      setTheme(nextTheme);
      setProfile(next);
      closeProfile();
      setNotice("设置已保存");
    },
    [closeProfile],
  );

  const [workspaces, setWorkspaces] =
    useState<Record<number, WorkspaceState>>(loadWorkspaceCache);
  const deletedProjects = useRef(new Set<string>());

  const refreshArchive = useCallback(async () => {
    const request = ++archiveRequest.current;
    const countRequest = listReportHistory({ limit: 1 }).catch(() => undefined);
    try {
      const remote = await listArchivedProjects({ status: "all" });
      if (request !== archiveRequest.current) return;
      setProjects((previous) => {
        const engMap = new Map(
          previous.map((item) => [item.id, item.engineeringSource]),
        );
        return remote.map((item) => ({
          ...item,
          type: reportTypeFor(item.type),
          engineeringSource: engMap.get(item.id),
        }));
      });
      const currentSelected = navigationRef.current.project;
      if (!remote.some((item) => item.id === currentSelected)) {
        const firstActive = remote.find((item) => item.status === "active");
        navigate({ project: firstActive?.id ?? remote[0]?.id ?? "" }, true);
      } else {
        navigate({ project: currentSelected }, true);
      }
    } catch {
      /* Offline or backend starting; keep existing UI state */
    } finally {
      if (request === archiveRequest.current) setProjectsLoaded(true);
      const count = await countRequest;
      if (count && request === archiveRequest.current)
        setReportCount(count.total);
    }
  }, [navigate, navigationRef]);

  const refreshHistory = useCallback(
    async (params?: { q?: string; type?: string }) => {
      const request = ++historyRequest.current;
      historyFilter.current = params;
      setHistoryLoading(true);
      try {
        const res = await listReportHistory({ ...params, limit: 100 });
        if (request !== historyRequest.current) return;
        setReportHistory(res.items);
        setReportHistoryTotal(res.total);
      } catch {
        /* Ignore transient error */
      } finally {
        if (request === historyRequest.current) setHistoryLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    void migrateLegacyProjects().then(() => {
      if (active) void refreshArchive();
    });
    return () => {
      active = false;
    };
  }, [refreshArchive]);

  useEffect(() => {
    try {
      localStorage.setItem("aeolus.selected.v1", selected);
    } catch {
      /* Configuration can still be exported. */
    }
  }, [selected]);

  const current = projects.find((project) => project.id === selected);
  const reportType = current ? reportTypeFor(current.type) : draftReportType;
  const workspaceId = engineeringWorkspaceFor(
    current,
    workspaces,
    draftEngineeringSource,
  );
  const currentKey = workspaceKeyFor(current?.id);
  const feasibilityWorkspaceId = current ? currentKey : -2;
  const initialWorkspaceId = current ? -currentKey - 10 : -3;
  const hasBothEngineeringHistories =
    !!workspaces[feasibilityWorkspaceId] && !!workspaces[initialWorkspaceId];
  const workspace = useMemo(
    () => workspaces[workspaceId] ?? createWorkspace(),
    [workspaces, workspaceId],
  );
  const updateWorkspace = useCallback(
    (update: (s: WorkspaceState) => WorkspaceState) =>
      setWorkspaces((currentWs) =>
        deletedProjects.current.has(selected)
          ? currentWs
          : {
              ...currentWs,
              [workspaceId]: update(
                currentWs[workspaceId] ?? createWorkspace(),
              ),
            },
      ),
    [selected, workspaceId],
  );
  const [health, setHealth] = useState("连接检查中");
  useEffect(() => {
    let active = true;
    void restoreCachedRuns().then((restored) => {
      if (active)
        setWorkspaces((current) => {
          const next = { ...current };
          for (const [id, runs] of Object.entries(restored)) {
            const index = Number(id);
            if (!next[index]) continue;
            next[index] = {
              ...next[index],
              ...runs,
              analysisRuns: {
                ...runs.analysisRuns,
                ...next[index].analysisRuns,
              },
              longTermRuns: {
                ...runs.longTermRuns,
                ...next[index].longTermRuns,
              },
              correlationJobs: next[index].correlationJobs.map((job) => ({
                ...job,
                runs:
                  job.runs ??
                  runs.correlationJobs?.find((r) => r.id === job.id)?.runs,
              })),
              toolRuns: [
                ...new Map(
                  [...(runs.toolRuns ?? []), ...next[index].toolRuns].map(
                    (r) => [r.id, r],
                  ),
                ).values(),
              ],
            };
          }
          return next;
        });
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    try {
      saveWorkspaceCache(workspaces);
    } catch {
      const timer = window.setTimeout(
        () =>
          setNotice(
            "浏览器配置保存空间不足，请导出分析配置。计算数据和快照仍保留在本机服务。",
          ),
        0,
      );
      return () => window.clearTimeout(timer);
    }
  }, [workspaces]);
  useEffect(() => {
    const c = new AbortController();
    getHealth(c.signal)
      .then(() => setHealth("分析服务已连接"))
      .catch(() => setHealth("分析服务未连接"));
    return () => c.abort();
  }, []);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(id);
  }, [notice]);
  async function confirmDeleteProject(targets: ArchivedProject[]) {
    const responses = await Promise.allSettled(
      targets.map((item) => deleteArchivedProject(item.id)),
    );
    const removed = targets.filter(
      (_, index) => responses[index].status === "fulfilled",
    );
    const failed = targets.filter(
      (_, index) => responses[index].status === "rejected",
    );
    if (removed.length) {
      const keys = removed.map(({ id }) => {
        deletedProjects.current.add(id);
        const key = workspaceKeyFor(id);
        try {
          localStorage.removeItem("aeolus.assessment.v1." + key);
        } catch {
          /* Ignore storage error */
        }
        return key;
      });
      setWorkspaces((previous) => {
        const next = { ...previous };
        for (const key of keys) {
          delete next[key];
          delete next[-key - 10];
        }
        return next;
      });
      await refreshArchive();
    }
    if (failed.length) {
      setDeleteCandidates(failed);
      const rejection = responses.find(
        (response) => response.status === "rejected",
      );
      if (!removed.length && rejection?.reason instanceof Error) {
        throw rejection.reason;
      }
      throw new Error(
        `已删除 ${removed.length} 个项目，${failed.length} 个项目删除失败，可重试。`,
      );
    }
    setNotice(
      targets.length === 1
        ? "已删除项目「" + targets[0].name + "」"
        : `已批量删除 ${targets.length} 个项目`,
    );
  }

  async function batchRestoreProjects(targets: ArchivedProject[]) {
    if (targets.length === 0) return;
    try {
      await Promise.all(
        targets.map((item) =>
          updateArchivedProject(item.id, { status: "active" }),
        ),
      );
      await refreshArchive();
      setNotice(`已将 ${targets.length} 个项目恢复为进行中`);
    } catch (cause) {
      setNotice((cause as Error).message || "批量恢复失败，请重试。");
    }
  }

  async function deleteHistoryItem(item: ReportHistoryItem) {
    try {
      await deleteReportHistoryItem(item.id);
      setReportHistory((previous) =>
        previous.filter((entry) => entry.id !== item.id),
      );
      setReportHistoryTotal((previous) => Math.max(0, previous - 1));
      setReportCount((previous) => Math.max(0, previous - 1));
      void refreshHistory(historyFilter.current);
      setNotice("已删除报告记录「" + item.filename + "」");
    } catch (cause) {
      setNotice((cause as Error).message || "删除报告记录失败，请重试。");
    }
  }

  const archiveProject = useCallback(
    async (project: Project) => {
      try {
        await updateArchivedProject(project.id, { status: "archived" });
        await refreshArchive();
        setNotice("已归档「" + project.name + "」");
      } catch (cause) {
        setNotice((cause as Error).message || "归档失败，请重试。");
      }
    },
    [refreshArchive],
  );

  async function restoreProject(project: Project) {
    try {
      await updateArchivedProject(project.id, { status: "active" });
      await refreshArchive();
      setNotice("已将「" + project.name + "」恢复为进行中");
    } catch (cause) {
      setNotice((cause as Error).message || "恢复失败，请重试。");
    }
  }

  async function switchProjectType(project: Project, nextType: string) {
    try {
      await updateArchivedProject(project.id, { type: nextType });
      await refreshArchive();
      setNotice(`已切换为「${nextType}」`);
    } catch (cause) {
      setNotice((cause as Error).message || "切换类型失败。");
    }
  }

  const go = useCallback(
    (page: number, target?: string | GalleryTarget, viewHistory = false) => {
      setGalleryJobId(typeof target === "string" ? target : undefined);
      setGalleryTarget(typeof target === "string" ? undefined : target);
      navigate({ page, viewHistory });
      if (page === 0) void refreshArchive();
    },
    [navigate, refreshArchive],
  );

  const selectProject = useCallback(
    (project: string, targetPage?: number) => {
      setGalleryJobId(undefined);
      setGalleryTarget(undefined);
      navigate({
        project,
        page: targetPage ?? navigationRef.current.page,
        viewHistory: false,
      });
      void updateArchivedProject(project, { touch_active: true })
        .then(refreshArchive)
        .catch(() => undefined);
    },
    [navigate, navigationRef, refreshArchive],
  );

  const archiveCurrentProject = useCallback(() => {
    if (current) void archiveProject(current);
  }, [archiveProject, current]);

  const openProject = useCallback(
    (project: ArchivedProject, targetPage: number) => {
      selectProject(project.id, targetPage);
    },
    [selectProject],
  );

  function openProjectById(projectId: string, targetPage: number) {
    if (projects.some((item) => item.id === projectId)) {
      selectProject(projectId, targetPage);
      return;
    }
    navigate({ project: projectId, page: targetPage, viewHistory: false });
  }

  useEffect(() => {
    const clearGalleryTarget = () => {
      setGalleryJobId(undefined);
      setGalleryTarget(undefined);
    };
    window.addEventListener("popstate", clearGalleryTarget);
    return () => window.removeEventListener("popstate", clearGalleryTarget);
  }, []);

  const openCreateProject = useCallback(() => setModal(true), []);
  const closeCreate = useCallback(() => setModal(false), []);
  const closeDelete = useCallback(() => setDeleteCandidates([]), []);
  async function finishCreateProject(created: ArchivedProject) {
    await refreshArchive();
    navigate({ project: created.id, homeView: "active", viewHistory: false });
    closeCreate();
    setNotice("项目已创建");
  }
  return (
    <ChartPaletteContext.Provider value={chartReading.colors}>
      <div className="app-shell" ref={shellRef}>
        <Sidebar
          {...{
            page,
            go,
            profile,
            openProfile,
            reportType,
            health,
          }}
        />
        <main>
          <Topbar
            {...{ page, go, profile, openProfile, current, selected, projects }}
            onProjectChange={selectProject}
          />
          <div className="content">
            {(page === 0 || page === 5) && (
              <div className="page-heading ww-page-enter" key={page}>
                <div>
                  <h1>{sections[page]}</h1>
                </div>
                <div className="heading-actions">
                  {page === 0 && (
                    <button className="primary" onClick={openCreateProject}>
                      <Icon name="plus" size={16} />
                      新建项目
                    </button>
                  )}
                </div>
              </div>
            )}
            <Suspense fallback={<LoadingWorkspace />}>
              {page === 0 ? (
                <ProjectArchiveCenter
                  homeView={homeView}
                  onChangeHomeView={setHomeView}
                  projects={projects}
                  selectedId={selected}
                  reportHistory={reportHistory}
                  reportHistoryTotal={reportHistoryTotal}
                  reportCount={reportCount}
                  historyLoading={historyLoading}
                  reportTypes={reportTypes}
                  onOpenProject={openProject}
                  onOpenProjectById={openProjectById}
                  onArchiveProject={(p) => void archiveProject(p)}
                  onRestoreProject={(p) => void restoreProject(p)}
                  onBatchRestoreProjects={(list) =>
                    void batchRestoreProjects(list)
                  }
                  onSwitchType={(p, nextType) =>
                    void switchProjectType(p, nextType)
                  }
                  onRequestDelete={(p) => setDeleteCandidates([p])}
                  onRequestBatchDelete={(list) => setDeleteCandidates(list)}
                  onDeleteHistoryItem={(item) => void deleteHistoryItem(item)}
                  onCreateProject={openCreateProject}
                  onNotice={setNotice}
                  onRefreshHistory={refreshHistory}
                />
              ) : page === 5 ? (
                <StandardsLibrary />
              ) : !projectsLoaded && selected ? (
                <LoadingWorkspace />
              ) : (
                <>
                  {!current && (
                    <fieldset className="ww-panel ww-report-type-picker">
                      <legend>临时工作区类型</legend>
                      <div className="ww-report-actions">
                        {reportTypes.map((choice) => (
                          <label key={choice}>
                            <input
                              type="radio"
                              name="workspace-report-type"
                              checked={reportType === choice}
                              onChange={() => setDraftReportType(choice)}
                            />
                            {choice}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {reportType === engineeringReport &&
                    hasBothEngineeringHistories && (
                      <div className="ww-panel ww-report-type-picker">
                        <label className="field">
                          历史资料来源
                          <select
                            value={
                              workspaceId === initialWorkspaceId
                                ? "initial"
                                : "feasibility"
                            }
                            onChange={(event) => {
                              const engineeringSource =
                                event.target.value === "initial"
                                  ? "initial"
                                  : "feasibility";
                              if (current) {
                                setProjects((previous) =>
                                  previous.map((project) =>
                                    project.id === current.id
                                      ? { ...project, engineeringSource }
                                      : project,
                                  ),
                                );
                              } else {
                                setDraftEngineeringSource(engineeringSource);
                              }
                              setGalleryJobId(undefined);
                              setGalleryTarget(undefined);
                            }}
                          >
                            <option value="feasibility">原可研资料</option>
                            <option value="initial">原初设资料</option>
                          </select>
                        </label>
                      </div>
                    )}
                  {reportType === "风资源评估" &&
                    current?.assessment_source === "mast" && (
                      <section
                        className="ww-panel"
                        aria-labelledby="mast-assessment-title"
                      >
                        <h2 id="mast-assessment-title">实际测风塔评估</h2>
                        <p className="ww-inline-note">
                          测风塔评估工作区已预留，分析配置与算法待接入。
                        </p>
                      </section>
                    )}
                  {reportType === "风资源评估" &&
                    current?.assessment_source !== "mast" &&
                    page <= 3 && (
                      <MesoscaleWorkspace
                        key={current?.id ?? "draft"}
                        workspaceId={current ? currentKey : -4}
                        projectId={current?.id}
                        isArchived={current?.status === "archived"}
                        project={current?.name ?? "风资源评估"}
                        region={current?.region ?? ""}
                        page={page}
                        onNavigate={go}
                        onProjectChanged={refreshArchive}
                        onArchiveProject={
                          current ? archiveCurrentProject : undefined
                        }
                        viewHistory={viewHistory}
                      />
                    )}
                  <RoseStyleContext.Provider value={chartReading.roseStyle}>
                    {reportType &&
                      reportType !== "风资源评估" &&
                      page === 1 && (
                        <AnalysisWorkspace
                          onReport={() => go(3)}
                          key={workspaceId}
                          projectName={current?.name ?? reportType + "工作区"}
                          state={workspace}
                          onChange={updateWorkspace}
                          onNotice={setNotice}
                          onOpenGallery={(target) => go(2, target)}
                        />
                      )}
                    {reportType &&
                      reportType !== "风资源评估" &&
                      page === 2 && (
                        <ResultsWorkspace
                          key={workspaceId}
                          projectId={workspaceId}
                          concurrentJobId={galleryJobId}
                          galleryTarget={galleryTarget}
                          reading={chartReading}
                          state={workspace}
                          onChange={updateWorkspace}
                          onNotice={setNotice}
                          onConfigure={(tab) => {
                            updateWorkspace((current) => ({
                              ...current,
                              activeTab: tab,
                            }));
                            go(1);
                          }}
                        />
                      )}
                  </RoseStyleContext.Provider>
                  {reportType && reportType !== "风资源评估" && page === 3 && (
                    <ReportOutline
                      key={workspaceId}
                      state={workspace}
                      projectName={current?.name ?? reportType + "工作区"}
                      onChange={updateWorkspace}
                      onOpenGallery={(target) => go(2, target)}
                      onAnalyze={() => {
                        updateWorkspace((current) => ({
                          ...current,
                          activeTab: "analysis",
                        }));
                        go(1);
                      }}
                    />
                  )}
                  {reportType && reportType !== "风资源评估" && page === 4 && (
                    <ReviewWorkspace
                      onChange={updateWorkspace}
                      state={workspace}
                      onOpenGallery={(target) => go(2, target)}
                      onConfigure={(tab) => {
                        updateWorkspace((current) => ({
                          ...current,
                          activeTab: tab,
                        }));
                        go(1);
                      }}
                    />
                  )}
                  {reportType === "风资源评估" && page === 4 && (
                    <section className="ww-panel">
                      <p>资源评估的资料检查集中在分析配置。</p>
                      <button className="ww-button" onClick={() => go(1)}>
                        前往分析配置
                      </button>
                    </section>
                  )}
                </>
              )}
            </Suspense>
          </div>
        </main>
        {notice && (
          <div className="toast" role="status">
            {notice}
          </div>
        )}
        {profileOpen && (
          <ProfileDialog
            profile={profile}
            reading={chartReading}
            theme={theme}
            onDismiss={closeProfile}
            onSave={saveProfile}
          />
        )}
        {deleteCandidates.length > 0 && (
          <DeleteProjectDialog
            deleteCandidates={deleteCandidates}
            onDismiss={closeDelete}
            onDelete={confirmDeleteProject}
          />
        )}
        {modal && (
          <CreateProjectDialog
            onCreated={finishCreateProject}
            onDismiss={closeCreate}
            setNotice={setNotice}
          />
        )}
        <button
          type="button"
          className="scroll-top-btn"
          aria-label="返回顶部"
          title="返回顶部"
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
        >
          <svg viewBox="0 0 40 40" aria-hidden="true">
            <circle className="scroll-top-track" cx="20" cy="20" r="18" />
            <circle className="scroll-top-ring" cx="20" cy="20" r="18" />
            <path
              className="scroll-top-arrow"
              d="M20 26V14M14.5 19.5 20 14l5.5 5.5"
            />
          </svg>
        </button>
      </div>
    </ChartPaletteContext.Provider>
  );
}
