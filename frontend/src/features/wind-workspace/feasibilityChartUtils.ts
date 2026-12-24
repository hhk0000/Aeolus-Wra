import { download, rasterize } from "./reportDownload";
import { copyFigure } from "./reportSnapshot";

type Row = Record<string, unknown>;

export interface FeasibilityKpi {
  label: string;
  value: string;
  unit?: string;
  badge?: boolean;
}

export interface FeasibilityMatrix {
  caption: string;
  cornerLabel: string;
  columns: {
    label: string;
    title?: string;
    isSummary?: boolean;
    isKey?: boolean;
  }[];
  rows: { label: string; values: string[] }[];
  dataCount: number;
}

const NICE_STEPS = [
  0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.3, 0.5, 1, 2, 2.5, 5, 10, 20, 25,
  30, 50, 100,
];

/**
 * Compute tight, human-friendly axis bounds for quantities whose values sit far
 * from zero (kept for backwards compatibility and tests).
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

/**
 * Compute clean zero-based upper bound and ticks so charts starting at 0 never
 * show awkward ticks like 4.1, 0.28, or 110/83/55/28.
 */
export function computeZeroBasedRange(
  values: number[],
  segments = 4,
  headroom = 1.1,
): { lower: number; upper: number; step: number; ticks: number[] } {
  const finite = values.filter((v) => Number.isFinite(v) && v >= 0);
  const maxVal = finite.length ? Math.max(...finite) : 1;
  const target = Math.max(1e-6, maxVal * headroom);
  const rawStep = target / segments;
  const step = NICE_STEPS.find((s) => s >= rawStep) ?? Math.ceil(rawStep);
  let upper = Number((step * segments).toFixed(6));
  if (upper < maxVal) {
    upper = Number((Math.ceil(maxVal / step) * step).toFixed(6));
  }
  const count = Math.max(1, Math.round(upper / step));
  const ticks = Array.from({ length: count + 1 }, (_, i) =>
    Number((i * step).toFixed(6)),
  );
  return { lower: 0, upper, step, ticks };
}

export function classifyIecTurbulence(i15?: number): string {
  if (i15 == null || !Number.isFinite(i15)) return "—";
  if (i15 <= 0.12) return "IEC C 级 (≤ 0.12)";
  if (i15 <= 0.14) return "IEC B 级 (≤ 0.14)";
  if (i15 <= 0.16) return "IEC A 级 (≤ 0.16)";
  return "超 IEC A 级 (> 0.16)";
}

