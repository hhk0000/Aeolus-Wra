import { classicColors, palettes } from "../../app/chartReading";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { InteractiveResultView } from "./InteractiveResultView";
import type { Run } from "./api";
import { createWorkspace } from "./model";
import WorkspaceReportExport from "./WorkspaceReportExport";
import { ResultsWorkspace } from "./ResultsWorkspace";

function fixture(id: string) {
  const output = {
    title: id,
    status: "ready",
    rows: [80, 100].map((height) => ({
      height,
      channel: height + "m",
      period: 1,
      mean_speed: 6,
      power_density: 180,
      frequency: 10,
      energy_frequency: 8,
      fitted_frequency: 9,
    })),
    summary: {},
  };
  return {
    id: "scope-test",
    config: { aggregation: "10min" },
    outputs: { [id]: output },
  } as unknown as Run;
}

it("shows summary metrics on gallery entry and still opens a specific chart", () => {
  const state = createWorkspace();
  const run = fixture("monthly");
  run.created_at = "2026-12-18T06:00:00Z";
  run.outputs.monthly.summary = {
    channels: [{ height: 100, mean_speed: 6.25, power_density: 180 }],
  };
  state.towers[0].hubHeight = "100";
  state.analysisRuns[state.activeTowerId] = run;
  const props = {
    state,
    onChange: vi.fn(),
    onNotice: vi.fn(),
    onConfigure: vi.fn(),
  };
  const overview = renderToStaticMarkup(<ResultsWorkspace {...props} />);
  expect(overview).toContain("基础统计");
  expect(overview).toContain("6.25 m/s");
  const chart = renderToStaticMarkup(
    <ResultsWorkspace
      {...props}
      galleryTarget={{ filter: "all", activeId: "monthly" }}
    />,
  );
  expect(chart).toContain("ww-tier-chart");
  expect(chart).not.toContain("<h2>基础统计</h2>");
});

it("offers height pairs from separate correlation jobs only in the task list", () => {
  const state = createWorkspace();
  state.correlationJobs = [
    {
      ...state.correlation,
      id: "first",
      pairs: [[100, 90]],
      sourceLabels: ["质控数据"],
    },
    {
      ...state.correlation,
      id: "second",
      pairs: [[70, 50]],
      sourceLabels: ["质控数据"],
    },
  ];
  const html = renderToStaticMarkup(
    <ResultsWorkspace
      state={state}
      onChange={vi.fn()}
      onNotice={vi.fn()}
      onConfigure={vi.fn()}
      galleryTarget={{ filter: "correlation", activeId: "second" }}
    />,
  );
  expect(html).toContain("测风塔 100 m / 参考站 90 m");
  expect(html).toContain("测风塔 70 m / 参考站 50 m");
  expect(html).not.toContain("高度对");
  expect(html).toContain('aria-label="相关性运行记录"');
});
it.each(["monthly", "hourly", "weibull"])(
  "keeps report actions out of %s and renders compact KPI + horizontal matrix",
  (id) => {
    const run = fixture(id);
    const html = renderToStaticMarkup(
      <InteractiveResultView
        run={run}
        outputId={id}
        output={run.outputs[id]}
      />,
    );
    expect(html).not.toMatch(
      /加入报告|更多导出|报告导出配置|Word 模板|图表设置备份/,
    );
    expect(html).not.toContain("原始统计表");
    expect(html).toContain("风速高度");
    expect(html).not.toContain("全部高度分图");
    expect(html).toContain("80 m");
    expect(html.match(/ww-tier-chart/g)).toHaveLength(1);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("ww-assessment-matrix-card");
    expect(html).toContain("悬停联动 · 点击锁定");
    expect(html).toContain("ww-export-trigger");
    expect(html).not.toContain("ww-series-options");
  },
);
it("keeps the report controls on the report page", () => {
  const state = createWorkspace();
  state.analysisRuns[state.activeTowerId] = fixture("monthly");
  const html = renderToStaticMarkup(
    <WorkspaceReportExport state={state} projectName="测试" />,
  );
  expect(html).toContain("报告内容");
  expect(html).toContain("Word 模板");
  expect(html).toContain("批量下载图表");
  expect(html).not.toContain("导出 HTML");
});

