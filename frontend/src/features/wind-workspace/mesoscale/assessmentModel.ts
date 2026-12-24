import { type ArchivedReport, assessmentFiles } from "../assessmentHistory";
import { type CustomEnergyLoss } from "../energySensitivity";
import {
  type EnergyFile,
  type EnergySettings,
  type KMZFile,
  type KMZMatch,
} from "../energyResultModel";
import { type WeibullMethod } from "../weibullMethods";

export type Source = {
  id: string;
  name: string;
  height: number;
  first: string;
  last: string;
  coordinates: { lat?: number; lon?: number };
  coordinates_source?: "metadata" | "filename" | null;
  coverage_error?: string | null;
  rolling_window?: boolean;
  calculation_version?: number;
  year_periods?: [string, string][];
  window_start?: string;
  window_end?: string;
  start_year?: number;
  end_year?: number;
  window_years?: number;
  year_coverage?: {
    year: number;
    valid_count: number;
    expected_count: number;
  }[];
  interval_minutes?: number;
  density_period?: number | null;
  year?: number;
  mean_speed?: number;
  annual?: number[];
  monthly_labels?: string[];
  annual_monthly?: (number | null)[][];
  annual_monthly_variance?: (number | null)[];
  long_term_monthly?: (number | null)[];
  deviation?: number;
  density_by_year?: Record<string, number>;
  density_constant?: number | null;
  temperature_by_year?: Record<string, number>;
  temperature_period?: number | null;
};

export function applyAssessmentChange(
  current: Assessment,
  values: Partial<Assessment>,
): Assessment {
  const next = { ...current, ...values };
  if (current.energy?.id !== next.energy?.id || "energySettings" in values) {
    next.curves = next.curves?.map((c) => ({
      ...c,
      binding: undefined,
      confirmed: false,
      sizeConfirmed: false,
    }));
    next.curveEnergyId = next.energy?.id;
  }
  return next;
}

export type Assessment = {
  curves?: import("./CurvePanel").Curve[];
  curveEnergyId?: string;
  source?: Source;
  energy?: EnergyFile;
  energySettings?: EnergySettings;
  energyKMZ?: KMZFile;
  energyMatch?: KMZMatch;
  pressure?: { id: string; name: string };
  pressureStation?: number;
  place?: string;
  pressureOverride?: string;
  thunderstormSource?: Source;
  thunderstormYear?: number;
  multiplier: string;
  manualMultiplier?: boolean;
  customMultiplier?: boolean;
  density: string;
  densityReferenceHeight?: string;
  windShear?: string;
  hubHeight?: string;
  hubDensity?: string;
  meanTemperature?: string;
  factor: string;
  reductions?: Record<string, string>;
  energyLosses?: Record<string, string>;
  customEnergyLosses?: CustomEnergyLoss[];
  lat: string;
  lon: string;
  alt: string;
  runId?: string;
  lastRunId?: string;
  runFiles?: ReturnType<typeof assessmentFiles>;
  reports?: ArchivedReport[];
  hasAnalyzed?: boolean;
  weibullMethod?: WeibullMethod;
  analysisYear?: number;
  periodStart?: string;
  periodEnd?: string;
  windSubTab?: WindSubTab;
};

export type PressureStation = {
  name: string;
  province?: string;
  level?: "county" | "city" | "province";
  manual?: boolean;
  pressure: number;
};

export type PressureLibrary = {
  id: string;
  name: string;
  stations: PressureStation[];
};

export const pressureLevels = {
  county: "区县匹配",
  city: "市级匹配",
  province: "省级参考站",
};

export function identifiedDensity(
  source: Source | undefined,
  year: number | undefined,
  combined: boolean,
) {
  return (
    (combined
      ? source?.density_period
      : year === undefined
        ? undefined
        : source?.density_by_year?.[year]) ??
    source?.density_period ??
    source?.density_constant ??
    undefined
  );
}

export type Result = {
  calculation_version?: number;
  year: number;
  height: number;
  hub_height_m?: number;
  density_adjustment?: {
    source_height_m: number;
    hub_height_m: number;
    source_density: number;
    hub_density: number;
  } | null;
  power_density_grade?: {
    grade: string | null;
    method?: "height_extrapolation";
    height_m?: number | null;
    power_density?: number | null;
    manual_review?: boolean;
    threshold_heights_m?: number[];
  };
  interval_minutes?: number;
  monthly_roses?: Record<
    "frequency" | "energy_frequency",
    Record<string, unknown>[][]
  >;
  window_years?: number;
  analysis_start_year?: number;
  analysis_start_date?: string;
  analysis_end_exclusive?: string;
  analysis_end_year?: number;
  extreme?: {
    station: (PressureStation & { library: string }) | null;
    mean_speed: number;
    mean_speed_used?: number;
    density: number;
    multiplier: number;
    site_speed: number;
    multiplier_standard: number;
    pressure_standard: number | null;
    pressure_density_10: number | null;
    pressure_speed_10: number | null;
    pressure_shear: number | null;
    pressure_site?: number | null;
    adopted: number | null;
    adopted_method?: string | null;
    thunderstorm?: {
      year: number;
      height: number;
      sample_size: number;
      site_speed: number;
      standard_speed: number;
    } | null;
  };
  tables?: Record<
    string,
    {
      headers: string[];
      rows: string[][];
      summary_rows?: number;
    }
  >;
  charts: {
    title: string;
    image?: string;
    plot?: string;
    rows?: Record<string, unknown>[];
    fields?: string[];
    energy?: boolean;
    fit?: Record<string, unknown>;
  }[];
  weibull_charts?: Partial<Record<WeibullMethod, Result["charts"][number]>>;
};

export type Template = { id: string; version: string; title: string };

