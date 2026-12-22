import {
  analysisKey,
  engineeringGroups,
  guidedSteps,
  referenceKey,
} from "./engineeringFlow";
import type { WorkspaceState, WorkspaceTab } from "./model";

export function engineeringNavigation(state: WorkspaceState) {
  const groups = engineeringGroups(state);
  const guided = guidedSteps(state);
  const steps = groups.flatMap((group) => group.steps);
  const legacy: Partial<Record<WorkspaceTab, WorkspaceTab>> = {
    analysis: "period",
    delivery: "hub",
  };
  const tab = legacy[state.activeTab] ?? state.activeTab;
  const current =
    steps.find((s) => s.id === tab) ??
    steps.find(
      (s) =>
        s.id === "period" && (tab === "correlation" || tab === "concurrent"),
    ) ??
    steps[0];
  const order = steps.filter((s) => s === current || guided.includes(s.id));
  const index = order.indexOf(current);
  return {
    groups,
    current,
    guided,
    previous: order[index - 1],
    next: order[index + 1],
  };
}

export function engineeringStatus(state: WorkspaceState) {
  const id = state.activeTowerId;
  const tower = state.towers.find((t) => t.id === id)!;
  const files = state.files.filter(
    (f) => f.dataset && (f.towerId === id || f.kind === "reference"),
  );
  const run = state.analysisRuns[id];
  const fresh = run && state.analysisKeys?.[id] === analysisKey(state);
  const reference = state.longTermRuns[id];
  const hasTowerData = files.some((f) => f.kind !== "reference");
  const hasResult = files.some((f) => f.kind === "result");
  const month = run?.outputs.monthly;
  const channels = (month?.summary?.channels ?? []) as { height: number }[];
  const hubMatches = channels.filter(
    (c) => c.height === Number(tower.hubHeight),
  ).length;
  const estimate = state.feasibilityByTower?.[id];
  const status: Partial<Record<WorkspaceTab, string>> = {
    correlation: state.correlationJobs.some(
      (job) =>
        job.runs?.length &&
        !state.files.some(
          (file) => file.id === job.leftFileId && file.towerId !== id,
        ),
    )
      ? "已运行"
      : "可选",
    concurrent: state.concurrentJobs?.length ? "已运行" : "可选",
    data: files.length ? "已解析 " + files.length + " 份" : "待导入",
    period: run
      ? fresh
        ? "已运行"
        : "需重算"
      : hasTowerData
        ? "待计算"
        : "待导入",
    "long-term": state.useStation
      ? state.stationBasis?.trim()
        ? "已填写"
        : "待填写"
      : !state.files.some((f) => f.kind === "reference" && f.dataset)
        ? "缺参考资料"
        : !reference
          ? "待计算"
          : state.referenceKeys?.[id] !== referenceKey(state)
            ? "需重算"
            : reference.outputs["reference-years"]?.status === "ready"
              ? "已有统计"
              : "需核对",
    hub:
      !hasResult && !(fresh && hubMatches === 1)
        ? "缺结果数据"
        : !tower.hubHeight
          ? "待设高度"
          : !fresh
            ? run
              ? "需重算"
              : "待计算"
            : month?.status === "ready" && hubMatches === 1
              ? "已有月统计"
              : "需核对",
    extreme: estimate
      ? estimate.runId === run?.id && (!run || fresh)
        ? "已估算"
        : "需复核"
      : "可选",
  };
  return status;
}

export function engineeringLevel(note: string) {
  return note === "可选" ? "idle" : note.startsWith("已") ? "done" : "warn";
}
