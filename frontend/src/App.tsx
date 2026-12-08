import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getHealth } from "./api";
import MesoscaleWorkspace from "./features/wind-workspace/MesoscaleWorkspace";
import { loadAssessmentHistory } from "./features/wind-workspace/assessmentHistory";
import ProjectArchiveCenter, {
  type HomeView,
} from "./features/wind-workspace/ProjectArchiveCenter";
import {
  createArchivedProject,
  deleteArchivedProject,
  deleteReportHistoryItem,
  listArchivedProjects,
  listReportHistory,
  syncLegacyProjects,
  updateArchivedProject,
  type ArchivedProject,
  type ReportHistoryItem,
} from "./features/wind-workspace/projectArchiveApi";
import SavedRunPreview from "./features/wind-workspace/SavedRunPreview";
import AnalysisWorkspace from "./features/wind-workspace/AnalysisWorkspace";
import {
  ResultsWorkspace,
  ReportOutline,
} from "./features/wind-workspace/ResultsWorkspace";
import type { GalleryTarget } from "./features/wind-workspace/ResultsWorkspace";
import {
  StandardsLibrary,
  ReviewWorkspace,
} from "./features/wind-workspace/StandardsLibrary";
import { createWorkspace } from "./features/wind-workspace/model";
import type { WorkspaceState } from "./features/wind-workspace/model";
import {
  loadWorkspaceCache,
  restoreCachedRuns,
  saveWorkspaceCache,
} from "./features/wind-workspace/cache";

const sections = [
  "项目管理中心",
  "分析配置",
  "图表可视化中心",
  "报告导出",
  "自动审查中心",
  "规范库",
];
const icons = ["grid", "sliders", "chart", "file", "shield", "book"];
const engineeringReport = "可研 / 初设";
const reportTypes = [engineeringReport, "风资源评估"] as const;
type ReportType = (typeof reportTypes)[number];
type EngineeringSource = "feasibility" | "initial";
type AssessmentSource = "mesoscale" | "mast";

function reportTypeFor(value?: string): ReportType {
  return value === "风资源评估" ? value : engineeringReport;
}

type LegacyBrowserProject = {
  id: number;
  name: string;
  region: string;
  type: string;
  demo?: boolean;
  engineeringSource?: EngineeringSource;
  assessmentSource?: AssessmentSource;
};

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
const profileKey = "aeolus.profile.v1";
const avatarKey = "aeolus.profile.avatar";
const themeKey = "aeolus.theme.v1";
type ThemeId = "fir" | "ocean" | "workbench" | "slate";
const themeOptions: { id: ThemeId; label: string; swatch: string }[] = [
  { id: "fir", label: "浅杉绿", swatch: "#2f8556" },
  { id: "ocean", label: "海盐蓝", swatch: "#2b7a9e" },
  { id: "workbench", label: "松烟青", swatch: "#14665d" },
  { id: "slate", label: "星墨灰", swatch: "#1e293b" },
];
function loadTheme(): ThemeId {
  try {
    const saved = localStorage.getItem(themeKey);
    if (
      saved === "fir" ||
      saved === "ocean" ||
      saved === "workbench" ||
      saved === "slate"
    ) {
      return saved;
    }
  } catch {
    /* Ignore storage access issues */
  }
  return "workbench";
}
type Profile = { nickname: string; avatar: string };
const defaultProfile: Profile = { nickname: "HHK", avatar: "" };

function loadProfile(): Profile {
  try {
    const saved = JSON.parse(
      localStorage.getItem(profileKey) ?? "null",
    ) as Partial<Profile> | null;
    return {
      nickname:
        (typeof saved?.nickname === "string" && saved.nickname.trim()) ||
        defaultProfile.nickname,
      avatar:
        typeof saved?.avatar === "string"
          ? saved.avatar
          : (localStorage.getItem(avatarKey) ?? ""),
    };
  } catch {
    return defaultProfile;
  }
}