import {
  savedSnapshot,
  cleanCharts,
  previewFor,
  rememberPreview,
  uniqueCharts,
} from "./chartReports";
import { figureZip } from "./figureZip";
it("isolates edited views and keeps the latest view per output", () => {
  const run = fixture("monthly");
  const section = {
    run_id: run.id,
    output_id: "monthly",
    title: "月变化",
    html: "A",
  };
  rememberPreview(run, "monthly", section);
  rememberPreview(run, "monthly", { ...section, html: "B" });
  expect(previewFor(run, "monthly")?.html).toBe("B");
  expect(previewFor(run, "hourly")).toBeUndefined();
  expect(previewFor(fixture("monthly"), "monthly")).toBeUndefined();
});
it("keeps distinct historic views", () => {
  const a = { id: "a", title: "A", html: "svg", config: { runId: "1" } };
  expect(
    uniqueCharts([
      a,
      { ...a, id: "dup" },
      { ...a, id: "b", config: { runId: "2" } },
    ]).map((c) => c.id),
  ).toEqual(["a", "b"]);
});
it("rejects empty archives", () => expect(() => figureZip([])).toThrow());

it("cleans only malformed and identical chart entries, preserving other browser data", () => {
  const key = "aeolus.report-charts.v1";
  const good = {
    id: "x",
    title: "图",
    html: "<figure/>",
    config: { runId: "a" },
  };
  const data = new Map([
    [
      key,
      JSON.stringify([
        null,
        good,
        { ...good, id: "copy" },
        { ...good, id: "new", config: { runId: "b" } },
      ]),
    ],
    ["project", "keep"],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  });
  try {
    cleanCharts();
    expect(JSON.parse(data.get(key)!).map((c: { id: string }) => c.id)).toEqual(
      ["x", "new"],
    );
    expect(data.get("project")).toBe("keep");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("uses a single turbulence legend and keeps all height tables in report output", () => {
  const run = fixture("turbulence");
  run.outputs["turbulence-hourly"] = {
    ...run.outputs.turbulence,
    title: "turbulence-hourly",
  };
  Object.assign(run.outputs.turbulence.rows![0], {
    bin: 15,
    count: 10,
    mean: 0.11,
    representative: 0.15,
    sufficient_samples: false,
  });
  run.outputs.turbulence.summary = {
    channels: [{ channel: "80m", mean_ti: 0.1234 }],
  };
  const props = { run, outputId: "turbulence", output: run.outputs.turbulence };
  const view = renderToStaticMarkup(<InteractiveResultView {...props} />);
  expect(view.match(/aria-pressed="true"/g)).toHaveLength(4);
  expect(view.match(/aria-pressed="false"/g)).toHaveLength(3);
  expect(view.indexOf("逐小时最大湍流")).toBeGreaterThan(
    view.indexOf("分风速档统计"),
  );
  expect(view.indexOf("各高度湍流强度汇总")).toBeLessThan(
    view.indexOf("样本阈值"),
  );
  expect(view).not.toContain("每小时取有效");
  expect(view).toContain("各高度湍流强度汇总");
  const hourly = renderToStaticMarkup(
    <InteractiveResultView
      {...props}
      outputId="turbulence-hourly"
      output={run.outputs["turbulence-hourly"]}
    />,
  );
  expect(hourly).toContain("仅供核查");
  const state = createWorkspace();
  state.analysisRuns[state.activeTowerId] = run;
  const choices = renderToStaticMarkup(
    <WorkspaceReportExport state={state} projectName="测试" />,
  );
  expect(choices).not.toContain("turbulence-hourly");
  expect(choices).toContain("湍流强度分析");
  expect(view).not.toMatch(/应用阈值|ww-iec-options/);
  const report = renderToStaticMarkup(
    <InteractiveResultView {...props} exportMode />,
  );
  expect(report.match(/ww-tier-chart/g)).toHaveLength(2);
  expect(report).toContain("0.1234");
  expect(report).toContain("不足");
  expect(report).toContain("15 m/s 代表 TI");
  expect(report).not.toContain("逐小时最大湍流");
  expect(report).not.toContain("ww-chart-data");
  expect(report).not.toContain("aria-pressed");
});

it("restricts both effective coverage tables to five mean quantities", () => {
  const run = fixture("completeness");
  const output = run.outputs.completeness;
  output.rows = [
    "speed",
    "direction",
    "temperature",
    "humidity",
    "pressure",
    "power_density",
    "speed",
  ].map((quantity, i) => ({
    quantity,
    channel: "test-" + i,
    statistic: i === 6 ? "std" : "mean",
    raw_records: 100,
    qc_valid: 80,
    annual_expected: 100,
    annual_valid: 70,
  }));
  const html = renderToStaticMarkup(
    <InteractiveResultView run={run} output={output} outputId="completeness" />,
  );
  const effective = html.split("</details>").slice(1, 3);
  expect(effective).toHaveLength(2);
  for (const part of effective) {
    expect(part).toContain("5 个通道");
    expect(part).toContain("test-3");
    expect(part).not.toMatch(/test-[56]/);
  }
});

it("collapses coverage summaries but exports all three tables", () => {
  const run = fixture("completeness");
  const output = run.outputs.completeness;
  Object.assign(output.rows![0], {
    channel: "80m Avg m/s",
    raw_records: 100,
    raw_valid: 90,
    expected: 100,
    qc_valid: 85,
    annual_valid: 80,
    annual_expected: 100,
  });
  const props = { run, outputId: "completeness", output, towerName: "T1" };
  const view = renderToStaticMarkup(<InteractiveResultView {...props} />);
  expect(view.match(/<details/g)).toHaveLength(3);
  expect(view).toContain("90.00%");
  const report = renderToStaticMarkup(
    <InteractiveResultView {...props} exportMode />,
  );
  expect(report).not.toContain("<details");
  expect(report.match(/<table/g)).toHaveLength(3);
});

it("keeps feasibility inputs out of charts and isolates saved estimates by tower and run", () => {
  const state = createWorkspace();
  const id = state.activeTowerId;
  state.analysisRuns[id] = fixture("monthly");
  const record = {
    runId: "scope-test",
    fields: {},
    pressure: true,
    station: true,
    place: "",
    wind: "",
    origin: "",
    result: {
      station: null,
      bases: {},
      rows: [
        {
          height: 90,
          methods: { 极值Ⅰ型: 31.21, 风压法: 34.76 },
          method: "风压法",
          maximum: 34.76,
          gust: null,
          standard: 34.76,
          wind_class: "III",
        },
      ],
    },
  };
  const render = () =>
    renderToStaticMarkup(
      <ResultsWorkspace
        state={state}
        onChange={vi.fn()}
        onNotice={vi.fn()}
        onConfigure={vi.fn()}
        galleryTarget={{ filter: "all", activeId: "feasibility-extreme" }}
      />,
    );
  state.feasibilityByTower = { other: record };
  expect(render()).not.toContain("34.76");
  state.feasibilityByTower[id] = record;
  const html = render();
  expect(html).toContain("31.21");
  expect(html).toContain("34.76");
  expect(html).not.toContain("查询风压库");
  record.runId = "old";
  expect(render()).not.toContain("34.76");
});

it("uses sector and layout dropdowns without zoom or axis controls", async () => {
  const { CorrelationBoard } = await import("./CorrelationBoard");
  const html = renderToStaticMarkup(
    <CorrelationBoard rows={[]} sectors={16} busy={false} change={vi.fn()} />,
  );
  expect(html.match(/<select/g)).toHaveLength(2);
  expect(html).toContain('value="compact" selected="">紧凑');
  expect(html).toContain("全风向");
  expect(html).not.toContain('type="range"');
  expect(html).not.toContain("统一坐标轴");
});

it("keeps same-color series and legend keys independent in preview and saved exports", () => {
  const run = fixture("monthly");
  const html =
    '<svg><path stroke="#4F81BD" data-color-key="windSpeed"/><path data-color-key="ti" stroke="#4F81BD"/><rect data-color-key="ti" fill="rgb(79, 129, 189)"/></svg>';
  rememberPreview(run, "monthly", {
    run_id: run.id,
    output_id: "monthly",
    title: "test",
    html,
  });
  expect(
    previewFor(run, "monthly", { ...classicColors, ti: "#123456" })?.html,
  ).toBe(
    html
      .replace('stroke="#4F81BD"/>', 'stroke="#123456"/>')
      .replace("rgb(79, 129, 189)", "#123456"),
  );
  expect(
    savedSnapshot(
      {
        id: "old",
        title: "TI",
        config: { outputId: "turbulence" },
        html: '<path stroke="#4F81BD"/>',
      },
      { ...classicColors, ti: "#123456" },
    ),
  ).toBe('<path stroke="#123456"/>');
  const colors = palettes.colorblind;
  const chart = {
    id: "a",
    title: "test",
    config: {},
    colors,
    html: '<path data-color-key="windPower" stroke="#D55E00"/><rect data-color-key="compareSeries" fill="#D55E00"/>',
  };
  expect(savedSnapshot(chart, { ...colors, compareSeries: "#123456" })).toBe(
    chart.html.replace('fill="#D55E00"', 'fill="#123456"'),
  );
  expect(
    savedSnapshot(
      { ...chart, html: `<path stroke="${colors.windSpeed}"/>` },
      classicColors,
    ),
  ).toBe('<path stroke="#4F81BD"/>');
  expect(
    savedSnapshot(
      { ...chart, colors: undefined, html: '<path stroke="#4F81BD"/>' },
      colors,
    ),
  ).toBe(`<path stroke="${colors.windSpeed}"/>`);
});