export const REQUIRED_CALCULATION_VERSION = 12;
export const tabs = ["数据资料", "风资源分析", "发电量分析"];
export const [DATA, WIND, ENERGY] = [0, 1, 2];
export type WindSubTab = "long-term" | "representative";
export const windSubTabs: readonly [WindSubTab, string][] = [
  ["long-term", "2.1 长期分析"],
  ["representative", "2.2 代表年分析"],
];

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function shiftAnniversaryDate(
  startDate: string,
  yearsOffset: number,
): string | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate.trim());
  if (!match || !Number.isInteger(yearsOffset)) return undefined;
  const targetYear = Number(match[1]) + yearsOffset;
  if (targetYear < 1 || targetYear > 9999) return undefined;
  const month = Number(match[2]);
  let day = Number(match[3]);
  if (month === 2 && day === 29 && !isLeapYear(targetYear)) {
    day = 28;
  }
  const yyyy = String(targetYear).padStart(4, "0");
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function sourceExclusiveEndDate(source?: Source): string | undefined {
  if (!source?.last) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(
    source.last,
  );
  if (!match) return source.last.slice(0, 10);
  const stamp = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4] ?? "0"),
    Number(match[5] ?? "0"),
  );
  const next = new Date(stamp + (source.interval_minutes ?? 60) * 60_000);
  return next.toISOString().slice(0, 10);
}

export function validateCustomPeriodDraft(
  startDate: string,
  endDate: string,
  source?: Source,
): {
  valid: boolean;
  error?: string;
  suggestedEnd?: string;
  years?: number;
} {
  const s = startDate.trim();
  const e = endDate.trim();
  if (!s && !e) return { valid: false };
  if (!s || !e) {
    return { valid: false, error: "请成对选择统计时期的起点与终点日期。" };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) {
    return { valid: false, error: "日期格式无效，请使用 YYYY-MM-DD。" };
  }
  if (e <= s) {
    return {
      valid: false,
      error: "终点日期须晚于起点日期（起点含当天、终点不含当天）。",
      suggestedEnd: shiftAnniversaryDate(s, 1),
    };
  }
  const years = Number(e.slice(0, 4)) - Number(s.slice(0, 4));
  if (years < 1) {
    return {
      valid: false,
      error: "统计时期至少须满 1 个完整周年（按起点月日对齐）。",
      suggestedEnd: shiftAnniversaryDate(s, 1),
    };
  }
  const alignedEnd = shiftAnniversaryDate(s, years);
  if (alignedEnd !== e) {
    return {
      valid: false,
      error: "当前跨度不是完整周年（须按截取起点月日对齐）。",
      suggestedEnd: alignedEnd,
    };
  }
  if (years > 20) {
    return {
      valid: false,
      error: "评估与报告模板支持 1–20 个完整周年，请将跨度控制在 20 年以内。",
      suggestedEnd: shiftAnniversaryDate(s, 20),
    };
  }
  const minDate = source?.first?.slice(0, 10);
  const maxDate = sourceExclusiveEndDate(source);
  if (minDate && maxDate && (s < minDate || e > maxDate)) {
    return {
      valid: false,
      error: `所选日期超出资料可用范围（${minDate} 至 ${maxDate}，终点不含）。`,
    };
  }
  return { valid: true, years };
}
export const titles = [
  "风速和风功率密度月变化图",
  "风速和风功率密度日变化图",
  "风速和风能频率图",
  "风向频率玫瑰图",
  "风能频率玫瑰图",
  "威布尔分布图",
  "五十年最大风速",
];
export const shortTitles = Object.fromEntries(
  titles.map((title, index) => [
    title,
    [
      "风速与功率密度月变化",
      "风速与功率密度日变化",
      "风速与风能频率",
      "风向频率玫瑰图",
      "风能频率玫瑰图",
      "威布尔分布",
      "五十年最大风速",
    ][index],
  ]),
);

export type AssessmentChartGroupId =
  "wind-change" | "frequency" | "weibull" | "rose" | "extreme";

export const assessmentChartGroups: readonly {
  id: AssessmentChartGroupId;
  title: string;
}[] = [
  { id: "wind-change", title: "风速和风能变化" },
  { id: "frequency", title: "风速与风能频率" },
  { id: "weibull", title: "威布尔分布" },
  { id: "rose", title: "风向与风能频率" },
  { id: "extreme", title: "五十年最大风速" },
];

export function aggregateQuarterRoseRows(
  monthly: Record<string, unknown>[][] | undefined,
  quarterIndex: number,
  field: "frequency" | "energy_frequency",
): Record<string, unknown>[] {
  if (!monthly || quarterIndex < 0 || quarterIndex > 3) return [];
  const slice = monthly
    .slice(quarterIndex * 3, quarterIndex * 3 + 3)
    .filter((rows) => rows.length > 0);
  if (!slice.length) return [];
  const sectors = slice[0].length;
  return Array.from({ length: sectors }, (_, sectorIdx) => {
    const template = slice[0][sectorIdx];
    const values = slice
      .map((monthRows) => Number(monthRows[sectorIdx]?.[field]))
      .filter((v) => Number.isFinite(v));
    const avg = values.length
      ? values.reduce((sum, v) => sum + v, 0) / values.length
      : 0;
    return {
      ...template,
      [field]: Number(avg.toFixed(4)),
    };
  });
}

export const initial: Assessment = {
  density: "",
  windShear: "",
  multiplier: "5",
  factor: "75.00",
  lat: "",
  lon: "",
  alt: "",
};

export function annualRose(result: Result) {
  return {
    title: "全年",
    direction:
      result.charts.find((c) => c.title === "风向频率玫瑰图")?.rows ?? [],
    energy: result.charts.find((c) => c.title === "风能频率玫瑰图")?.rows ?? [],
  };
}
