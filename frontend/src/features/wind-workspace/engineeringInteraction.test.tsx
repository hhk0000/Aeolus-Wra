import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { createWorkspace, type SourceFile } from "./model";
import { concurrentSources } from "./concurrentSources";
import { engineeringStatus } from "./engineeringNavigation";
import { regressionEquation } from "./resultFormatting";
import { readingDefault, RoseStyleContext } from "../../app/chartReading";
import ConcurrentSetup from "./ConcurrentSetup";
import { ConcurrentCharts } from "./ConcurrentCharts";
import { ConcurrentRoses } from "./ConcurrentRoses";
import { CorrelationBoard } from "./CorrelationBoard";
import { InteractiveResultView } from "./InteractiveResultView";
import type { Run, RunOutput } from "./api";

it("同期曲线一键恢复，玫瑰图按指标显示来源图例并提供各月选择", () => {
  const roses = { direction: [[], []], energy: [[], []] };
  const html = renderToStaticMarkup(
    <ConcurrentCharts
      result={{
        id: "comparison",
        timezone: "UTC",
        start: 0,
        end: 7200,
        metrics: {
          direction: {
            counts: [1, 1],
            visible: 1,
            paired: 1,
            points: [[60, 40, 50, 1, 1]],
          },
        },
        config: { paired_only: true, aggregation: "hourly" },
        monthly_metrics: {},
        monthly_roses: Array(12).fill(roses),
        summary: { ...roses, monthly_speed: [], stages: ["qc", "reference"] },
      }}
    />,
  );
  expect(html).toContain("恢复默认");
  expect(html).not.toContain("放大 ×2");
  expect(html).toContain("12 个月");
  expect(html).toContain("12 月");
  expect(html.match(/测风塔风向/g)).toHaveLength(2);
  expect(html.match(/中尺度风向/g)).toHaveLength(2);
  expect(html).toContain("中尺度风能");
  expect(html).toContain("测风塔风能");
  expect(html).toContain("全年风能频率玫瑰");
  expect(html).toContain('class="ww-monthly-roses"');
  expect(html.indexOf("全年风能频率玫瑰")).toBeLessThan(
    html.indexOf("ww-monthly-roses"),
  );
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(9);
  expect(html).not.toContain('stroke-dasharray="7 4"');
});

it("隐藏一组时全年和各月仅绘制另一组，仍保留可恢复的图例", () => {
  const rows = [
    { label: "N", degrees: 0, frequency: 100, energy_frequency: 100 },
  ];
  const roses = { direction: [rows, rows], energy: [rows, rows] };
  const legend = [
    { name: "测风塔（A）", color: "#4472A6" },
    { name: "中尺度（B）", color: "#D99554" },
  ];
  for (const style of ["line", "filled"] as const) {
    const html = renderToStaticMarkup(
      <RoseStyleContext.Provider value={style}>
        <ConcurrentRoses
          annual={roses}
          months={Array(12).fill(roses)}
          legend={legend}
          hidden={null}
          onToggle={() => {}}
        />
      </RoseStyleContext.Provider>,
    );
    const polygons = html.match(/<polygon[^>]+>/g) ?? [];
    for (const color of ["#4472A6", "#D99554", "#278579", "#9270B5"]) {
      const lines = polygons.filter((tag) =>
        tag.includes('stroke="' + color + '"'),
      );
      expect(lines).toHaveLength(
        ["#278579", "#9270B5"].includes(color) ? 1 : 13,
      );
      for (const line of lines)
        expect(line).toContain(
          'fill="' + (style === "filled" ? color : "none") + '"',
        );
    }
  }
  for (const hidden of [0, 1]) {
    const html = renderToStaticMarkup(
      <ConcurrentRoses
        annual={roses}
        months={Array(12).fill(roses)}
        legend={legend}
        hidden={hidden}
        onToggle={() => {}}
      />,
    );
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(4);
    expect(html).not.toContain('stroke="' + legend[hidden].color + '"');
    expect(html).toContain('stroke="' + legend[1 - hidden].color + '"');
    expect(html.match(/<figure/g)).toHaveLength(14);
  }
});

