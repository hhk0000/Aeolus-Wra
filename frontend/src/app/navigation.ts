export const sections = [
  "项目管理中心",
  "分析配置",
  "图表可视化中心",
  "报告导出",
  "自动审查中心",
  "规范库",
];

export const workspacePages = [
  "projects",
  "config",
  "charts",
  "report",
  "review",
  "standards",
] as const;

export type HomeView = "active" | "archived" | "history";
export type Navigation = {
  page: number;
  homeView: HomeView;
  project: string;
  viewHistory: boolean;
};

export function parseLocation(search: string, fallbackProject = "") {
  const query = new URLSearchParams(search);
  if (query.has("run")) {
    return {
      kind: "snapshot",
      runId: query.get("run") ?? "",
      correlationId: query.get("correlation") ?? "",
      initialView: query.get("view") ?? "monthly",
    } as const;
  }

  const pageParam = query.get("page") ?? "";
  const page = workspacePages.findIndex(
    (name, index) => name === pageParam || String(index) === pageParam,
  );
  const view = query.get("view");
  const navigation: Navigation = {
    page: Math.max(0, page),
    homeView: view === "archived" || view === "history" ? view : "active",
    project: query.get("project") ?? fallbackProject,
    viewHistory: page === 2 && query.get("history") === "1",
  };
  return { kind: "workspace", navigation } as const;
}

export function serializeNavigation(state: Navigation, search = "") {
  const query = new URLSearchParams(search);
  const page = workspacePages[state.page] ?? workspacePages[0];
  if (page === "projects") query.delete("page");
  else query.set("page", page);
  if (state.homeView === "active") query.delete("view");
  else query.set("view", state.homeView);
  if (state.project) query.set("project", state.project);
  else query.delete("project");
  if (page === "charts" && state.viewHistory) query.set("history", "1");
  else query.delete("history");
  return query.toString();
}
