import { it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  loadReadingSettings,
  classicColors,
  ChartPaletteContext,
  palettes,
} from "./chartReading";
import { Plot } from "../features/wind-workspace/InteractiveResultView";
import { RoseChart } from "../features/wind-workspace/RoseChart";
import { ConcurrentCharts } from "../features/wind-workspace/ConcurrentCharts";
it("旧配置保持字号，非法颜色单独回退", () => {
  try {
    const getItem = vi.fn(() => JSON.stringify({ axis: 110 }));
    vi.stubGlobal("localStorage", { getItem });
    expect(loadReadingSettings()).toMatchObject({
      axis: 110,
      paletteId: "classic",
      colors: classicColors,
    });
    getItem.mockReturnValue(
      JSON.stringify({
        paletteId: "custom",
        colors: { windSpeed: "#123abc", windPower: "red" },
      }),
    );
    expect(loadReadingSettings().colors).toMatchObject({
      windSpeed: "#123ABC",
      windPower: classicColors.windPower,
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
it("共用配色同时覆盖双轴与玫瑰并允许报告局部切回经典", () => {
  const chart = (
    <Plot
      rows={[{ period: 1, mean_speed: 5, power_density: 120 }]}
      fields={["mean_speed", "power_density"]}
      title="月变化"
      outputId="monthly"
    />
  );
  const html = renderToStaticMarkup(
    <ChartPaletteContext.Provider value={palettes.tech}>
      {chart}
      <RoseChart
        title="风能"
        energy
        rows={Array.from({ length: 16 }, (_, i) => ({
          degrees: i * 22.5,
          label: String(i),
          energy_frequency: 6.25,
        }))}
      />
      <ChartPaletteContext.Provider value={classicColors}>
        {chart}
      </ChartPaletteContext.Provider>
    </ChartPaletteContext.Provider>,
  );
  for (const value of [
    palettes.tech.windSpeed,
    palettes.tech.windPower,
    palettes.tech.windEnergyRose,
    classicColors.windSpeed,
    classicColors.windPower,
  ])
    expect(html).toContain(value);
});
it("同期双指标共用图例、刻度和滑动条", () => {
  const series = {
    points: [[10, 3, 7, 0, 0] as [number, number, number, number, number]],
    visible: 1,
    counts: [1, 1] as [number, number],
    paired: 1,
  };
  const html = renderToStaticMarkup(
    <ConcurrentCharts
      result={{
        id: "test",
        start: 0,
        end: 7200,
        timezone: "UTC",
        metrics: { speed: series, direction: series },
        monthly_metrics: {},
        config: { aggregation: "hourly", paired_only: true },
        summary: {
          direction: [[], []],
          energy: [[], []],
          stages: ["result", "reference"],
          monthly_speed: [Array(13).fill(3), Array(13).fill(7)],
        },
      }}
    />,
  );
  expect(html.match(/class="ww-time-track"/g)).toHaveLength(1);
  expect(html.match(/class="ww-concurrent-readout"/g)).toHaveLength(1);
  expect(html.match(/class="ww-concurrent-zoom-target"/g)).toHaveLength(2);
  expect(html).toContain("仅风向");
});
