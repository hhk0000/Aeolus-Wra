import { download, rasterize } from "./reportDownload";
import { copyFigure } from "./reportSnapshot";

type Row = Record<string, unknown>;

export interface FeasibilityKpi {
  label: string;
  value: string;
  unit?: string;
}

export interface FeasibilityMatrix {
  caption: string;
  cornerLabel: string;
  columns: { label: string; isSummary?: boolean }[];
  rows: { label: string; values: string[] }[];
  dataCount: number;
}

const NICE_STEPS = [
  0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50,
  100,
];

/**
 * Compute tight, human-friendly axis bounds for quantities whose values sit far
 * from zero (e.g. air density ~ 0.95–1.25 kg/m³), preventing flat-line charts.
 */
export function computeTightDensityRange(
  values: number[],
  segments = 5,
): { lower: number; upper: number; step: number } {
  const finite = values.filter((v) => Number.isFinite(v));
  if (!finite.length) return { lower: 0.9, upper: 1.3, step: 0.08 };
  const minVal = Math.min(...finite);
  const maxVal = Math.max(...finite);
  const span = Math.max(0.04, (maxVal - minVal) * 1.45);
  const rawStep = span / segments;
  const step = NICE_STEPS.find((s) => s >= rawStep) ?? 0.1;
  const lower = Number(
    Math.max(0, Math.floor((minVal - step * 0.55) / step) * step).toFixed(4),
  );
  const upper = Number((lower + step * segments).toFixed(4));
  const finalUpper =
    upper < maxVal + step * 0.2 ? Number((upper + step).toFixed(4)) : upper;
  return { lower, upper: finalUpper, step };
}

export function buildFeasibilityKpis(
  outputId: string,
  subset: Row[],
  fit?: Row,
): FeasibilityKpi[] {
  if (!subset.length) return [];

  if (outputId === "monthly" || outputId === "hourly") {
    const valid = subset
      .map((row) => ({
        label:
          outputId === "monthly"
            ? `${String(row.period ?? "")} 月`
            : `${String(row.period ?? "")} 时`,
        speed: Number(row.mean_speed),
        power: Number(row.power_density),
      }))
      .filter((item) => Number.isFinite(item.speed));
    if (!valid.length) return [];
    const avgSpeed =
      valid.reduce((sum, item) => sum + item.speed, 0) / valid.length;
    const powers = valid.filter((item) => Number.isFinite(item.power));
    const avgPower = powers.length
      ? powers.reduce((sum, item) => sum + item.power, 0) / powers.length
      : undefined;
    const peak = valid.reduce((a, b) => (b.speed > a.speed ? b : a));
    const low = valid.reduce((a, b) => (b.speed < a.speed ? b : a));
    return [
      {
        label: outputId === "monthly" ? "年平均风速" : "平均风速",
        value: avgSpeed.toFixed(2),
        unit: "m/s",
      },
      {
        label: outputId === "monthly" ? "年平均风功率密度" : "平均风功率密度",
        value: avgPower !== undefined ? avgPower.toFixed(1) : "—",
        unit: "W/m²",
      },
      {
        label: outputId === "monthly" ? "最大风速月份" : "峰值时段",
        value: peak.label,
        unit: `${peak.speed.toFixed(2)} m/s`,
      },
      {
        label: outputId === "monthly" ? "最小风速月份" : "谷值时段",
        value: low.label,
        unit: `${low.speed.toFixed(2)} m/s`,
      },
    ];
  }

  if (outputId === "frequency") {
    const freqRows = subset.filter((r) => Number.isFinite(Number(r.frequency)));
    const energyRows = subset.filter((r) =>
      Number.isFinite(Number(r.energy_frequency)),
    );
    const peakFreq = freqRows.length
      ? freqRows.reduce((a, b) =>
          Number(b.frequency) > Number(a.frequency) ? b : a,
        )
      : undefined;
    const peakEnergy = energyRows.length
      ? energyRows.reduce((a, b) =>
          Number(b.energy_frequency) > Number(a.energy_frequency) ? b : a,
        )
      : undefined;
    return [
      {
        label: "主导风速区间",
        value: peakFreq ? `${String(peakFreq.bin ?? "")} m/s` : "—",
        unit: peakFreq
          ? `${Number(peakFreq.frequency).toFixed(2)}%`
          : undefined,
      },
      {
        label: "主导风能区间",
        value: peakEnergy ? `${String(peakEnergy.bin ?? "")} m/s` : "—",
        unit: peakEnergy
          ? `${Number(peakEnergy.energy_frequency).toFixed(2)}%`
          : undefined,
      },
      {
        label: "有效风速档数",
        value: String(freqRows.length),
        unit: "档",
      },
    ];
  }

  if (outputId === "weibull" && fit) {
    const k = Number(fit.k);
    const c = Number(fit.c);
    const positive = Number(fit.positive_count ?? fit.count);
    const zeroFrac = Number(fit.zero_fraction);
    const items: FeasibilityKpi[] = [
      {
        label: "形状参数 k",
        value: Number.isFinite(k) ? k.toFixed(3) : "—",
      },
      {
        label: "尺度参数 A",
        value: Number.isFinite(c) ? c.toFixed(3) : "—",
        unit: "m/s",
      },
    ];
    if (Number.isFinite(positive)) {
      items.push({
        label: "正风速样本",
        value: positive.toLocaleString("zh-CN"),
        unit: "条",
      });
    }
    if (Number.isFinite(zeroFrac)) {
      items.push({
        label: "零风速比例",
        value: `${(zeroFrac * 100).toFixed(2)}%`,
      });
    }
    return items;
  }

  return [];
}