function profileInitials(nickname: string) {
  return /^[a-z0-9]{1,3}$/i.test(nickname)
    ? nickname
    : Array.from(nickname).slice(0, 2).join("");
}
const avatarFileTypes = ["image/jpeg", "image/png", "image/webp"];

async function avatarThumbnail(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法处理这张图片。");
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return canvas.toDataURL("image/webp", 0.9);
  } finally {
    bitmap.close();
  }
}

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="2" />
        <rect x="14" y="3" width="7" height="7" rx="2" />
        <rect x="3" y="14" width="7" height="7" rx="2" />
        <rect x="14" y="14" width="7" height="7" rx="2" />
      </>
    ),
    sliders: (
      <>
        <path d="M6 3v18M18 3v18M12 3v18" />
        <path d="M3 8h6M9 16h6M15 10h6" />
      </>
    ),
    chart: (
      <>
        <path d="M3 3v18h18M7 16l4-6 4 3 6-9" />
      </>
    ),
    file: (
      <>
        <path d="M14 3H5v18h14V8zM14 3v6h5M8 13h8M8 17h6" />
      </>
    ),
    shield: (
      <>
        <path d="M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6zM8 12l3 3 5-6" />
      </>
    ),
    book: (
      <>
        <path d="M12 5v16M12 5C8 2 3 4 3 4v15s5-2 9 2c4-4 9-2 9-2V4s-5-2-9 1z" />
      </>
    ),
    wind: (
      <>
        <path d="M3 8h13a3 3 0 1 0-3-3M3 12h17a2 2 0 1 1-2 2M3 16h7a3 3 0 1 1-3 3" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    search: (
      <>
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 5 5" />
      </>
    ),
    arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] || paths.grid}
    </svg>
  );
}
export default function App() {
  const query = new URLSearchParams(window.location.search);
  return query.has("run") ? (
    <SavedRunPreview
      runId={query.get("run") ?? ""}
      correlationId={query.get("correlation") ?? ""}
      initialView={query.get("view") ?? "monthly"}
    />
  ) : (
    <WorkspaceApp />
  );
}

