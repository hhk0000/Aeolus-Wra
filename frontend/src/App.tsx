import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getHealth } from "./api";
import HeroFormulaCards from "./HeroFormulaCards";
import MesoscaleWorkspace from "./features/wind-workspace/MesoscaleWorkspace";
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

function reportTypeFor(value?: string): ReportType {
  return value === "风资源评估" ? value : engineeringReport;
}

type Project = {
  id: number;
  name: string;
  region: string;
  type: string;
  demo: boolean;
  engineeringSource?: EngineeringSource;
};

function engineeringWorkspaceFor(
  project: Project | undefined,
  workspaces: Record<number, WorkspaceState>,
  draftSource: EngineeringSource = "feasibility",
) {
  const feasibility = project?.id ?? -2;
  const initial = project ? -project.id - 10 : -3;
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
  { id: "fir", label: "浅杉绿", swatch: "#4c9e6e" },
  { id: "ocean", label: "海盐蓝", swatch: "#3c8fb0" },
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
function WindScene() {
  return (
    <div className="landscape" aria-hidden="true">
      <div className="sun" />
      <div className="hill far" />
      <div className="hill near" />
      {[0, 1, 2].map((i) => (
        <div key={i} className={`windmill w${i}`}>
          <div className="pole" />
          <div className="rotor">
            {[0, 1, 2].map((j) => (
              <i key={j} style={{ transform: `rotate(${j * 120}deg)` }} />
            ))}
          </div>
        </div>
      ))}
    </div>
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
  const [galleryJobId, setGalleryJobId] = useState<string>();
  const [galleryTarget, setGalleryTarget] = useState<GalleryTarget>();
  const [pageHistory, setPageHistory] = useState<number[]>([]);
  const [projects, setProjects] = useState<Project[]>(() => {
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
      )
        return saved.map((p, index) => ({
          ...p,
          // Older projects use their original index as the workspace key.
          id: Number.isSafeInteger(p.id) ? p.id : index,
          type: reportTypeFor(p.type),
          engineeringSource:
            p.engineeringSource === "initial" || p.type === "初设"
              ? "initial"
              : "feasibility",
        }));
    } catch {
      /* A corrupt browser cache must not prevent opening the application. */
    }
    return [
      {
        id: 0,
        name: "张北风电场风资源评估",
        region: "河北 · 张家口",
        type: engineeringReport,
        demo: true,
      },
      {
        id: 1,
        name: "沿海风电项目可行性研究",
        region: "江苏 · 盐城",
        type: engineeringReport,
        demo: true,
      },
      {
        id: 2,
        name: "山地风电场测风数据分析",
        region: "云南 · 曲靖",
        type: engineeringReport,
        demo: true,
      },
    ];
  });
  const [selected, setSelected] = useState(() => {
    const saved = Number(localStorage.getItem("aeolus.selected.v1"));
    return (
      projects.find((project) => project.id === saved)?.id ??
      projects[0]?.id ??
      -1
    );
  });
  useEffect(() => {
    try {
      localStorage.setItem("aeolus.projects.v1", JSON.stringify(projects));
      localStorage.setItem("aeolus.selected.v1", String(selected));
    } catch {
      /* Configuration can still be exported. */
    }
  }, [projects, selected]);
  const [workspaces, setWorkspaces] =
    useState<Record<number, WorkspaceState>>(loadWorkspaceCache);
  const deletedProjects = useRef(new Set<number>());
  const current = projects.find((project) => project.id === selected);
  const reportType = current ? reportTypeFor(current.type) : draftReportType;
  const workspaceId = engineeringWorkspaceFor(
    current,
    workspaces,
    draftEngineeringSource,
  );
  const feasibilityWorkspaceId = current?.id ?? -2;
  const initialWorkspaceId = current ? -current.id - 10 : -3;
  const hasBothEngineeringHistories =
    !!workspaces[feasibilityWorkspaceId] && !!workspaces[initialWorkspaceId];
  const workspace = workspaces[workspaceId] ?? createWorkspace();
  const updateWorkspace = (update: (s: WorkspaceState) => WorkspaceState) =>
    setWorkspaces((current) =>
      deletedProjects.current.has(selected)
        ? current
        : {
            ...current,
            [workspaceId]: update(current[workspaceId] ?? createWorkspace()),
          },
    );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("全部项目");
  const [modal, setModal] = useState(false);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<Project>();
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [type, setType] = useState<ReportType>(engineeringReport);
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
    if (deleteCandidate && !deleteDialog.current?.open)
      deleteDialog.current?.showModal();
  }, [deleteCandidate]);
  function deleteProject(project: Project) {
    deletedProjects.current.add(project.id);
    const remaining = projects.filter((item) => item.id !== project.id);
    setProjects(remaining);
    setWorkspaces((previous) => {
      const next = { ...previous };
      delete next[project.id];
      delete next[-project.id - 10];
      return next;
    });
    try {
      localStorage.removeItem("aeolus.assessment.v1." + project.id);
    } catch {
      // The project can still be removed from the active list.
    }
    if (selected === project.id) setSelected(remaining[0]?.id ?? -1);
    setNotice("已删除项目「" + project.name + "」");
  }
  const go = (i: number, target?: string | GalleryTarget) => {
    if (i !== page) setPageHistory((v) => [...v, page]);
    if (typeof target === "string") {
      setGalleryJobId(target);
      setGalleryTarget(undefined);
    } else {
      setGalleryJobId(undefined);
      setGalleryTarget(target);
    }
    setPage(i);
    setQuery("");
  };
  const allWorkspaces = projects.map((p) => workspaces[p.id]).filter(Boolean);
  const totalFiles = allWorkspaces.reduce(
    (sum, ws) => sum + (ws?.files.length ?? 0),
    0,
  );
  const totalTowers = allWorkspaces.reduce(
    (sum, ws) => sum + (ws?.towers.length ?? 0),
    0,
  );
  const totalRuns = allWorkspaces.reduce(
    (sum, ws) =>
      sum +
      Object.keys(ws?.analysisRuns ?? {}).length +
      Object.keys(ws?.longTermRuns ?? {}).length +
      (ws?.correlationJobs.length ?? 0) +
      (ws?.concurrentJobs?.length ?? 0) +
      (ws?.toolRuns.length ?? 0),
    0,
  );
  const totalOutputs = allWorkspaces.reduce((sum, ws) => {
    const runs = [
      ...Object.values(ws?.analysisRuns ?? {}),
      ...Object.values(ws?.longTermRuns ?? {}),
    ];
    return (
      sum +
      runs.reduce(
        (acc, run) =>
          acc +
          Object.values(run.outputs ?? {}).filter((o) => o.status === "ready")
            .length,
        0,
      )
    );
  }, 0);
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" onClick={() => go(0)}>
          <span className="brand-icon">
            <svg
              viewBox="0 0 28 30"
              width="27"
              height="29"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M13.2 14h1.6l1.1 13h-3.8z" />
              <g className="brand-blades">
                <circle cx="14" cy="13" r="2.1" />
                <path d="M13 12C11.8 8.8 12.8 4.6 14.5 2c.9 3.1 1.3 7.4.4 10z" />
                <path
                  d="M13 12C11.8 8.8 12.8 4.6 14.5 2c.9 3.1 1.3 7.4.4 10z"
                  transform="rotate(120 14 13)"
                />
                <path
                  d="M13 12C11.8 8.8 12.8 4.6 14.5 2c.9 3.1 1.3 7.4.4 10z"
                  transform="rotate(240 14 13)"
                />
              </g>
            </svg>
          </span>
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
            <strong>{profile.nickname} 的工作空间</strong>
            <small>编辑个人信息</small>
          </span>
          <span className="online-dot" />
        </button>
      </aside>
      <main>
        <header className="topbar">
          <button
            className="ww-button"
            disabled={!pageHistory.length}
            onClick={() => {
              setGalleryJobId(undefined);
              setGalleryTarget(undefined);
              setPage(pageHistory.at(-1) ?? 0);
              setPageHistory((v) => v.slice(0, -1));
            }}
          >
            ← 返回
          </button>
          <span className="topbar-crumb">
            <button type="button" className="crumb-home" onClick={() => go(0)}>
              Aeolus Wra
            </button>
            <span className="slash">/</span> <strong>{sections[page]}</strong>
          </span>
          <div className="topbar-right">
            {page !== 0 && page !== 5 && (
              <span className="topbar-type-badge">{reportType}</span>
            )}
            <span className="service">
              <i className={health === "分析服务已连接" ? "connected" : ""} />
              {health}
            </span>
            <span className="avatar mini">
              {profile.avatar ? (
                <img src={profile.avatar} alt={profile.nickname} />
              ) : (
                profileInitials(profile.nickname)
              )}
            </span>
          </div>
        </header>
        <div className="content">
          <div className="page-heading">
            <div>
              <h1>{sections[page]}</h1>
            </div>
            <div className="heading-actions">
              <span className="preview-badge">本机分析引擎 · 原始文件只读</span>
              {page === 0 && (
                <button className="primary" onClick={() => setModal(true)}>
                  <Icon name="plus" size={17} />
                  新建项目
                </button>
              )}
            </div>
          </div>
          {page === 0 ? (
            <>
              <section className="hero hero-compact">
                <div className="hero-copy">
                  <h2>风资源分析与报告工作空间</h2>
                  <p>
                    项目数据本机只读保留，计算快照与图表、Word 报告同源可追溯。
                  </p>
                  <button onClick={() => (current ? go(1) : setModal(true))}>
                    继续分析工作流 <Icon name="arrow" size={17} />
                  </button>
                </div>
                <div className="hero-cover" aria-hidden="true" />
                <HeroFormulaCards />
              </section>
              <div className="stats">
                {[
                  [
                    "项目空间",
                    String(projects.length).padStart(2, "0"),
                    "集中管理你的分析项目",
                    "grid",
                  ],
                  [
                    "测风数据",
                    totalFiles > 0 ? String(totalFiles).padStart(2, "0") : "—",
                    totalFiles > 0
                      ? `已接入 ${totalTowers} 座测风塔数据资料`
                      : "等待接入真实测风数据",
                    "wind",
                  ],
                  [
                    "分析任务",
                    totalRuns > 0 ? String(totalRuns).padStart(2, "0") : "—",
                    totalRuns > 0
                      ? "本机计算快照已存档可追溯"
                      : "按项目配置分析流程",
                    "chart",
                  ],
                  [
                    "成果报告",
                    totalOutputs > 0
                      ? String(totalOutputs).padStart(2, "0")
                      : "—",
                    totalOutputs > 0
                      ? "图表与 Word 报告随时可导出"
                      : "从图表到完整报告",
                    "file",
                  ],
                ].map(([title, value, desc, icon], i) => (
                  <div className="stat" key={title}>
                    <div>
                      <span>{title}</span>
                      <strong>{value}</strong>
                      <small>{desc}</small>
                    </div>
                    <span className={`stat-icon tint${i}`}>
                      <Icon name={icon} />
                    </span>
                  </div>
                ))}
              </div>
              <div className="section-title">
                <div>
                  <h2>
                    我的项目 <span>{projects.length}</span>
                  </h2>
                </div>
                <label className="search">
                  <Icon name="search" size={17} />
                  <input
                    aria-label="搜索项目"
                    placeholder="搜索项目名称或地区"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
              </div>
              <div className="filter-row">
                <div className="segments">
                  {["全部项目", ...reportTypes].map((s) => (
                    <button
                      className={filter === s ? "chosen" : ""}
                      key={s}
                      onClick={() => setFilter(s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <span>按创建顺序排列</span>
              </div>
              <div className="project-grid">
                {projects
                  .map((p, i) => ({ ...p, index: i }))
                  .filter(
                    (p) =>
                      (filter === "全部项目" || filter === p.type) &&
                      (p.name + p.region).includes(query),
                  )
                  .map((p) => {
                    const pWs =
                      workspaces[engineeringWorkspaceFor(p, workspaces)];
                    const pFiles = pWs?.files.length ?? 0;
                    const pRuns =
                      Object.keys(pWs?.analysisRuns ?? {}).length +
                      Object.keys(pWs?.longTermRuns ?? {}).length +
                      (pWs?.correlationJobs.length ?? 0) +
                      (pWs?.concurrentJobs?.length ?? 0);
                    return (
                      <article
                        className={`project-card project-${p.index % 3} ${p.id === selected ? "is-selected" : ""}`}
                        key={p.id}
                      >
                        <button
                          className="project-open"
                          onClick={() => {
                            setSelected(p.id);
                            go(1);
                          }}
                        >
                          <div className="project-art">
                            <WindScene />
                            <span className="project-tag">
                              {p.demo ? "示例项目" : "本地草稿"}
                              {p.id === selected ? " · 当前" : ""}
                            </span>
                          </div>
                          <div className="project-info">
                            <span className="project-type">{p.type}</span>
                            <h3>{p.name}</h3>
                            <p>{p.region || "地区待填写"}</p>
                            <div className="project-bottom">
                              <span>
                                <i
                                  className={
                                    pFiles > 0 || pRuns > 0 ? "is-ready" : ""
                                  }
                                />{" "}
                                {pFiles > 0 || pRuns > 0
                                  ? `已导入 ${pFiles} 份资料${pRuns > 0 ? ` · ${pRuns} 项分析` : ""}`
                                  : p.demo
                                    ? "探索示例工作流"
                                    : "等待导入数据"}
                              </span>
                              <span>进入项目 →</span>
                            </div>
                          </div>
                        </button>
                        <details className="project-more">
                          <summary
                            aria-label={`项目 ${p.name} 更多操作`}
                            title="更多操作"
                          >
                            ···
                          </summary>
                          <div className="project-more-menu">
                            {reportTypes
                              .filter((choice) => choice !== p.type)
                              .map((choice) => (
                                <button
                                  key={choice}
                                  type="button"
                                  onClick={(event) => {
                                    setProjects((previous) =>
                                      previous.map((item) =>
                                        item.id === p.id
                                          ? { ...item, type: choice }
                                          : item,
                                      ),
                                    );
                                    event.currentTarget
                                      .closest("details")
                                      ?.removeAttribute("open");
                                  }}
                                >
                                  切换为「{choice}」
                                </button>
                              ))}
                            <button
                              type="button"
                              className="project-more-danger"
                              aria-label={`删除项目 ${p.name}`}
                              onClick={(event) => {
                                event.currentTarget
                                  .closest("details")
                                  ?.removeAttribute("open");
                                setDeleteCandidate(p);
                              }}
                            >
                              删除项目
                            </button>
                          </div>
                        </details>
                      </article>
                    );
                  })}
                <button className="new-card" onClick={() => setModal(true)}>
                  <span>
                    <Icon name="plus" size={26} />
                  </span>
                  <strong>创建新的风资源项目</strong>
                  <p>从一个想法，开始新的探索</p>
                </button>
              </div>
            </>
          ) : page === 5 ? (
            <StandardsLibrary />
          ) : (
            <>
              {current && (
                <div className="project-context">
                  <span className="context-icon">
                    <Icon name="grid" />
                  </span>
                  <div>
                    <small>当前项目</small>
                    <select
                      aria-label="当前项目"
                      value={selected}
                      onChange={(e) => {
                        setSelected(Number(e.target.value));
                      }}
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="context-badges">
                    {current.region && (
                      <span className="context-pill">{current.region}</span>
                    )}
                    {reportType === "风资源评估" ? (
                      <span className="context-pill">中尺度风资源评估</span>
                    ) : (
                      <span className="context-pill">
                        {workspace.towers.length} 塔 · {workspace.files.length}{" "}
                        份资料
                      </span>
                    )}
                  </div>
                  <span className="context-status">
                    {current.demo ? "示例工作空间" : "本地项目草稿"}
                  </span>
                </div>
              )}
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
              {reportType === "风资源评估" && page <= 3 && (
                <MesoscaleWorkspace
                  key={current?.id ?? "draft"}
                  workspaceId={current?.id ?? -4}
                  project={current?.name ?? "风资源评估"}
                  region={current?.region ?? ""}
                  page={page}
                  onNavigate={go}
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
          <footer className="footer">
            <span>
              <Icon name="wind" size={15} /> AEOLUS WRA{" "}
              <span className="footer-divider">|</span> 让风的价值被看见
            </span>
            <span>原始数据留存 · 分析过程可追溯</span>
          </footer>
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
        onClose={() => setDeleteCandidate(undefined)}
      >
        <h2 id="delete-project-title">删除项目「{deleteCandidate?.name}」？</h2>
        <p id="delete-project-description">
          此操作会移除当前浏览器中的项目和分析配置。原始测风文件和本机计算记录会保留。
        </p>
        <form method="dialog" className="project-delete-actions">
          <button type="submit" className="ww-button" autoFocus>
            取消
          </button>
          <button
            type="submit"
            className="ww-button project-delete-confirm"
            onClick={() => deleteCandidate && deleteProject(deleteCandidate)}
          >
            删除项目
          </button>
        </form>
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
            <h2 id="modal-title">开始一段新的探索</h2>
            <p className="muted">创建项目，组织你的测风数据与分析成果。</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const id = Math.max(
                  Date.now(),
                  ...projects.map((p) => p.id + 1),
                );
                setProjects([
                  ...projects,
                  {
                    id,
                    name: name.trim(),
                    region: region.trim(),
                    type,
                    demo: false,
                  },
                ]);
                setSelected(id);
                setModal(false);
                setName("");
                setRegion("");
                setNotice("本地项目已创建，配置保存在当前浏览器");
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
              <p className="form-note">
                项目配置保存在当前浏览器；导入文件和计算快照由本机服务保存。
              </p>
              <button className="primary wide" type="submit">
                创建项目 <Icon name="arrow" size={17} />
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