export function buildFeasibilityKpis(
  outputId: string,
  subset: Row[],
  fit?: Row,
  extra?: { summary?: Record<string, unknown>; means?: Row[] },
): FeasibilityKpi[] {
  if (outputId === "shear" && extra?.summary) {
    const summary = extra.summary;
    const alpha = Number(summary.alpha);
    const r2 = Number(summary.r_squared);
    const profile = (summary.profile ?? []) as { height: number }[];
    const heights = profile
      .map((p) => Number(p.height))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const hourlyAlphas = subset
      .filter((r) => String(r.group ?? "").startsWith("时"))
      .map((r) => Number(r.alpha))
      .filter(Number.isFinite);
    const items: FeasibilityKpi[] = [
      {
        label: "综合风切变指数 α",
        value: Number.isFinite(alpha) ? alpha.toFixed(4) : "—",
      },
      {
        label: "对数拟合优度 R²",
        value: Number.isFinite(r2) ? r2.toFixed(4) : "—",
      },
      {
        label: "参与拟合高度",
        value:
          heights.length >= 2
            ? `${heights[0]}–${heights[heights.length - 1]}`
            : heights.length === 1
              ? String(heights[0])
              : "—",
        unit: heights.length ? `m · ${heights.length} 层` : undefined,
      },
    ];
    if (hourlyAlphas.length >= 2) {
      items.push({
        label: "昼夜切变极差",
        value: `${Math.min(...hourlyAlphas).toFixed(3)}–${Math.max(...hourlyAlphas).toFixed(3)}`,
      });
    }
    return items;
  }

  if (!subset.length) return [];

  if (outputId === "density") {
    const valid = subset
      .map((row) => ({
        period: String(row.period ?? ""),
        rho: Number(row.density),
        temp: Number(row.temperature_c),
        press: Number(row.pressure_pa),
      }))
      .filter((item) => Number.isFinite(item.rho));
    if (!valid.length) return [];
    const avgRho =
      valid.reduce((sum, item) => sum + item.rho, 0) / valid.length;
    const peak = valid.reduce((a, b) => (b.rho > a.rho ? b : a));
    const low = valid.reduce((a, b) => (b.rho < a.rho ? b : a));
    const temps = valid.map((v) => v.temp).filter(Number.isFinite);
    const presses = valid.map((v) => v.press).filter(Number.isFinite);
    const avgTemp = temps.length
      ? temps.reduce((a, b) => a + b, 0) / temps.length
      : undefined;
    const avgPress = presses.length
      ? presses.reduce((a, b) => a + b, 0) / presses.length / 1000
      : undefined;
    return [
      {
        label: "年平均空气密度",
        value: avgRho.toFixed(3),
        unit: "kg/m³",
      },
      {
        label: "最高月份",
        value: `${peak.period} 月`,
        unit: `${peak.rho.toFixed(3)} kg/m³`,
      },
      {
        label: "最低月份",
        value: `${low.period} 月`,
        unit: `${low.rho.toFixed(3)} kg/m³`,
      },
      {
        label: "年平均气温 / 气压",
        value: avgTemp !== undefined ? avgTemp.toFixed(1) : "—",
        unit:
          avgPress !== undefined
            ? `°C · ${avgPress.toFixed(1)} kPa`
            : avgTemp !== undefined
              ? "°C"
              : undefined,
      },
    ];
  }

  if (outputId === "turbulence") {
    const bin15 = subset.find((r) => Number(r.bin) === 15);
    const rep15 = bin15 ? Number(bin15.representative) : NaN;
    const mean15 = bin15 ? Number(bin15.mean) : NaN;
    const count15 = bin15 ? Number(bin15.count) : NaN;
    const sufficient = bin15?.sufficient_samples;
    return [
      {
        label: "15 m/s 代表湍流 (I₁₅)",
        value: Number.isFinite(rep15) ? rep15.toFixed(3) : "—",
      },
      {
        label: "IEC 湍流等级判定",
        value: classifyIecTurbulence(rep15),
        badge: Number.isFinite(rep15),
      },
      {
        label: "15 m/s 平均湍流",
        value: Number.isFinite(mean15) ? mean15.toFixed(3) : "—",
      },
      {
        label: "15 m/s 有效样本",
        value: Number.isFinite(count15) ? count15.toLocaleString("zh-CN") : "—",
        unit: Number.isFinite(count15)
          ? sufficient === false
            ? "条 · 偏少"
            : "条 · 充足"
          : undefined,
      },
    ];
  }

  if (outputId === "reference-years") {
    const activeMean = extra?.means?.[0];
    const meanSpeed = activeMean ? Number(activeMean.mean_speed) : NaN;
    const yearsLabel = activeMean ? String(activeMean.years ?? "") : "";
    const concurrent = subset.find((r) => Boolean(r.concurrent));
    const concSpeed = concurrent ? Number(concurrent.mean_speed) : NaN;
    const devPct =
      Number.isFinite(meanSpeed) && meanSpeed > 0 && Number.isFinite(concSpeed)
        ? ((concSpeed - meanSpeed) / meanSpeed) * 100
        : NaN;
    const windYear =
      typeof concurrent?.wind_year === "string" && concurrent.wind_year
        ? concurrent.wind_year
        : Number.isFinite(devPct)
          ? devPct > 2
            ? "大风年"
            : devPct < -2
              ? "小风年"
              : "平风年"
          : "—";
    return [
      {
        label: yearsLabel ? `${yearsLabel} 年中尺度均值` : "长期中尺度均值",
        value: Number.isFinite(meanSpeed) ? meanSpeed.toFixed(3) : "—",
        unit: "m/s",
      },
      {
        label: concurrent
          ? `实测同期均值 (${String(concurrent.period ?? "")})`
          : "实测同期均值",
        value: Number.isFinite(concSpeed) ? concSpeed.toFixed(3) : "—",
        unit: "m/s",
      },
      {
        label: "相对长期偏差",
        value: Number.isFinite(devPct)
          ? `${devPct >= 0 ? "+" : ""}${devPct.toFixed(2)}`
          : "—",
        unit: Number.isFinite(devPct) ? "%" : undefined,
      },
      {
        label: "风年类型判定",
        value: windYear,
        badge: windYear !== "—",
      },
    ];
  }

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
  extra?: { meanSpeed?: number; summaryLabel?: string },
): FeasibilityMatrix | null {
  if (!subset.length) return null;

  if (outputId === "density") {
    const cols = subset.map((row) => ({
      label: `${String(row.period ?? "")}月`,
    }));
    const rhos = subset.map((r) => Number(r.density));
    const temps = subset.map((r) => Number(r.temperature_c));
    const presses = subset.map((r) => Number(r.pressure_pa));
    const avgOf = (arr: number[], digits: number, scale = 1) => {
      const valid = arr.filter(Number.isFinite);
      return valid.length
        ? ((valid.reduce((s, v) => s + v, 0) / valid.length) * scale).toFixed(
            digits,
          )
        : "—";
    };
    const rows: { label: string; values: string[] }[] = [
      {
        label: "空气密度 (kg/m³)",
        values: [
          ...rhos.map((v) => (Number.isFinite(v) ? v.toFixed(3) : "—")),
          avgOf(rhos, 3),
        ],
      },
    ];
    if (temps.some(Number.isFinite)) {
      rows.push({
        label: "气温 (°C)",
        values: [
          ...temps.map((v) => (Number.isFinite(v) ? v.toFixed(2) : "—")),
          avgOf(temps, 2),
        ],
      });
    }
    if (presses.some(Number.isFinite)) {
      rows.push({
        label: "气压 (kPa)",
        values: [
          ...presses.map((v) =>
            Number.isFinite(v) ? (v / 1000).toFixed(2) : "—",
          ),
          avgOf(presses, 2, 0.001),
        ],
      });
    }
    return {
      caption: "逐月空气密度与气象要素明细",
      cornerLabel: "月份",
      columns: [...cols, { label: "全年平均", isSummary: true }],
      rows,
      dataCount: subset.length,
    };
  }

  if (outputId === "turbulence") {
    return {
      caption: "分风速档湍流统计明细（已高亮 15 m/s 关键档）",
      cornerLabel: "风速 (m/s)",
      columns: subset.map((row) => ({
        label: String(row.bin ?? ""),
        isKey: Number(row.bin) === 15,
      })),
      rows: [
        {
          label: "代表 TI",
          values: subset.map((r) => {
            const v = Number(r.representative);
            return Number.isFinite(v) ? v.toFixed(3) : "—";
          }),
        },
        {
          label: "平均 TI",
          values: subset.map((r) => {
            const v = Number(r.mean);
            return Number.isFinite(v) ? v.toFixed(3) : "—";
          }),
        },
        {
          label: "TI 标准差",
          values: subset.map((r) => {
            const v = Number(r.std);
            return Number.isFinite(v) ? v.toFixed(3) : "—";
          }),
        },
        {
          label: "样本数",
          values: subset.map((r) => {
            const v = Number(r.count);
            return Number.isFinite(v) ? String(v) : "—";
          }),
        },
      ],
      dataCount: subset.length,
    };
  }

  if (outputId === "shear-monthly" || outputId === "shear-hourly") {
    const isMonthly = outputId === "shear-monthly";
    const cols = subset.map((r) => ({
      label: isMonthly
        ? `${String(r.period ?? "")}月`
        : `${String(r.period ?? "")}时`,
    }));
    const alphas = subset.map((r) => Number(r.alpha));
    const valid = alphas.filter(Number.isFinite);
    const avg = valid.length
      ? (valid.reduce((s, v) => s + v, 0) / valid.length).toFixed(4)
      : "—";
    return {
      caption: isMonthly ? "逐月风切变统计明细" : "日内逐时风切变统计明细",
      cornerLabel: isMonthly ? "月份" : "时刻",
      columns: [...cols, { label: "平均", isSummary: true }],
      rows: [
        {
          label: "风切变指数 α",
          values: [
            ...alphas.map((v) => (Number.isFinite(v) ? v.toFixed(4) : "—")),
            avg,
          ],
        },
      ],
      dataCount: subset.length,
    };
  }

  if (outputId === "reference-years") {
    const cols = subset.map((r) => {
      const full = String(r.period ?? "");
      const yearMatch = full.match(/\d{4}/);
      return {
        label: yearMatch ? yearMatch[0] : full,
        title: full,
        isKey: Boolean(r.concurrent),
      };
    });
    const speeds = subset.map((r) => Number(r.mean_speed));
    const mean =
      extra?.meanSpeed ??
      (speeds.filter(Number.isFinite).length
        ? speeds.filter(Number.isFinite).reduce((s, v) => s + v, 0) /
          speeds.filter(Number.isFinite).length
        : NaN);
    const summaryLabel = extra?.summaryLabel ?? "长期均值";
    return {
      caption: "逐年风速统计明细",
      cornerLabel: "年份",
      columns: [...cols, { label: summaryLabel, isSummary: true }],
      rows: [
        {
          label: "平均风速 (m/s)",
          values: [
            ...speeds.map((v) => (Number.isFinite(v) ? v.toFixed(2) : "—")),
            Number.isFinite(mean) ? mean.toFixed(2) : "—",
          ],
        },
        {
          label: "距平 (%)",
          values: [
            ...speeds.map((v) => {
              if (!Number.isFinite(v) || !Number.isFinite(mean) || mean <= 0)
                return "—";
              const pct = ((v - mean) / mean) * 100;
              return `${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%`;
            }),
            "0.0%",
          ],
        },
      ],
      dataCount: subset.length,
    };
  }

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
