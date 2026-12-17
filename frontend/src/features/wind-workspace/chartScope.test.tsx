import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { InteractiveResultView } from "./InteractiveResultView";
import type { Run } from "./api";
import { createWorkspace } from "./model";
import WorkspaceReportExport from "./WorkspaceReportExport";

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
    })),
    summary: {},
  };
  return {
    id: "scope-test",
    config: { aggregation: "10min" },
    outputs: { [id]: output },
  } as unknown as Run;
}
it.each(["monthly", "hourly", "weibull"])(
  "keeps report actions out of %s",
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
    expect(html).toContain("风速高度");
    expect(html).not.toContain("全部高度分图");
    expect(html).toContain("80 m");
    expect(html.match(/ww-tier-chart/g)).toHaveLength(1);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('<details class="ww-chart-data">');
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
  const props = { run, outputId: "turbulence", output: run.outputs.turbulence };
  const view = renderToStaticMarkup(<InteractiveResultView {...props} />);
  expect(view.match(/aria-pressed="true"/g)).toHaveLength(4);
  expect(view.match(/aria-pressed="false"/g)).toHaveLength(3);
  expect(view).not.toMatch(/应用阈值|ww-iec-options/);
  const report = renderToStaticMarkup(
    <InteractiveResultView {...props} exportMode />,
  );
  expect(report.match(/ww-tier-chart/g)).toHaveLength(2);
  expect(report).not.toContain("ww-chart-data");
  expect(report).not.toContain("aria-pressed");
});
