import { useChartColors } from "../../app/chartReading";
/** Excel/chart-template visual tokens used by every wind chart. */
/**
 * 图表当前确认的默认样式（2026-11-16）。用户未指定新样式时沿用；
 * 用户明确要求其他配色/字号时按用户要求调整，不要自行引入未要求的颜色。
 * 默认：风速 #4F81BD、风功率 #C0504D（虚线）；宋体 10；边框 #808080；
 * 网格 #D9D9D9；图例置顶。详见 .local/handoffs/2026-11-14/图表格式基线.md
 */
export const EXCEL = {
  font: '"Times New Roman", SimSun, "宋体", serif',
  tickSize: 11,
  text: "#404040",
  grid: "#D9D9D9",
  axis: "#808080",
  plotBorder: "#808080",
  marker: 3,
  lineWidth: 2,
};

export function excelSvgProps() {
  return {
    fontFamily: EXCEL.font,
    fontSize: EXCEL.tickSize,
    fontWeight: 700,
    fill: EXCEL.text,
  } as const;
}

export const windAxes = ["mean_speed", "power_density"] as const;
const powerAxisIntervals = 10;
const powerAxisTotalIntervals = powerAxisIntervals + 1;

export function windAxisMaximum(field: string, maximum: number) {
  if (field === "power_density") {
    const base = Math.max(1, Math.ceil(maximum / 100)) * 100;
    const step = Math.max(10, base / powerAxisIntervals);
    return base + step;
  }
  return field === "mean_speed" ? Math.max(1, Math.ceil(maximum)) + 1 : maximum;
}

export function windAxisStep(
  field: (typeof windAxes)[number],
  maximum: number,
) {
  return field === "power_density"
    ? Math.max(10, maximum / powerAxisTotalIntervals)
    : 1;
}

export const frequencyTickStep = 2;

export function frequencyAxisMaximum(maximum: number) {
  return (
    Math.max(
      frequencyTickStep,
      Math.ceil(maximum / frequencyTickStep) * frequencyTickStep,
    ) + frequencyTickStep
  );
}

export function useSeries() {
  const c = useChartColors();
  const palette = [c.windSpeed, c.windPower, c.iecB, c.iecC, c.tiMean, c.tiStd];
  const fields: Record<string, string> = {
    mean_speed: c.windSpeed,
    frequency: c.windSpeed,
    density: c.windSpeed,
    power_density: c.windPower,
    energy_frequency: c.windPower,
    fitted_frequency: c.fitLine,
    representative: c.ti,
    IEC_A: c.iecA,
    IEC_B: c.iecB,
    IEC_C: c.iecC,
    mean: c.tiMean,
    std: c.tiStd,
    characteristic: c.tiCharacteristic,
  };
  return {
    palette,
    seriesColor: (field: string, index: number) =>
      fields[field] ?? palette[index % palette.length],
  };
}