function file(
  id: string,
  kind: SourceFile["kind"],
  heights: number[],
  towerId: string | null = "tower-1",
) {
  return {
    id,
    kind,
    towerId,
    file: { name: id },
    dataset: {
      id,
      start: "2023-01-01T00:00:00Z",
      end_exclusive: "2024-01-01T00:00:00Z",
      options: {
        timezone: "UTC",
        interval_minutes: kind === "reference" ? 60 : 10,
      },
      channels: heights.map((height) => ({
        quantity: "speed",
        statistic: "mean",
        height,
        name: "WS" + height,
        id: id + height,
      })),
    },
  } as SourceFile;
}
it("matches measured QC and shared reference at their highest common layer", () => {
  const state = createWorkspace();
  state.files = [
    file("r", "raw", [100]),
    file("q", "qc", [110, 100, 80]),
    file("ref", "reference", [120, 100, 80], null),
  ];
  const p = concurrentSources(state, {}, {});
  expect(p.chosen.speed).toEqual({ a: "q100", b: "ref100" });
  expect(engineeringStatus(state).data).toBe("已解析 3 份");
  const html = renderToStaticMarkup(
    <ConcurrentSetup
      state={state}
      onChange={() => {}}
      onNotice={() => {}}
      onViewResult={() => {}}
    />,
  );
  expect(html).toContain("同期对比分析");
  expect(html).toContain('value="hourly" selected');
});
it("offers only other layers for a single dataset", () => {
  const s = createWorkspace();
  s.files = [file("q", "qc", [100, 80])];
  expect(concurrentSources(s, {}, {}).chosen.speed).toEqual({
    a: "q100",
    b: "q80",
  });
  expect(
    concurrentSources(s, { speed: "q80" }, { speed: "q80" }).chosen.speed.b,
  ).toBe("q100");
});
it("retains tower separation and prioritizes overlap", () => {
  const s = createWorkspace();
  const ref = file("ref", "reference", [100], null);
  ref.dataset!.start = "2024-01-01T00:00:00Z";
  s.files = [file("q", "qc", [100]), file("r", "raw", [100]), ref];
  expect(concurrentSources(s, {}, {}).right.id).toBe("r");
  s.scenario = "multi";
  s.files.push(file("b", "qc", [100], "other"));
  expect(concurrentSources(s, {}, { fileId: "r" }).right.id).toBe("b");
});
it("shows signed regression equations without inventing absent fits", () => {
  expect(regressionEquation({ slope: 1, intercept: -2 })).toBe("y = 1x − 2");
  expect(regressionEquation({ slope: null, intercept: 0 })).toBe("—");
  const html = renderToStaticMarkup(
    <CorrelationBoard
      rows={[{ label: "N", slope: 0.8833, intercept: 1.7308 }]}
      busy={false}
      sectors={16}
      change={() => {}}
    />,
  );
  expect(html).toContain("回归方程");
  expect(html).toContain("y = 0.8833x + 1.7308");
  expect(readingDefault.densityMinimum).toBe(0.7);
});
it.each(["raw-records", "completeness"])(
  "opens %s coverage on entry",
  (outputId) => {
    const output = {
      title: "完整率",
      method: "completeness",
      status: "ready",
      rows: [
        {
          channel: "WS",
          quantity: "speed",
          raw_records: 10,
          valid_count: 9,
          expected_count: 10,
          qc_valid: 8,
        },
      ],
    } as RunOutput;
    const run = {
      id: "test",
      outputs: { [outputId]: output },
      config: {},
      sources: {},
    } as unknown as Run;
    const html = renderToStaticMarkup(
      <InteractiveResultView
        run={run}
        output={output}
        outputId={outputId}
        qcCompletenessOnly={outputId === "completeness"}
      />,
    );
    expect(html).toContain('<details open=""');
  },
);
