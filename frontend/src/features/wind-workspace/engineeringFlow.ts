import type { WorkspaceState, WorkspaceTab } from "./model";
export function projectPath(state: WorkspaceState) {
  const count = Math.max(
    state.towers.length,
    new Set(
      state.files.filter((f) => f.towerId && f.dataset).map((f) => f.towerId),
    ).size,
  );
  const type = state.scenario ?? (count > 1 ? "multi" : "single");
  const virtual = type === "virtual";
  const compare = type === "multi" || (virtual && count > 1);
  const [site, hub] = {
    single: ["2.5 单塔分析", "2.9 单塔轮毂特征"],
    multi: ["2.6 多塔分析", "2.10 多塔轮毂特征"],
    virtual: ["2.7 虚拟塔分析", "2.11 虚拟塔轮毂特征"],
  }[type];
  return {
    type,
    virtual,
    compare,
    site,
    hub,
    source: virtual ? "2.2.4 虚拟塔资料" : "2.2.3 实测资料",
    reference: state.useStation ? "2.3 气象站资料" : "2.4 再分析资料",
    correction: state.useStation ? "2.8.1 气象站订正" : "2.8.2 再分析订正",
  };
}
export function engineeringGroups(state: WorkspaceState) {
  const { virtual, compare, site } = projectPath(state);
  const step = (id: WorkspaceTab, title: string) => ({ id, title });
  const hasMeasurement = state.files.some(
    (f) =>
      f.towerId === state.activeTowerId &&
      (f.kind === "raw" || f.kind === "qc"),
  );
  const manual = !virtual && (!processedMode(state) || hasMeasurement);
  return [
    {
      title: "项目资料",
      steps: [step("data", "资料导入")],
    },
    {
      title: site.split(" ")[1],
      steps: [
        ...(manual ? [step("correlation", "相关性分析")] : []),
        step(
          "concurrent",
          compare
            ? virtual
              ? "多点同期对比"
              : "多塔同期对比"
            : "同期对比分析",
        ),
        step("period", "代表年分析"),
      ],
    },
    {
      title: "长期订正",
      steps: [
        step("long-term", state.useStation ? "气象站订正依据" : "长期参考分析"),
      ],
    },
    {
      title: "轮毂风况",
      steps: [step("hub", "轮毂风况"), step("extreme", "极限风速")],
    },
  ];
}
export function processedMode(state: WorkspaceState) {
  const mode = state.workflowByTower?.[state.activeTowerId] ?? "auto";
  return (
    mode === "processed" ||
    (mode === "auto" &&
      state.files.some(
        (f) =>
          f.towerId === state.activeTowerId && f.kind === "result" && f.dataset,
      ))
  );
}
export function guidedSteps(state: WorkspaceState) {
  return engineeringGroups(state)
    .flatMap((g) => g.steps.map((s) => s.id))
    .filter((id) => {
      if (id === "extreme") return false;
      if (id === "concurrent") return projectPath(state).compare;
      if (id === "correlation") return !processedMode(state);
      if (id === "long-term")
        return (
          state.useStation ||
          !processedMode(state) ||
          state.files.some((f) => f.kind === "reference" && f.dataset)
        );
      return true;
    });
}
export function analysisKey(state: WorkspaceState) {
  const t = state.towers.find((t) => t.id === state.activeTowerId);
  return JSON.stringify([
    t,
    state.scenario === "virtual",
    state.analysis,
    state.qcPeriod,
    state.files
      .filter((f) => f.towerId === state.activeTowerId)
      .map((f) => [f.kind, f.id, f.dataset?.id]),
  ]);
}
import { windSpeedHeights } from "./model";
import type { CorrelationDraft } from "./model";
export function suggestPairs(
  state: WorkspaceState,
  mode: CorrelationDraft["mode"],
) {
  const parsed = state.files.filter(
    (f) => f.dataset && windSpeedHeights(f.dataset).length,
  );
  const measured = parsed
    .filter((f) => f.kind === "qc" || f.kind === "raw")
    .sort((a, b) => Number(b.kind === "qc") - Number(a.kind === "qc"));
  return measured
    .filter((f) => f.towerId === state.activeTowerId)
    .flatMap((left) => {
      const heights = windSpeedHeights(left.dataset);
      if (mode === "same-tower")
        return heights.length > 1
          ? [{ left, right: left, x: heights.join(","), y: "" }]
          : [];
      const candidates =
        mode === "reference"
          ? parsed.filter((f) => f.kind === "reference")
          : measured.filter((f) => f.towerId !== left.towerId);
      return candidates.flatMap((right) => {
        const a = left.dataset!,
          b = right.dataset!;
        if (!(
          Date.parse(a.start) < Date.parse(b.end_exclusive) &&
          Date.parse(b.start) < Date.parse(a.end_exclusive)
        ))
          return [];
        const other = windSpeedHeights(b);
        const common = heights.find((h) => other.includes(h));
        return [
          {
            left,
            right,
            x: String(common ?? heights[0]),
            y: String(common ?? other[0]),
          },
        ];
      });
    });
}

export function referenceKey(state: WorkspaceState) {
  const t = state.towers.find((t) => t.id === state.activeTowerId);
  const ref = state.files.find((f) => f.id === state.longTerm.fileId);
  return JSON.stringify([
    t?.name,
    t?.analysisStart,
    t?.analysisEnd,
    t?.timezone,
    state.files.find((f) => f.id === state.analysis.resultFileId)?.dataset?.id,
    ref?.dataset?.id,
    state.longTerm,
  ]);
}