export function buildFeasibilityMatrix(
  outputId: string,
  subset: Row[],
): FeasibilityMatrix | null {
  if (!subset.length) return null;

  if (outputId === "monthly" || outputId === "hourly") {
    const isMonthly = outputId === "monthly";
    const cols = subset.map((row) => ({
      label: isMonthly
        ? `${String(row.period ?? "")}月`
        : `${String(row.period ?? "")}时`,
    }));
    const speeds = subset.map((r) => Number(r.mean_speed));
    const powers = subset.map((r) => Number(r.power_density));
    const validSpeeds = speeds.filter(Number.isFinite);
    const validPowers = powers.filter(Number.isFinite);
    const avgSpeed = validSpeeds.length
      ? (
          validSpeeds.reduce((sum, v) => sum + v, 0) / validSpeeds.length
        ).toFixed(2)
      : "—";
    const avgPower = validPowers.length
      ? (
          validPowers.reduce((sum, v) => sum + v, 0) / validPowers.length
        ).toFixed(1)
      : "—";
    return {
      caption: isMonthly
        ? "风速与风功率密度月变化统计明细"
        : "风速与风功率密度日变化统计明细",
      cornerLabel: isMonthly ? "月份" : "时段",
      columns: [
        ...cols,
        { label: isMonthly ? "全年平均" : "平均", isSummary: true },
      ],
      rows: [
        {
          label: "平均风速 (m/s)",
          values: [
            ...speeds.map((v) => (Number.isFinite(v) ? v.toFixed(2) : "—")),
            avgSpeed,
          ],
        },
        {
          label: "风功率密度 (W/m²)",
          values: [
            ...powers.map((v) => (Number.isFinite(v) ? v.toFixed(1) : "—")),
            avgPower,
          ],
        },
      ],
      dataCount: subset.length,
    };
  }

  if (outputId === "frequency") {
    return {
      caption: "风速与风能频率统计明细",
      cornerLabel: "风速区间 (m/s)",
      columns: subset.map((row) => ({ label: String(row.bin ?? "") })),
      rows: [
        {
          label: "风速分布频率",
          values: subset.map((row) => {
            const v = Number(row.frequency);
            return Number.isFinite(v) ? `${v.toFixed(2)}%` : "—";
          }),
        },
        {
          label: "风功率分布频率",
          values: subset.map((row) => {
            const v = Number(row.energy_frequency);
            return Number.isFinite(v) ? `${v.toFixed(2)}%` : "—";
          }),
        },
      ],
      dataCount: subset.length,
    };
  }

  if (outputId === "weibull") {
    return {
      caption: "Weibull 风速分布统计明细",
      cornerLabel: "风速区间 (m/s)",
      columns: subset.map((row) => ({ label: String(row.bin ?? "") })),
      rows: [
        {
          label: "实测风速频率",
          values: subset.map((row) => {
            const v = Number(row.frequency);
            return Number.isFinite(v) ? `${v.toFixed(2)}%` : "—";
          }),
        },
        {
          label: "Weibull 拟合频率",
          values: subset.map((row) => {
            const v = Number(row.fitted_frequency);
            return Number.isFinite(v) ? `${v.toFixed(2)}%` : "—";
          }),
        },
        {
          label: "拟合偏差",
          values: subset.map((row) => {
            const emp = Number(row.frequency);
            const fit = Number(row.fitted_frequency);
            if (!Number.isFinite(emp) || !Number.isFinite(fit)) return "—";
            const diff = emp - fit;
            return `${diff >= 0 ? "+" : ""}${diff.toFixed(2)}%`;
          }),
        },
      ],
      dataCount: subset.length,
    };
  }

  return null;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function matrixToCsv(matrix: FeasibilityMatrix): string {
  const header = [
    matrix.cornerLabel,
    ...matrix.columns.map((col) => col.label),
  ].map(escapeCsvCell);
  const lines = [
    header.join(","),
    ...matrix.rows.map((row) =>
      [row.label, ...row.values].map(escapeCsvCell).join(","),
    ),
  ];
  return `\uFEFF${lines.join("\r\n")}`;
}

export function downloadMatrixCsv(matrix: FeasibilityMatrix, filename: string) {
  const csv = matrixToCsv(matrix);
  download(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    `${filename}.csv`,
  );
}

export function downloadPlotSvg(svg: SVGSVGElement, filename: string) {
  const copy = copyFigure(svg, filename).querySelector("svg") ?? svg;
  const clone = copy.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const xml = new XMLSerializer().serializeToString(clone);
  download(
    new Blob([xml], { type: "image/svg+xml;charset=utf-8" }),
    `${filename}.svg`,
  );
}

export async function downloadPlotPng(svg: SVGSVGElement, filename: string) {
  const copy = copyFigure(svg, filename).querySelector("svg") ?? svg;
  const png = await rasterize(copy, 2400);
  download(png, `${filename}.png`);
}
