import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReviewWorkspace } from "./StandardsLibrary";
import AnalysisWorkspace from "./AnalysisWorkspace";
import { createWorkspace } from "./model";
import { analysisKey, engineeringGroups } from "./engineeringFlow";

it("renders every engineering step without uploaded files and retains gallery deep links", () => {
  const state = createWorkspace();
  const steps = engineeringGroups(state).flatMap((g) =>
    g.steps.map((x) => x.id),
  );
  state.towers.push({ ...state.towers[0], id: "tower-2" });
  for (const activeTab of [
    ...steps,
    "concurrent",
    "tools",
    "quality",
  ] as const) {
    const html = renderToStaticMarkup(
      <AnalysisWorkspace
        projectName="样例"
        state={{ ...state, activeTab }}
        onOpenGallery={() => {}}
        onChange={() => {}}
        onNotice={() => {}}
        onReport={() => {}}
      />,
    );
    expect(html).toContain("可研初设分析流程");
    expect(html).not.toContain("处理任务");

    expect(html.includes("ww-data-view")).toBe(
      activeTab === "data" || activeTab === "tools" || activeTab === "quality",
    );
    expect(html).toContain(
      ["hub", "extreme"].includes(activeTab) ? "进入报告大纲" : "下一步",
    );
  }
});

it("uses one multi-file input and scopes rows to this tower and shared references", () => {
  const state = createWorkspace();
  state.files = ["raw", "reference", "qc"].map((kind, i) => ({
    id: String(i),
    kind,
    towerId: i === 1 ? null : i === 0 ? state.activeTowerId : "other",
    file: { name: kind + ".txt", size: 200, lastModified: 1 },
    preview: "",
    warning: "",
    encoding: "utf8",
  })) as typeof state.files;
  const html = renderToStaticMarkup(
    <AnalysisWorkspace
      projectName="样例"
      state={state}
      onOpenGallery={() => {}}
      onChange={() => {}}
      onNotice={() => {}}
      onReport={() => {}}
    />,
  );
  expect(html.match(/type="file"/g)).toHaveLength(1);
  expect(html).toContain("multiple");
  expect(html).toContain("raw.txt");
  expect(html).toContain("reference.txt");
  expect(html).not.toContain("qc.txt");
  expect(html).not.toContain("分类上传与文件管理");
});

it("omits data processing and renders independent direction choices for each pair", () => {
  const state = createWorkspace();
  expect(
    engineeringGroups(state).flatMap((g) => g.steps.map((s) => s.id)),
  ).not.toContain("quality");
  state.towers[0].timezone = "UTC";
  state.activeTab = "correlation";
  state.files = [
    {
      id: "qc",
      towerId: state.activeTowerId,
      kind: "qc",
      file: { name: "tower.txt" },
      preview: "",
      dataset: {
        row_count: 144,
        start: "2024-01-01T00:00:00Z",
        end_exclusive: "2024-01-02T00:00:00Z",
        options: { timezone: "UTC", interval_minutes: 10 },
        channels: ["s100", "s80", "dA", "dB"].map((id, i) => ({
          id,
          name: id,
          statistic: "mean",
          height: i === 0 ? 100 : 80,
          quantity: i < 2 ? "speed" : "direction",
          arm: id,
        })),
      },
    },
  ] as typeof state.files;
  state.correlation.leftFileId = "qc";
  state.correlation.selectedPairs = ["dA", "dB"].map((direction) => ({
    y: "s100",
    x: "s80",
    directionFile: "qc",
    direction,
  }));
  const html = renderToStaticMarkup(
    <AnalysisWorkspace
      projectName="样例"
      state={state}
      onOpenGallery={() => {}}
      onChange={() => {}}
      onNotice={() => {}}
      onReport={() => {}}
    />,
  );
  expect(html.match(/目标风速 Y/g)).toHaveLength(2);
  expect(html).toMatch(/value="dA"[^>]* selected/);
  expect(html).toMatch(/value="dB"[^>]* selected/);
  expect(html).not.toContain("自由组合数据");
  expect(html).not.toContain("分区风向来源");
  expect(html).not.toContain("ww-data-view");
});

it("uses a single reference channel automatically and defaults to 20 years", () => {
  const state = createWorkspace();
  state.activeTab = "long-term";
  state.longTerm.fileId = "ref";
  state.files = [
    {
      kind: "reference",
      id: "ref",
      towerId: null,
      preview: "",
      file: { name: "ref.csv" },
      dataset: {
        row_count: 120,
        channels: ["speed", "direction"].map((quantity) => ({
          id: quantity,
          quantity,
          statistic: "mean",
          height: 100,
        })),
      },
    },
  ] as typeof state.files;
  const html = renderToStaticMarkup(
    <AnalysisWorkspace
      projectName="样例"
      state={state}
      onOpenGallery={() => {}}
      onChange={() => {}}
      onNotice={() => {}}
      onReport={() => {}}
    />,
  );
  expect(html).toContain('value="20"');
  for (const label of [
    "长期年际图的组成",
    "累计风向统计范围",
    "参考风向通道",
    "中尺度风速高度",
  ])
    expect(html).not.toContain(label);
});

it("shows the exact hub series and hides it after a height change", () => {
  const state = createWorkspace();
  const tower = state.towers[0];
  tower.hubHeight = "115";
  state.activeTab = "hub";
  state.analysisKeys = { [tower.id]: analysisKey(state) };
  const channel = {
    height: 115,
    channel: "hub",
    mean_speed: 6.43,
    power_density: 287.2,
  };
  state.analysisRuns[tower.id] = {
    outputs: {
      monthly: {
        status: "ready",
        summary: { channels: [channel] },
        rows: [{ ...channel, period: "1" }],
      },
    },
  } as unknown as (typeof state.analysisRuns)[string];
  const render = () =>
    renderToStaticMarkup(
      <AnalysisWorkspace
        projectName="测试"
        state={state}
        onChange={() => {}}
        onNotice={() => {}}
        onOpenGallery={() => {}}
        onReport={() => {}}
      />,
    );
  expect(render()).toContain("6.43 m/s");
  tower.hubHeight = "125";
  expect(render()).not.toContain("6.43 m/s");
});

it("keeps virtual point controls separate and shows station notes", () => {
  const state = createWorkspace();
  state.scenario = "virtual";
  state.useStation = true;
  state.stationBasis = "站点依据";
  const render = () =>
    renderToStaticMarkup(
      <AnalysisWorkspace
        projectName="测试"
        state={state}
        onChange={() => {}}
        onNotice={() => {}}
        onReport={() => {}}
        onOpenGallery={() => {}}
      />,
    );
  expect(render()).toContain("长期参考文件全项目共享");
  expect(render()).not.toContain("工作流程");
  state.activeTab = "long-term";
  expect(render()).toContain("站点依据");
  state.activeTab = "delivery";
  expect(render()).not.toMatch(/成果复核|第二章复核/);
  expect(render()).toContain("进入报告大纲");
  const review = renderToStaticMarkup(
    <ReviewWorkspace
      state={state}
      onChange={() => {}}
      onConfigure={() => {}}
      onOpenGallery={() => {}}
    />,
  );
  expect(review).toContain("第二章复核");
  expect(review).toContain("2.11 虚拟塔轮毂特征");
  expect(review).not.toContain("2.4 再分析资料");
});