function WorkspaceApp() {
  const shellRef = useRef<HTMLDivElement>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const profileDialog = useRef<HTMLDialogElement>(null);
  const avatarRequest = useRef(0);
  const [profile, setProfile] = useState(loadProfile);
  const [theme, setTheme] = useState<ThemeId>(loadTheme);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(themeKey, theme);
    } catch {
      /* Ignore storage access issues */
    }
  }, [theme]);
  const [draftProfile, setDraftProfile] = useState(defaultProfile);
  const [profileError, setProfileError] = useState("");
  const [profileBusy, setProfileBusy] = useState(false);
  const [draftReportType, setDraftReportType] = useState<ReportType>();
  const [draftEngineeringSource, setDraftEngineeringSource] =
    useState<EngineeringSource>("feasibility");
  const [page, setPage] = useState(0);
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
  const [viewHistory, setViewHistory] = useState(false);
  const [galleryJobId, setGalleryJobId] = useState<string>();
  const [galleryTarget, setGalleryTarget] = useState<GalleryTarget>();
  const [homeView, setHomeView] = useState<HomeView>("active");
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelected] = useState(() => {
    return localStorage.getItem("aeolus.selected.v1") ?? "";
  });
  const [reportHistory, setReportHistory] = useState<ReportHistoryItem[]>([]);
  const [reportHistoryTotal, setReportHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);

  const [workspaces, setWorkspaces] =
    useState<Record<number, WorkspaceState>>(loadWorkspaceCache);
  const deletedProjects = useRef(new Set<string>());

  const refreshArchive = useCallback(async () => {
    try {
      const [remote, history] = await Promise.all([
        listArchivedProjects({ status: "all" }),
        listReportHistory({ limit: 100 }),
      ]);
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
      setSelected((currentSelected) => {
        if (remote.some((item) => item.id === currentSelected)) {
          return currentSelected;
        }
        const firstActive = remote.find((item) => item.status === "active");
        return firstActive?.id ?? remote[0]?.id ?? "";
      });
      setReportHistory(history.items);
      setReportHistoryTotal(history.total);
    } catch {
      /* Offline or backend starting; keep existing UI state */
    }
  }, []);

  const refreshHistory = useCallback(
    async (params?: { q?: string; type?: string }) => {
      setHistoryLoading(true);
      try {
        const res = await listReportHistory({ ...params, limit: 100 });
        setReportHistory(res.items);
        setReportHistoryTotal(res.total);
      } catch {
        /* Ignore transient error */
      } finally {
        setHistoryLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    async function bootstrapArchive() {
      const cachedWorkspaces = loadWorkspaceCache();
      let legacyList: LegacyBrowserProject[] = [];
      try {
        const saved = JSON.parse(
          localStorage.getItem("aeolus.projects.v1") ?? "null",
        );
        if (
          Array.isArray(saved) &&
          saved.every(
            (p) =>
              typeof p?.name === "string" &&
              typeof p.region === "string" &&
              typeof p.type === "string",
          )
        ) {
          legacyList = saved
            .map((p, index): LegacyBrowserProject => ({
              ...p,
              id: Number.isSafeInteger(p.id) ? p.id : index,
              type: reportTypeFor(p.type),
              assessmentSource:
                p.assessmentSource === "mast" ? "mast" : "mesoscale",
              engineeringSource:
                p.engineeringSource === "initial" || p.type === "初设"
                  ? "initial"
                  : "feasibility",
            }))
            .filter((p) => {
              if (!p.demo) return true;
              const assessment = loadAssessmentHistory(p.id);
              return !!(
                assessment.files.length ||
                assessment.runId ||
                assessment.reports.length ||
                cachedWorkspaces[p.id]?.files.length ||
                cachedWorkspaces[-p.id - 10]?.files.length
              );
            });
        }
      } catch {
        /* Ignore corrupt localStorage */
      }

      if (legacyList.length > 0) {
        try {
          const migrationPayload = legacyList.map((p) => {
            const assessment = loadAssessmentHistory(p.id);
            const latest = assessment.reports[0];
            const engFiles = [
              cachedWorkspaces[p.id],
              cachedWorkspaces[-p.id - 10],
            ].flatMap(
              (ws) =>
                ws?.files.flatMap((file) =>
                  file.server
                    ? [{ id: file.server.id, name: file.file.name }]
                    : [],
                ) ?? [],
            );
            return {
              id: String(p.id),
              name: p.name,
              type: p.type,
              assessment_source:
                p.type === "风资源评估"
                  ? (p.assessmentSource ?? "mesoscale")
                  : undefined,
              region: p.region,
              status: "active" as const,
              files: assessment.slots,
              engineering_files: engFiles,
              latest_report_id:
                latest?.id && /^[0-9a-f]{32}$/.test(latest.id)
                  ? latest.id
                  : undefined,
              latest_report_filename: latest?.name,
            };
          });
          await syncLegacyProjects(migrationPayload);
          try {
            localStorage.removeItem("aeolus.projects.v1");
          } catch {
            /* Ignore */
          }
        } catch {
          /* Ignore if backend unavailable */
        }
      }

      if (!active) return;
      await refreshArchive();
    }
    void bootstrapArchive();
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
  const workspace = workspaces[workspaceId] ?? createWorkspace();
  const updateWorkspace = (update: (s: WorkspaceState) => WorkspaceState) =>
    setWorkspaces((currentWs) =>
      deletedProjects.current.has(selected)
        ? currentWs
        : {
            ...currentWs,
            [workspaceId]: update(currentWs[workspaceId] ?? createWorkspace()),
          },
    );
  const [modal, setModal] = useState(false);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleteCandidates, setDeleteCandidates] = useState<Project[]>([]);
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [type, setType] = useState<ReportType>(engineeringReport);
  const [assessmentSource, setAssessmentSource] =
    useState<AssessmentSource>("mesoscale");
  const [notice, setNotice] = useState("");
  function openProfile() {
    setDraftProfile(profile);
    setProfileError("");
    profileDialog.current?.showModal();
  }
  async function chooseAvatar(file: File) {
    const request = ++avatarRequest.current;
    if (!avatarFileTypes.includes(file.type)) {
      setProfileError("请选择 JPG、PNG 或 WebP 图片。");
      return;
    }
    setProfileBusy(true);
    setProfileError("");
    try {
      const image = await avatarThumbnail(file);
      if (request === avatarRequest.current)
        setDraftProfile((current) => ({ ...current, avatar: image }));
    } catch {
      if (request === avatarRequest.current)
        setProfileError("这张图片无法读取，请换一张重试。");
    } finally {
      if (request === avatarRequest.current) setProfileBusy(false);
    }
  }
  function saveProfile() {
    const nickname = draftProfile.nickname.trim();
    if (!nickname) {
      setProfileError("请填写昵称。");
      return;
    }
    const next = { ...draftProfile, nickname };
    try {
      localStorage.setItem(profileKey, JSON.stringify(next));
    } catch {
      setProfileError("浏览器暂时无法保存个人信息，请重试。");
      return;
    }
    setProfile(next);
    profileDialog.current?.close();
    setNotice("个人信息已保存到当前浏览器。");
  }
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
  useEffect(() => {
    if (!modal) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModal(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [modal]);
  useEffect(() => {
    if (deleteCandidates.length > 0 && !deleteDialog.current?.open) {
      setDeleteError("");
      deleteDialog.current?.showModal();
    }
  }, [deleteCandidates]);

  async function confirmDeleteProject() {
    if (deleteCandidates.length === 0 || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      const targets = [...deleteCandidates];
      await Promise.all(targets.map((item) => deleteArchivedProject(item.id)));
      setWorkspaces((previous) => {
        const next = { ...previous };
        for (const target of targets) {
          deletedProjects.current.add(target.id);
          const key = workspaceKeyFor(target.id);
          delete next[key];
          delete next[-key - 10];
          try {
            localStorage.removeItem("aeolus.assessment.v1." + key);
          } catch {
            /* Ignore storage error */
          }
        }
        return next;
      });
      deleteDialog.current?.close();
      setDeleteCandidates([]);
      await refreshArchive();
      setNotice(
        targets.length === 1
          ? "已删除项目「" + targets[0].name + "」"
          : `已批量删除 ${targets.length} 个项目`,
      );
    } catch (cause) {
      setDeleteError((cause as Error).message || "删除失败，请重试。");
    } finally {
      setDeleteBusy(false);
    }
  }

  async function batchRestoreProjects(targets: Project[]) {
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
      setNotice("已删除报告记录「" + item.filename + "」");
    } catch (cause) {
      setNotice((cause as Error).message || "删除报告记录失败，请重试。");
    }
  }

  async function archiveProject(project: Project) {
    try {
      await updateArchivedProject(project.id, { status: "archived" });
      await refreshArchive();
      setNotice("已将「" + project.name + "」归档至历史项目");
    } catch (cause) {
      setNotice((cause as Error).message || "归档失败，请重试。");
    }
  }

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

  const go = (i: number, target?: string | GalleryTarget, history = false) => {
    if (typeof target === "string") {
      setGalleryJobId(target);
      setGalleryTarget(undefined);
    } else {
      setGalleryJobId(undefined);
      setGalleryTarget(target);
    }
    setPage(i);
    setViewHistory(history);
    if (i === 0) void refreshArchive();
  };

  function openProject(project: Project, targetPage: number, history = false) {
    setSelected(project.id);
    go(targetPage, undefined, history);
    void updateArchivedProject(project.id, { touch_active: true })
      .then(() => refreshArchive())
      .catch(() => undefined);
  }

  function openProjectById(projectId: string, targetPage: number) {
    const found = projects.find((item) => item.id === projectId);
    if (found) {
      openProject(found, targetPage);
      return;
    }
    setSelected(projectId);
    go(targetPage);
  }

  function openCreateProject() {
    setType("风资源评估");
    setAssessmentSource("mesoscale");
    setModal(true);
  }
  return (
    <div className="app-shell" ref={shellRef}>
      <aside className="sidebar">
        <a className="brand" href="#" onClick={() => go(0)}>
          <img className="brand-icon" src="/favicon.png" alt="" />
          <span>
            Aeolus<span className="brand-caption">风资源分析工作空间</span>
          </span>
        </a>
        <div className="workspace-label">
          工作空间 <span>⌘</span>
        </div>
        <nav aria-label="工作中心">
          {sections.map((s, i) => {
            if (i === 4 && reportType === "风资源评估") return null;
            return (
              <button
                key={s}
                className={`nav-item ${page === i ? "active" : ""}`}
                onClick={() => go(i)}
                aria-current={page === i ? "page" : undefined}
              >
                <Icon name={icons[i]} />
                {s}
                {page === i && <span className="nav-dot" />}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-footer">
          <details className="sidebar-appearance">
            <summary>
              <span>外观主题</span>
              <span className="appearance-current">
                {themeOptions.find((t) => t.id === theme)?.label}
              </span>
            </summary>
            <div
              className="appearance-swatches"
              role="group"
              aria-label="界面配色方案"
            >
              {themeOptions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`theme-chip ${theme === item.id ? "active" : ""}`}
                  onClick={() => setTheme(item.id)}
                  aria-pressed={theme === item.id}
                  title={`切换至${item.label}主题`}
                >
                  <i style={{ background: item.swatch }} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </details>
          <div className="sidebar-service">
            <span className="service">
              <i className={health === "分析服务已连接" ? "connected" : ""} />
              {health}
            </span>
          </div>
          <button
            className="profile profile-edit"
            type="button"
            onClick={openProfile}
            aria-label="编辑个人信息"
          >
            <span className="avatar">
              {profile.avatar ? (
                <img src={profile.avatar} alt="" />
              ) : (
                profileInitials(profile.nickname)
              )}
            </span>
            <span className="profile-copy">
              <strong>{profile.nickname}</strong>
              <small>工作空间设置</small>
            </span>
          </button>
        </div>
      </aside>
      <main>
        <header className="topbar">
          <div className="topbar-left">
            <span className="topbar-crumb">
              <button
                type="button"
                className="crumb-home"
                onClick={() => go(0)}
              >
                Aeolus Wra
              </button>
              {page !== 0 && page !== 5 && current && (
                <>
                  <span className="slash">/</span>
                  <span className="topbar-project-picker" title={current.name}>
                    <span className="topbar-project-sizer" aria-hidden="true">
                      {current.name}
                    </span>
                    <select
                      className="topbar-project-select"
                      aria-label="当前项目"
                      value={selected}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setSelected(nextId);
                        setViewHistory(false);
                        void updateArchivedProject(nextId, {
                          touch_active: true,
                        })
                          .then(() => refreshArchive())
                          .catch(() => undefined);
                      }}
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </span>
                </>
              )}
              <span className="slash">/</span> <strong>{sections[page]}</strong>
            </span>
          </div>
          <div className="topbar-right">
            <button
              type="button"
              className="topbar-avatar-btn"
              onClick={openProfile}
              aria-label="个人信息"
            >
              <span className="avatar mini">
                {profile.avatar ? (
                  <img src={profile.avatar} alt={profile.nickname} />
                ) : (
                  profileInitials(profile.nickname)
                )}
              </span>
            </button>
          </div>
          <span className="scroll-progress-bar" aria-hidden="true" />
        </header>
        <div className="content">
          {(page === 0 || page === 5) && (
            <div className="page-heading">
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
          {page === 0 ? (
            <ProjectArchiveCenter
              homeView={homeView}
              onChangeHomeView={setHomeView}
              projects={projects}
              selectedId={selected}
              reportHistory={reportHistory}
              reportHistoryTotal={reportHistoryTotal}
              historyLoading={historyLoading}
              reportTypes={reportTypes}
              onOpenProject={(p, targetPage) => openProject(p, targetPage)}
              onOpenProjectById={openProjectById}
              onArchiveProject={(p) => void archiveProject(p)}
              onRestoreProject={(p) => void restoreProject(p)}
              onBatchRestoreProjects={(list) => void batchRestoreProjects(list)}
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
                    onProjectChanged={() => void refreshArchive()}
                    onArchiveProject={
                      current ? () => void archiveProject(current) : undefined
                    }
                    viewHistory={viewHistory}
                  />
                )}
              {reportType && reportType !== "风资源评估" && page === 1 && (
                <AnalysisWorkspace
                  key={workspaceId}
                  projectName={current?.name ?? reportType + "工作区"}
                  state={workspace}
                  onChange={updateWorkspace}
                  onNotice={setNotice}
                  onOpenGallery={(target) => go(2, target)}
                />
              )}
              {reportType && reportType !== "风资源评估" && page === 2 && (
                <ResultsWorkspace
                  key={workspaceId}
                  projectId={workspaceId}
                  concurrentJobId={galleryJobId}
                  galleryTarget={galleryTarget}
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
        </div>
      </main>
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      <dialog
        ref={profileDialog}
        className="modal profile-dialog"
        aria-labelledby="profile-title"
        onClose={() => {
          avatarRequest.current++;
          setProfileBusy(false);
        }}
      >
        <h2 id="profile-title">编辑个人信息</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            saveProfile();
          }}
        >
          <div className="profile-avatar-preview">
            <span className="avatar">
              {draftProfile.avatar ? (
                <img src={draftProfile.avatar} alt="" />
              ) : (
                profileInitials(
                  draftProfile.nickname.trim() || defaultProfile.nickname,
                )
              )}
            </span>
            <button
              className="ww-button"
              type="button"
              disabled={profileBusy}
              onClick={() => avatarInput.current?.click()}
            >
              选择头像
            </button>
            {draftProfile.avatar && (
              <button
                className="ww-button"
                type="button"
                disabled={profileBusy}
                onClick={() =>
                  setDraftProfile((current) => ({ ...current, avatar: "" }))
                }
              >
                移除头像
              </button>
            )}
            <input
              type="file"
              hidden
              aria-label="选择头像图片"
              accept={avatarFileTypes.join(",")}
              ref={avatarInput}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void chooseAvatar(file);
              }}
            />
          </div>
          <label className="field">
            昵称
            <input
              autoFocus
              required
              maxLength={30}
              value={draftProfile.nickname}
              onChange={(event) => {
                const nickname = event.target.value;
                setDraftProfile((current) => ({ ...current, nickname }));
              }}
            />
          </label>
          {profileError && (
            <p className="ww-field-error" role="alert">
              {profileError}
            </p>
          )}
          <div className="project-delete-actions">
            <button
              type="button"
              className="ww-button"
              onClick={() => profileDialog.current?.close()}
            >
              取消
            </button>
            <button
              type="submit"
              className="ww-button primary"
              disabled={profileBusy}
            >
              保存
            </button>
          </div>
        </form>
      </dialog>
      <dialog
        ref={deleteDialog}
        className="modal project-delete-dialog"
        aria-labelledby="delete-project-title"
        aria-describedby="delete-project-description"
        onClose={() => {
          setDeleteCandidates([]);
          setDeleteError("");
          setDeleteBusy(false);
        }}
      >
        <h2 id="delete-project-title">
          {deleteCandidates.length > 1
            ? `批量删除 ${deleteCandidates.length} 个历史项目？`
            : `删除项目「${deleteCandidates[0]?.name ?? ""}」？`}
        </h2>
        <p id="delete-project-description">
          {deleteCandidates.length > 1
            ? `将删除「${deleteCandidates
                .slice(0, 3)
                .map((item) => item.name)
                .join(
                  "、",
                )}${deleteCandidates.length > 3 ? `」等 ${deleteCandidates.length} 个项目` : "」"}的本机归档目录与最新报告文件；原始只读测风文件与全局报告生成历史记录仍会保留留痕。`
            : "删除后将移除该项目的本机归档目录与最新报告文件；原始只读测风文件与全局报告生成历史记录仍会保留留痕。"}
        </p>
        {deleteError && (
          <p className="ww-field-error" role="alert">
            {deleteError}
          </p>
        )}
        <div className="project-delete-actions">
          <button
            type="button"
            className="ww-button"
            disabled={deleteBusy}
            onClick={() => deleteDialog.current?.close()}
          >
            取消
          </button>
          <button
            type="button"
            className="ww-button project-delete-confirm"
            disabled={deleteBusy}
            onClick={() => void confirmDeleteProject()}
          >
            {deleteBusy ? "删除中…" : "确认删除"}
          </button>
        </div>
      </dialog>
      {modal && (
        <div className="modal-backdrop" onClick={() => setModal(false)}>
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="close"
              aria-label="关闭"
              onClick={() => setModal(false)}
            >
              ×
            </button>
            <span className="stat-icon tint0">
              <Icon name="plus" size={24} />
            </span>
            <h2 id="modal-title">新建项目</h2>
            <p className="muted">创建项目并启用按项目归档与最新报告管理。</p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (createBusy) return;
                setCreateBusy(true);
                try {
                  const id = String(Date.now());
                  const created = await createArchivedProject({
                    id,
                    name: name.trim(),
                    region: region.trim(),
                    type,
                    assessment_source:
                      type === "风资源评估" ? assessmentSource : undefined,
                  });
                  await refreshArchive();
                  setSelected(created.id);
                  setHomeView("active");
                  setModal(false);
                  setName("");
                  setRegion("");
                  setNotice("项目已创建并按项目归档");
                } catch (cause) {
                  setNotice((cause as Error).message || "创建项目失败，请重试");
                } finally {
                  setCreateBusy(false);
                }
              }}
            >
              <label className="field">
                项目名称
                <input
                  autoFocus
                  required
                  maxLength={60}
                  pattern=".*\S.*"
                  placeholder="例如：张北风电场风资源评估"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="field">
                项目地区
                <input
                  maxLength={40}
                  placeholder="例如：河北 · 张家口"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                />
              </label>
              <label className="field">
                项目类型
                <select
                  value={type}
                  onChange={(e) => setType(reportTypeFor(e.target.value))}
                >
                  {reportTypes.map((choice) => (
                    <option key={choice} value={choice}>
                      {choice === "风资源评估" ? "前期资源评估" : choice}
                    </option>
                  ))}
                </select>
              </label>
              {type === "风资源评估" && (
                <label className="field">
                  评估数据来源
                  <select
                    value={assessmentSource}
                    onChange={(e) =>
                      setAssessmentSource(
                        e.target.value === "mast" ? "mast" : "mesoscale",
                      )
                    }
                  >
                    <option value="mesoscale">中尺度数据</option>
                    <option value="mast">实际测风塔</option>
                  </select>
                </label>
              )}
              <p className="form-note">
                项目资料、最新归档报告与生成记录均由本机服务按项目持久化保存。
              </p>
              <button
                className="primary wide"
                type="submit"
                disabled={createBusy}
              >
                {createBusy ? "正在创建…" : "创建项目"}{" "}
                <Icon name="arrow" size={17} />
              </button>
            </form>
          </section>
        </div>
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
  );
}
