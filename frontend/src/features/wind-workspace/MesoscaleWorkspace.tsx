import { useEffect, useRef, useState } from "react";
import { CartesianPlot } from "./BaseResultView";
import { api } from "./api";
import { assessmentFiles, type ArchivedReport } from "./assessmentHistory";
import EnergySensitivityTable from "./EnergySensitivityTable";
import EnergyResultTable from "./EnergyResultTable";
import {
  energyConfig,
  hasCurrentEnergyCoordinates,
  type EnergyFile,
  type EnergySettings,
  type KMZFile,
  type KMZMatch,
} from "./energyResultModel";
import {
  convertLegacyAirDensity,
  convertLegacyEnergyLosses,
  energySensitivity,
  type CustomEnergyLoss,
} from "./energySensitivity";
import { chooseSaveFile } from "./fileSave";
import { Plot } from "./InteractiveResultView";
import { RoseChart } from "./RoseChart";
import { weibullMethods, type WeibullMethod } from "./weibullMethods";

type Source = {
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
  deviation?: number;
  density_by_year?: Record<string, number>;
  density_constant?: number | null;
  temperature_by_year?: Record<string, number>;
  temperature_period?: number | null;
};

type Assessment = {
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
};

type PressureStation = {
  name: string;
  province?: string;
  level?: "county" | "city" | "province";
  manual?: boolean;
  pressure: number;
};

type PressureLibrary = {
  id: string;
  name: string;
  stations: PressureStation[];
};

const pressureLevels = {
  county: "区县匹配",
  city: "市级匹配",
  province: "省级参考站",
};

function identifiedDensity(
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

type Result = {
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

type Template = { id: string; version: string; title: string };

const REQUIRED_CALCULATION_VERSION = 11;
const tabs = ["数据资料", "长期分析", "风资源分析", "发电量分析"];
const [DATA, LONG_TERM, WIND, ENERGY] = [0, 1, 2, 3];
const titles = [
  "风速和风功率密度月变化图",
  "风速和风功率密度日变化图",
  "风速和风能频率图",
  "风向频率玫瑰图",
  "风能频率玫瑰图",
  "威布尔分布图",
  "五十年极大风速",
];
const shortTitles = Object.fromEntries(
  titles.map((title, index) => [
    title,
    [
      "风速与功率密度月变化",
      "风速与功率密度日变化",
      "风速与风能频率",
      "风向频率玫瑰图",
      "风能频率玫瑰图",
      "威布尔分布",
      "五十年极大风速",
    ][index],
  ]),
);

const initial: Assessment = {
  density: "",
  windShear: "",
  multiplier: "5",
  factor: "75.00",
  lat: "",
  lon: "",
  alt: "",
};

export default function MesoscaleWorkspace({
  project,
  region,
  workspaceId,
  projectId,
  isArchived,
  page,
  onNavigate,
  onProjectChanged,
  onArchiveProject,
  viewHistory = false,
}: {
  project: string;
  region: string;
  workspaceId: number;
  projectId?: string;
  isArchived?: boolean;
  page: number;
  onNavigate: (page: number) => void;
  onProjectChanged?: () => void;
  onArchiveProject?: () => void;
  viewHistory?: boolean;
}) {
  const storage = "aeolus.assessment.v1." + workspaceId;
  const [state, setState] = useState<Assessment>(() => {
    try {
      const saved = JSON.parse(
        localStorage.getItem(storage) ?? "{}",
      ) as Partial<Assessment>;
      return {
        ...initial,
        ...saved,
        lastRunId: saved.lastRunId ?? saved.runId,
        energyLosses:
          saved.energyLosses ?? convertLegacyEnergyLosses(saved.reductions),
        customEnergyLosses:
          saved.customEnergyLosses ?? convertLegacyAirDensity(saved.reductions),
        runFiles: saved.runFiles ?? (saved.runId ? assessmentFiles(saved) : []),
      };
    } catch {
      return initial;
    }
  });
  const [tab, setTab] = useState(DATA);
  const [chosen, setChosen] = useState(titles[0]);
  const [hoveredPoint, setHoveredPoint] = useState<{
    key: string;
    index: number | null;
  }>({ key: "", index: null });
  const [pinnedPoint, setPinnedPoint] = useState<{
    key: string;
    index: number | null;
  }>({ key: "", index: null });
  const [savedResult, setResult] = useState<Result>();
  const [pressureLibrary, setPressureLibrary] = useState<PressureLibrary>();
  const [pressureLookup, setPressureLookup] = useState<{
    place: string;
    station?: PressureStation | null;
    error?: string;
  }>();
  const [template, setTemplate] = useState<Template>();
  const [multiplierSuggestion, setMultiplierSuggestion] = useState<{
    key: string;
    k: number | null;
    multiplier: number | null;
  }>();
  const [error, setError] = useState("");
  const [resultError, setResultError] = useState("");
  const [runMeta, setRunMeta] = useState<{
    id: string;
    version: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const removeDialog = useRef<HTMLDialogElement>(null);
  const source = state.source;
  const sourceId = source?.id;
  const rollingWindow = source?.rolling_window === true;
  const pressureId = state.pressure?.id;
  const place = (
    state.place ?? (state.pressureStation === undefined ? region : "")
  )
    .trim()
    .slice(0, 120);
  const pressureStations =
    pressureLibrary?.id === pressureId ? pressureLibrary?.stations : undefined;
  const legacyPressureStation =
    state.pressureStation === undefined
      ? undefined
      : pressureStations?.[state.pressureStation];
  const pressureStation = place
    ? pressureLookup?.place === place
      ? pressureLookup.station
      : undefined
    : legacyPressureStation;
  const pressureNote = place
    ? pressureLookup?.place !== place
      ? "正在匹配风压…"
      : (pressureLookup.error ??
        (pressureStation?.level
          ? `${pressureLevels[pressureStation.level]} · ${pressureStation.province ?? ""}${pressureStation.name} · ${pressureStation.pressure} kN/m²`
          : "未匹配到风压，可手动填写基本风压"))
    : legacyPressureStation
      ? `${legacyPressureStation.name} · ${legacyPressureStation.pressure} kN/m²`
      : "填写省市区县自动匹配";
  const pressureOverride =
    state.pressureOverride === undefined || state.pressureOverride.trim() === ""
      ? undefined
      : Number(state.pressureOverride);
  const windowYears = source?.window_years ?? source?.annual?.length ?? 0;
  const combinedWindow = windowYears > 1 && windowYears < 5;
  const selectedAnalysisYear = combinedWindow ? undefined : state.analysisYear;
  const analysisYear = selectedAnalysisYear ?? source?.year;
  const multiplierKey =
    source?.id && `${source.id}:${selectedAnalysisYear ?? ""}`;
  const recommendation =
    multiplierKey && multiplierSuggestion?.key === multiplierKey
      ? multiplierSuggestion
      : undefined;
  const manualMultiplier = state.manualMultiplier ?? state.multiplier !== "5";
  const multiplierText = manualMultiplier
    ? state.multiplier
    : String(recommendation?.multiplier ?? 5);
  const multiplierChoice = !manualMultiplier
    ? "auto"
    : state.customMultiplier || !["5", "6", "7"].includes(multiplierText)
      ? "custom"
      : multiplierText;
  const multiplier = Number(multiplierText);
  const analysisYears = source?.start_year
    ? (source.annual ?? []).map((_, index) => source.start_year! + index)
    : [];
  const stormSource =
    source?.interval_minutes === 60 ? source : state.thunderstormSource;
  const stormYears = (stormSource?.year_coverage ?? [])
    .filter(
      ({ year, valid_count, expected_count }) =>
        analysisYears.includes(year) && valid_count === expected_count,
    )
    .map(({ year }) => year);
  const stormYear = combinedWindow ? state.thunderstormYear : analysisYear;
  const analysisStart = combinedWindow ? source?.start_year : analysisYear;
  const analysisEnd = combinedWindow ? source?.end_year : analysisYear;
  const periodText = (start: string, end: string) =>
    `${start.replace("T", " ")} 至 ${end.replace("T", " ")}`;
  const assessmentPeriod =
    rollingWindow && source?.window_start && source.window_end
      ? periodText(source.window_start, source.window_end)
      : `${source?.start_year}–${source?.end_year} 年`;
  const yearLabel = (year: number) => {
    const period = source?.year_periods?.[year - (source.start_year ?? year)];
    return period ? periodText(...period) : `${year} 年`;
  };

  const autoDensity = identifiedDensity(source, analysisYear, combinedWindow);
  const densityReferenceText = state.densityReferenceHeight ?? "";
  const densityReferenceHeight =
    densityReferenceText === "" ? undefined : Number(densityReferenceText);
  const densityHeight =
    densityReferenceHeight ??
    (page === 3 && state.runId ? source?.height : undefined);
  const validDensityHeight =
    densityHeight !== undefined &&
    Number.isFinite(densityHeight) &&
    densityHeight >= 0;
  const densityText =
    state.density !== ""
      ? state.density
      : autoDensity !== undefined && densityHeight === source?.height
        ? autoDensity.toFixed(3)
        : "";
  const density = Number(densityText);

  const hubHeightText =
    state.hubHeight ?? (source ? String(source.height) : "");
  const hubHeight =
    hubHeightText === "" ? source?.height : Number(hubHeightText);
  const needsExtrapolation =
    !!source &&
    hubHeight !== undefined &&
    Number.isFinite(hubHeight) &&
    hubHeight !== source.height;

  const windShearText = state.windShear ?? "";
  const windShear =
    windShearText.trim() !== "" ? Number(windShearText) : undefined;

  const hubDensityText = state.hubDensity ?? "";
  const hubDensity = hubDensityText === "" ? undefined : Number(hubDensityText);
  const estimatedHubDensity =
    source &&
    hubHeight !== undefined &&
    Number.isFinite(hubHeight) &&
    validDensityHeight &&
    densityHeight !== undefined &&
    density > 0 &&
    density < 3
      ? density * Math.exp(-0.0001 * (hubHeight - densityHeight))
      : undefined;
  const hubDensityPreview = hubDensity ?? estimatedHubDensity;

  const energyLosses = state.energyLosses ?? {};
  const customEnergyLosses = state.customEnergyLosses ?? [];
  const sensitivity = energySensitivity(energyLosses, customEnergyLosses);
  const combinedFactorNum = sensitivity?.totals[0];
  const combinedFactorText =
    combinedFactorNum !== undefined
      ? combinedFactorNum.toFixed(2)
      : state.factor;

  const latText =
    state.lat !== ""
      ? state.lat
      : source?.coordinates.lat !== undefined
        ? String(source.coordinates.lat)
        : "";
  const lonText =
    state.lon !== ""
      ? state.lon
      : source?.coordinates.lon !== undefined
        ? String(source.coordinates.lon)
        : "";

  const needsAnalysisMetadata =
    source?.density_by_year === undefined ||
    source.temperature_by_year === undefined ||
    source.window_years === undefined ||
    source.interval_minutes === undefined ||
    source.calculation_version !== REQUIRED_CALCULATION_VERSION;
  const needsSourceRefresh =
    needsAnalysisMetadata ||
    source?.coordinates_source === undefined ||
    source?.rolling_window === undefined;

  useEffect(() => {
    try {
      localStorage.setItem(storage, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state, storage]);

  useEffect(() => {
    if (!place) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void api<{ station: PressureStation | null }>(
        "/reports/assessment/pressure-match?place=" + encodeURIComponent(place),
        undefined,
        controller.signal,
      )
        .then(({ station }) => {
          if (!controller.signal.aborted) setPressureLookup({ place, station });
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setPressureLookup({
              place,
              error: "无法读取风压库，请手动填写基本风压",
            });
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [place]);

  useEffect(() => {
    if (!pressureId || pressureLibrary?.id === pressureId) return;
    const controller = new AbortController();
    void api<PressureLibrary>(
      "/reports/assessment/files/pressure/" + pressureId,
      undefined,
      controller.signal,
    )
      .then(setPressureLibrary)
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [pressureId, pressureLibrary?.id]);

  useEffect(() => {
    if (!sourceId || !needsSourceRefresh) return;
    const controller = new AbortController();
    void api<Source>(
      "/reports/assessment/files/source/" + sourceId,
      undefined,
      controller.signal,
    )
      .then((fresh) => {
        if (controller.signal.aborted) return;
        setState((current) =>
          current.source?.id === sourceId
            ? {
                ...current,
                source: fresh,
                analysisYear:
                  current.analysisYear !== undefined &&
                  fresh.start_year !== undefined &&
                  fresh.end_year !== undefined &&
                  current.analysisYear >= fresh.start_year &&
                  current.analysisYear <= fresh.end_year
                    ? current.analysisYear
                    : undefined,
                runId: needsAnalysisMetadata ? undefined : current.runId,
              }
            : current,
        );
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [sourceId, needsSourceRefresh, needsAnalysisMetadata]);

  const visibleRunId =
    state.runId ?? (page === 2 && viewHistory ? state.lastRunId : undefined);
  useEffect(() => {
    if ((page !== 2 && page !== 3) || !visibleRunId) return;
    const controller = new AbortController();
    const runId = visibleRunId;
    void api<Result>(
      "/reports/assessment/runs/" + runId,
      undefined,
      controller.signal,
    )
      .then((saved) => {
        if (controller.signal.aborted) return;
        const version = saved.calculation_version ?? 0;
        setRunMeta({ id: runId, version });
        if (
          version < REQUIRED_CALCULATION_VERSION &&
          !(page === 2 && viewHistory)
        ) {
          setResult(undefined);
          setResultError(
            "当前成果为旧版计算结果，请返回「风资源分析」重新计算后再查看或导出。",
          );
          return;
        }
        setResultError("");
        setResult(saved);
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setResultError(cause.message);
      });
    return () => controller.abort();
  }, [page, viewHistory, visibleRunId]);

  useEffect(() => {
    if (page !== 3) return;
    const controller = new AbortController();
    void api<Template[]>("/reports/templates", undefined, controller.signal)
      .then((list) => setTemplate(list.find((item) => item.id === "mesoscale")))
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [page]);

  useEffect(() => {
    if (!sourceId || !source?.year || !multiplierKey) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (selectedAnalysisYear !== undefined)
      params.set("analysis_year", String(selectedAnalysisYear));
    void api<{ k: number | null; multiplier: number | null }>(
      "/reports/assessment/multiplier-recommendation/" +
        sourceId +
        "?" +
        params.toString(),
      undefined,
      controller.signal,
    )
      .then((suggestion) => {
        if (!controller.signal.aborted)
          setMultiplierSuggestion({ key: multiplierKey, ...suggestion });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setMultiplierSuggestion({
            key: multiplierKey,
            k: null,
            multiplier: null,
          });
        }
      });
    return () => controller.abort();
  }, [sourceId, source?.year, selectedAnalysisYear, multiplierKey]);

  const yearMean =
    analysisYear !== undefined && source?.start_year !== undefined
      ? source.annual?.[analysisYear - source.start_year]
      : undefined;
  const deviation =
    yearMean !== undefined && source?.mean_speed
      ? (yearMean / source.mean_speed - 1) * 100
      : source?.deviation;

  const canRun =
    !!source &&
    analysisYear !== undefined &&
    analysisYears.includes(analysisYear) &&
    Number.isFinite(density) &&
    density > 0 &&
    density < 3 &&
    validDensityHeight &&
    hubHeight !== undefined &&
    Number.isFinite(hubHeight) &&
    hubHeight > 0 &&
    (!needsExtrapolation ||
      (windShear !== undefined &&
        Number.isFinite(windShear) &&
        windShear >= -1 &&
        windShear <= 2)) &&
    hubDensityPreview !== undefined &&
    hubDensityPreview > 0 &&
    hubDensityPreview < 3 &&
    Number.isFinite(multiplier) &&
    multiplier > 0 &&
    (manualMultiplier || recommendation !== undefined) &&
    (pressureOverride === undefined ||
      (Number.isFinite(pressureOverride) && pressureOverride > 0));

  const hubDensityInvalid =
    hubDensityPreview !== undefined &&
    (!Number.isFinite(hubDensityPreview) ||
      hubDensityPreview <= 0 ||
      hubDensityPreview >= 3);
  const runVersion =
    visibleRunId && runMeta?.id === visibleRunId ? runMeta.version : null;
  const runOutdated =
    !!visibleRunId &&
    runVersion !== null &&
    runVersion < REQUIRED_CALCULATION_VERSION;
  const missingRunItems: string[] = [];
  if (source?.year) {
    if (!validDensityHeight) missingRunItems.push("中尺度空气密度参考高度");
    if (!Number.isFinite(density) || density <= 0 || density >= 3) {
      missingRunItems.push("中尺度数据空气密度（0–3）");
    }
    if (
      needsExtrapolation &&
      (windShear === undefined ||
        !Number.isFinite(windShear) ||
        windShear < -1 ||
        windShear > 2)
    ) {
      missingRunItems.push("风切变指数");
    }
    if (hubDensityInvalid) {
      missingRunItems.push("轮毂高度处空气密度（0–3）");
    }
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      missingRunItems.push("平均风速倍数");
    }
  }

  const templateUrl =
    template &&
    "/api/v1/reports/templates/" + template.id + "/" + template.version;

  function change(values: Partial<Assessment>) {
    setState((current) => ({ ...current, ...values }));
  }

  const energySettings = state.energySettings ?? {};
  const legacyEnergyId = hasCurrentEnergyCoordinates(state.energy)
    ? undefined
    : state.energy?.id;
  useEffect(() => {
    if (!legacyEnergyId) return;
    const abort = new AbortController();
    api<EnergyFile>(
      "/reports/mesoscale/energy/" + encodeURIComponent(legacyEnergyId),
      undefined,
      abort.signal,
    )
      .then((energy) => {
        if (!abort.signal.aborted)
          setState((current) =>
            current.energy?.id === energy.id ? { ...current, energy } : current,
          );
      })
      .catch((cause: Error) => {
        if (!abort.signal.aborted) setError(cause.message);
      });
    return () => abort.abort();
  }, [legacyEnergyId]);

  async function uploadEnergyKMZ(file?: File) {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      if (projectId) form.set("project_id", projectId);
      if (state.energy) form.set("energy_id", state.energy.id);
      const response = await api<KMZFile | KMZMatch>(
        "/reports/mesoscale/energy/kmz",
        form,
      );
      const { id, name, points } = response;
      change({
        energyKMZ: { id, name, points },
        energyMatch: "statuses" in response ? response : undefined,
        energySettings: { ...energySettings, groups: undefined },
      });
      onProjectChanged?.();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function removeSource() {
    removeDialog.current?.close();
    setError("");
    setResultError("");
    setResult(undefined);
    change({
      source: undefined,
      runId: undefined,
      hasAnalyzed: false,
      analysisYear: undefined,
      density: "",
      densityReferenceHeight: undefined,
      hubHeight: undefined,
      hubDensity: undefined,
      lat: "",
      lon: "",
      alt: "",
    });
  }

  async function upload(
    file: File | undefined,
    kind: "source" | "energy" | "thunderstorm",
  ) {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      if (projectId) form.set("project_id", projectId);
      if (kind === "energy") {
        const energy = await api<EnergyFile>(
          "/reports/mesoscale/energy/parse",
          form,
        );
        let energyMatch: KMZMatch | undefined;
        if (state.energyKMZ) {
          const matchForm = new FormData();
          matchForm.set("kmz_id", state.energyKMZ.id);
          matchForm.set("energy_id", energy.id);
          energyMatch = await api<KMZMatch>(
            "/reports/mesoscale/energy/kmz",
            matchForm,
          );
        }
        change({
          energy,
          energyMatch,
          energySettings: {
            ...energySettings,
            groups: undefined,
            model_overrides: undefined,
          },
        });
      } else if (kind === "thunderstorm") {
        const next = await api<Source>(
          "/reports/assessment/files/thunderstorm",
          form,
        );
        change({
          thunderstormSource: next,
          thunderstormYear: undefined,
          runId: undefined,
        });
      } else {
        const next = await api<Source>(
          "/reports/assessment/files/source",
          form,
        );
        setResult(undefined);
        change({
          source: next,
          thunderstormSource: undefined,
          thunderstormYear: undefined,
          density: "",
          densityReferenceHeight: undefined,
          hubHeight: String(next.height),
          hubDensity: undefined,
          runId: undefined,
          analysisYear: undefined,
          lat:
            next.coordinates.lat !== undefined
              ? String(next.coordinates.lat)
              : "",
          lon:
            next.coordinates.lon !== undefined
              ? String(next.coordinates.lon)
              : "",
          alt: "",
        });
      }
      onProjectChanged?.();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const extremeOptions = {
    multiplier,
    pressure_library_id: pressureId,
    pressure_station_index: state.pressureStation,
    place,
    pressure_override: pressureOverride,
    thunderstorm:
      (combinedWindow && state.thunderstormYear !== undefined) ||
      (source?.interval_minutes !== 60 &&
        stormSource &&
        stormSource.height === source?.height)
        ? {
            year: combinedWindow ? state.thunderstormYear : undefined,
            source_id:
              source?.interval_minutes === 60 ? undefined : stormSource?.id,
          }
        : undefined,
  };

  async function analyze() {
    if (!source || !canRun || busy) return;
    setBusy(true);
    setError("");
    try {
      const run = await api<{ id: string }>("/reports/assessment/runs", {
        source_id: source.id,
        density,
        density_reference_height_m: densityReferenceHeight,
        hub_height_m: hubHeight,
        hub_density: hubDensity,
        wind_shear_exponent: windShear,
        analysis_year: selectedAnalysisYear,
        extreme: extremeOptions,
      });
      setResult(undefined);
      setResultError("");
      change({
        runId: run.id,
        lastRunId: run.id,
        runFiles: assessmentFiles(state),
        hasAnalyzed: true,
        factor: combinedFactorText,
        weibullMethod: undefined,
      });
      onNavigate(2);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function selectAnalysisYear(year: number | undefined) {
    setError("");
    setResult(undefined);
    setResultError("");
    change({ analysisYear: year, runId: undefined });
  }

  const [savedNotice, setSavedNotice] = useState("");
  async function download() {
    if (!templateUrl || !source || !state.runId || busy || !sensitivity) return;
    if (legacyEnergyId) {
      setError("请在发电量分析中确认机位坐标已更新后再导出。");
      return;
    }
    if (state.energyKMZ && !state.energyMatch) {
      setError("请补传发电量表，完成 KMZ 机位匹配后再导出。");
      return;
    }
    const config = state.energy?.turbines
      ? energyConfig(
          state.energy,
          energySettings,
          state.energyKMZ,
          state.energyMatch,
        )
      : undefined;
    if (config && !config.primary_ids.length) {
      setError("请至少纳入一台正选机组后再导出。");
      return;
    }
    const exportDate = new Date();
    const safeProject = Array.from(project.trim())
      .slice(0, 120)
      .join("")
      .replace(/[<>:"/\\|?*]|\p{Cc}/gu, "_");
    const defaultName = `${safeProject}风资源评估报告${exportDate.getFullYear()}年${exportDate.getMonth() + 1}月.docx`;
    let fileHandle;
    try {
      fileHandle = await chooseSaveFile(defaultName, [
        {
          description: "Word 文档",
          accept: {
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
              [".docx"],
          },
        },
      ]);
    } catch (cause) {
      if ((cause as DOMException)?.name === "AbortError") return;
    }
    setBusy(true);
    setError("");
    setSavedNotice("");
    try {
      const form = new FormData();
      form.set("source_id", source.id);
      form.set("run_id", state.runId);
      form.set("density", String(density));
      if (densityReferenceHeight !== undefined)
        form.set("density_reference_height_m", String(densityReferenceHeight));
      if (hubHeight !== undefined) form.set("hub_height_m", String(hubHeight));
      if (hubDensity !== undefined) form.set("hub_density", String(hubDensity));
      if (windShear !== undefined)
        form.set("wind_shear_exponent", String(windShear));
      if (selectedAnalysisYear !== undefined) {
        form.set("analysis_year", String(selectedAnalysisYear));
      }
      form.set("factor", combinedFactorText);
      form.set(
        "energy_sensitivity",
        JSON.stringify({
          standard: Object.fromEntries(
            sensitivity.standard.map(({ name, loss }) => [name, loss]),
          ),
          custom: sensitivity.custom,
        }),
      );
      form.set("project", project);
      if (projectId) form.set("project_id", projectId);
      if (region.trim()) form.set("region", region.trim());
      if (state.weibullMethod && state.weibullMethod !== "mle") {
        form.set("weibull_method", state.weibullMethod);
      }
      form.set("extreme", JSON.stringify(extremeOptions));
      if (state.energy) form.set("energy_id", state.energy.id);
      if (config) form.set("energy_config", JSON.stringify(config));
      if (latText.trim()) form.set("lat", latText.trim());
      if (lonText.trim()) form.set("lon", lonText.trim());
      if (state.alt.trim()) form.set("alt", state.alt.trim());
      const response = await fetch(templateUrl + "/export", {
        method: "POST",
        body: form,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(
          typeof body?.detail === "string"
            ? body.detail
            : "无法生成报告，请检查分析配置。",
        );
      }
      const file = await response.blob();
      const encodedName = response.headers
        .get("Content-Disposition")
        ?.match(/filename\*=UTF-8''([^;\s]+)/i)?.[1];
      const filename =
        fileHandle?.name ??
        (encodedName ? decodeURIComponent(encodedName) : defaultName);
      const reportId = response.headers.get("X-Assessment-Report-Id");
      if (reportId) {
        setState((current) => ({
          ...current,
          reports: [
            { id: reportId, name: filename, files: assessmentFiles(state) },
          ],
        }));
      }
      onProjectChanged?.();
      if (fileHandle) {
        const writable = await fileHandle.createWritable();
        await writable.write(file);
        await writable.close();
        setSavedNotice(`已保存：${fileHandle.name}`);
      } else {
        const href = URL.createObjectURL(file);
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.download = filename;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(href), 30000);
        setSavedNotice(`已导出：${filename}`);
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const errorNotice = error && (
    <p className="ww-error" role="alert">
      {error}
    </p>
  );

  if (page === 1)
    return (
      <div className="ww-workspace ww-assessment">
        <div className="ww-workspace-board">
          <div className="ww-workspace-toolbar">
            <div
              className="ww-primary-tabs"
              role="tablist"
              aria-label="资源评估配置"
            >
              {tabs.map((title, index) => {
                const dotState =
                  index === DATA
                    ? source?.year
                      ? "done"
                      : "warn"
                    : index === WIND
                      ? state.runId && !runOutdated
                        ? "done"
                        : source?.year && !canRun
                          ? "warn"
                          : ""
                      : index === LONG_TERM
                        ? source?.year
                          ? "done"
                          : ""
                        : combinedFactorNum === undefined
                          ? "warn"
                          : state.energy
                            ? "done"
                            : "";
                return (
                  <button
                    key={title}
                    type="button"
                    role="tab"
                    id={"assessment-tab-" + index}
                    aria-controls="assessment-panel"
                    aria-selected={tab === index}
                    className={tab === index ? "active" : ""}
                    onClick={() => {
                      setTab(index);
                      setError("");
                    }}
                  >
                    <span>
                      {index + 1}. {title}
                    </span>
                    {dotState && (
                      <i
                        className={`ww-step-dot ww-step-dot-${dotState}`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          <section
            id="assessment-panel"
            role="tabpanel"
            aria-labelledby={"assessment-tab-" + tab}
            className="ww-panel"
          >
            {tab === DATA && (
              <div className="ww-assessment-upload-section">
                <div className="ww-assessment-upload-grid">
                  <div
                    className={`ww-dropzone ${source ? "is-loaded" : ""}`}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      const file = event.dataTransfer.files?.[0];
                      void upload(file, "source");
                    }}
                  >
                    <label className="ww-dropzone-trigger">
                      <input
                        type="file"
                        accept=".txt"
                        disabled={busy}
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          void upload(file, "source");
                        }}
                      />
                      {source ? (
                        <div className="ww-upload-card-meta">
                          <div>
                            <strong>{source.name}</strong>
                            <div className="ww-file-tags">
                              <span className="ww-file-tag">
                                {source.height} m
                              </span>
                              <span className="ww-file-tag">
                                {source.interval_minutes === 10
                                  ? "10 min"
                                  : "1 h"}
                              </span>
                              <span className="ww-file-tag">
                                {source.first.slice(0, 10)} 至{" "}
                                {source.last.slice(0, 10)}
                              </span>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="ww-dropzone-empty">
                          <span className="ww-dropzone-badge">测风数据</span>
                          <strong>拖拽或点击上传中尺度 TXT</strong>
                        </div>
                      )}
                    </label>
                    {source && (
                      <div className="ww-dropzone-actions">
                        <span className="ww-dropzone-hint">
                          点击上方区域可替换文件
                        </span>
                        <button
                          type="button"
                          className="ww-button project-delete-confirm"
                          disabled={busy}
                          onClick={() => removeDialog.current?.showModal()}
                        >
                          删除
                        </button>
                      </div>
                    )}
                    {source?.coverage_error && (
                      <p className="ww-error" role="alert">
                        {source.coverage_error}
                      </p>
                    )}
                  </div>
                  <div
                    className={`ww-dropzone ${state.energy ? "is-loaded" : ""}`}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      const file = event.dataTransfer.files?.[0];
                      void upload(file, "energy");
                    }}
                  >
                    <label className="ww-dropzone-trigger">
                      <input
                        type="file"
                        accept=".xlsx,.csv,.tsv,.txt"
                        disabled={busy}
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          void upload(file, "energy");
                        }}
                      />
                      {state.energy ? (
                        <div className="ww-upload-card-meta">
                          <div>
                            <strong>{state.energy.name}</strong>
                            <div className="ww-file-tags">
                              {state.energy.source && (
                                <span className="ww-file-tag">
                                  {state.energy.source === "wt"
                                    ? "WT"
                                    : state.energy.source === "greenwich"
                                      ? "格林威治"
                                      : "兼容表"}
                                </span>
                              )}
                              {state.energy.turbines && (
                                <span className="ww-file-tag">
                                  {state.energy.turbines.length} 台机位
                                </span>
                              )}
                              {state.energy.coordinate_system ===
                                "CGCS2000_3deg" &&
                                state.energy.coordinate_zone != null && (
                                  <span className="ww-file-tag">
                                    CGCS2000 第 {state.energy.coordinate_zone}{" "}
                                    带
                                  </span>
                                )}
                              {!state.energy.turbines && (
                                <span className="ww-file-tag">
                                  正在同步坐标…
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="ww-dropzone-empty">
                          <span className="ww-dropzone-badge">
                            发电量计算表（选填）
                          </span>
                          <strong>拖拽或点击上传 XLSX / CSV / TSV</strong>
                          <small>支持 WT、格林威治及兼容格式逐台发电量表</small>
                        </div>
                      )}
                    </label>
                    {state.energy && (
                      <div className="ww-dropzone-actions">
                        <span className="ww-dropzone-hint">
                          点击上方区域可替换文件
                        </span>
                        <button
                          type="button"
                          className="ww-button"
                          disabled={busy}
                          onClick={() =>
                            change({
                              energy: undefined,
                              energyMatch: undefined,
                              energySettings: {
                                ...energySettings,
                                groups: undefined,
                                model_overrides: undefined,
                              },
                            })
                          }
                        >
                          移除
                        </button>
                      </div>
                    )}
                  </div>
                  <div
                    className={`ww-dropzone ${state.energyKMZ ? "is-loaded" : ""}`}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      const file = event.dataTransfer.files?.[0];
                      void uploadEnergyKMZ(file);
                    }}
                  >
                    <label className="ww-dropzone-trigger">
                      <input
                        type="file"
                        accept=".kmz,.kml"
                        disabled={busy}
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          void uploadEnergyKMZ(file);
                        }}
                      />
                      {state.energyKMZ ? (
                        <div className="ww-upload-card-meta">
                          <div>
                            <strong>{state.energyKMZ.name}</strong>
                            <div className="ww-file-tags">
                              {state.energyMatch ? (
                                <>
                                  <span className="ww-file-tag">
                                    正选{" "}
                                    {
                                      Object.values(
                                        state.energyMatch.statuses,
                                      ).filter((s) => s === "primary").length
                                    }{" "}
                                    · 备选{" "}
                                    {
                                      Object.values(
                                        state.energyMatch.statuses,
                                      ).filter((s) => s === "backup").length
                                    }
                                  </span>
                                  {(state.energyMatch.unmatched_ids.length >
                                    0 ||
                                    state.energyMatch.missing_points.length >
                                      0) && (
                                    <span className="ww-file-tag is-warn">
                                      待核对{" "}
                                      {state.energyMatch.unmatched_ids.length +
                                        state.energyMatch.missing_points
                                          .length}{" "}
                                      项
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span className="ww-file-tag">
                                  已读取 {state.energyKMZ.points.length} 个点位
                                  · 补传发电量表后自动匹配
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="ww-dropzone-empty">
                          <span className="ww-dropzone-badge">
                            机位正备选（选填）
                          </span>
                          <strong>拖拽或点击上传 KMZ / KML</strong>
                          <small>自动识别正选、备选分组并与发电量表匹配</small>
                        </div>
                      )}
                    </label>
                    {state.energyKMZ && (
                      <div className="ww-dropzone-actions">
                        <span className="ww-dropzone-hint">
                          点击上方区域可替换文件
                        </span>
                        <button
                          type="button"
                          className="ww-button"
                          disabled={busy}
                          onClick={() =>
                            change({
                              energyKMZ: undefined,
                              energyMatch: undefined,
                              energySettings: {
                                ...energySettings,
                                groups: undefined,
                              },
                            })
                          }
                        >
                          移除
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {busy && (
                  <p className="ww-inline-note" role="status">
                    正在读取资料…
                  </p>
                )}

                {(source?.year || state.energy || state.energyKMZ) && (
                  <div className="ww-report-actions">
                    {source?.year && (
                      <button
                        className="ww-button primary"
                        type="button"
                        onClick={() => setTab(LONG_TERM)}
                      >
                        进入长期分析
                      </button>
                    )}
                    {(state.energy || state.energyKMZ) && (
                      <button
                        className="ww-button"
                        type="button"
                        onClick={() => setTab(ENERGY)}
                      >
                        查看发电量分析
                      </button>
                    )}
                  </div>
                )}

                {source && (
                  <dialog
                    ref={removeDialog}
                    className="modal ww-concurrent-task-dialog"
                    aria-labelledby="assessment-remove-title"
                  >
                    <h2 id="assessment-remove-title">删除测风数据</h2>
                    <p>
                      从当前工作区移除「{source.name}」，并清空当前分析结果。
                    </p>
                    <div className="project-delete-actions">
                      <button
                        type="button"
                        className="ww-button"
                        autoFocus
                        onClick={() => removeDialog.current?.close()}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="ww-button project-delete-confirm"
                        onClick={removeSource}
                      >
                        确认删除
                      </button>
                    </div>
                  </dialog>
                )}
              </div>
            )}

            {tab === WIND && (
              <form
                className="ww-assessment-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void analyze();
                }}
              >
                {!source?.year && (
                  <p className="ww-inline-note">
                    请先在「数据资料」上传测风数据。
                  </p>
                )}
                <fieldset disabled={busy} className="ww-assessment-rows">
                  {/* 第 1 行：项目地点 + 纬度 + 经度（统一 3 列垂直对齐） */}
                  <div className="ww-form-row ww-row-3">
                    <label>
                      项目地点（匹配风压）
                      <input
                        type="text"
                        maxLength={120}
                        placeholder="如：河北省 张家口市 怀来县"
                        title={pressureNote}
                        value={state.place ?? place}
                        onChange={(event) =>
                          change({
                            place: event.target.value,
                            pressureOverride: undefined,
                            runId: undefined,
                          })
                        }
                      />
                    </label>
                    <label>
                      纬度（°）
                      <input
                        type="number"
                        step="any"
                        min="-90"
                        max="90"
                        placeholder="如 31.35"
                        value={latText}
                        onChange={(event) =>
                          change({ lat: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      经度（°）
                      <input
                        type="number"
                        step="any"
                        min="-180"
                        max="180"
                        placeholder="如 121.90"
                        value={lonText}
                        onChange={(event) =>
                          change({ lon: event.target.value })
                        }
                      />
                    </label>
                  </div>

                  {/* 第 2 行：分析年 + 海拔高度 + 风切变指数 */}
                  <div className="ww-form-row ww-row-3">
                    <label>
                      分析年
                      {combinedWindow ? (
                        <input
                          type="text"
                          readOnly
                          value={
                            analysisStart && analysisEnd
                              ? `${analysisStart}–${analysisEnd} 年（合并）`
                              : "—"
                          }
                        />
                      ) : (
                        <select
                          aria-label="分析年"
                          title={
                            source?.year
                              ? `资料期 ${assessmentPeriod}（共 ${windowYears} 年）${deviation !== undefined ? ` · 偏差 ${deviation.toFixed(2)}%` : ""}`
                              : undefined
                          }
                          disabled={busy || !source?.year}
                          value={state.analysisYear ?? ""}
                          onChange={(event) => {
                            selectAnalysisYear(
                              event.target.value
                                ? Number(event.target.value)
                                : undefined,
                            );
                          }}
                        >
                          <option value="">
                            {source?.year
                              ? `自动推荐（${yearLabel(source.year)}）`
                              : "暂无可用分析年"}
                          </option>
                          {analysisYears.map((year) => (
                            <option key={year} value={year}>
                              {yearLabel(year)}
                            </option>
                          ))}
                        </select>
                      )}
                    </label>
                    <label>
                      海拔高度（m）
                      <input
                        type="number"
                        step="any"
                        min="-500"
                        max="9000"
                        placeholder="如 15"
                        value={state.alt}
                        onChange={(event) =>
                          change({ alt: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      风切变指数
                      <input
                        type="number"
                        step="any"
                        min="-1"
                        max="2"
                        required={needsExtrapolation}
                        placeholder="如 0.15"
                        value={windShearText}
                        onChange={(event) => {
                          setResult(undefined);
                          change({
                            windShear: event.target.value,
                            runId: undefined,
                          });
                        }}
                      />
                    </label>
                  </div>

                  <div className="ww-form-row ww-row-2">
                    <label>
                      中尺度空气密度参考高度（m）
                      <input
                        type="number"
                        min="0"
                        step="any"
                        required
                        placeholder="请输入参考高度"
                        value={densityReferenceText}
                        onChange={(event) => {
                          setResult(undefined);
                          change({
                            densityReferenceHeight: event.target.value,
                            density: "",
                            runId: undefined,
                          });
                        }}
                      />
                    </label>
                    <label>
                      {validDensityHeight
                        ? densityReferenceText +
                          " m 高度的中尺度空气密度（kg/m³）"
                        : "参考高度对应的中尺度空气密度（kg/m³）"}
                      <input
                        required
                        disabled={!validDensityHeight}
                        type="number"
                        step="any"
                        min="0.001"
                        max="2.999"
                        placeholder="如 1.225"
                        value={densityText}
                        onChange={(event) => {
                          setResult(undefined);
                          setResultError("");
                          change({
                            density: event.target.value,
                            runId: undefined,
                          });
                        }}
                      />
                    </label>
                  </div>
                  <div className="ww-form-row ww-row-2">
                    <label>
                      轮毂高度（m）
                      <input
                        type="number"
                        min="1"
                        step="any"
                        placeholder={
                          source ? `默认 ${source.height}` : "如 125"
                        }
                        value={hubHeightText}
                        onChange={(event) => {
                          setResult(undefined);
                          change({
                            hubHeight: event.target.value,
                            runId: undefined,
                          });
                        }}
                      />
                    </label>
                    <label>
                      轮毂空气密度（kg/m³）
                      <input
                        type="number"
                        step="any"
                        min="0.001"
                        max="2.999"
                        aria-invalid={hubDensityInvalid ? "true" : undefined}
                        value={hubDensityText}
                        placeholder={
                          estimatedHubDensity?.toFixed(3) ?? "自动推算"
                        }
                        onChange={(event) => {
                          setResult(undefined);
                          change({
                            hubDensity: event.target.value,
                            runId: undefined,
                          });
                        }}
                      />
                    </label>
                  </div>

                  <section
                    className="ww-extreme-settings"
                    aria-labelledby="assessment-extreme-heading"
                  >
                    <h3 id="assessment-extreme-heading">极大风速计算</h3>
                    <div className="ww-form-row ww-row-3">
                      <div className="ww-field-block">
                        <label
                          className="ww-field-caption"
                          htmlFor="assessment-basic-pressure"
                        >
                          风压法 · 基本风压（kN/m²）
                        </label>
                        <div className="ww-inline-input-group">
                          <input
                            id="assessment-basic-pressure"
                            type="number"
                            step="any"
                            min="0.01"
                            placeholder="自动匹配或手填"
                            value={
                              state.pressureOverride ??
                              pressureStation?.pressure ??
                              ""
                            }
                            onChange={(event) =>
                              change({
                                pressureOverride: event.target.value,
                                runId: undefined,
                              })
                            }
                          />
                          {state.pressureOverride !== undefined && (
                            <button
                              type="button"
                              className="ww-button"
                              onClick={() =>
                                change({
                                  pressureOverride: undefined,
                                  runId: undefined,
                                })
                              }
                            >
                              自动
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="ww-field-block">
                        <label
                          className="ww-field-caption ww-label-split"
                          htmlFor="assessment-multiplier-select"
                        >
                          <span>五倍平均风速法</span>
                          {recommendation?.k != null && (
                            <em className="ww-label-meta">
                              k = {recommendation.k.toFixed(2)}
                            </em>
                          )}
                        </label>
                        <select
                          id="assessment-multiplier-select"
                          value={multiplierChoice}
                          onChange={(event) => {
                            const choice = event.target.value;
                            change({
                              multiplier:
                                choice === "auto"
                                  ? state.multiplier
                                  : choice === "custom"
                                    ? multiplierText
                                    : choice,
                              manualMultiplier: choice !== "auto",
                              customMultiplier: choice === "custom",
                              runId: undefined,
                            });
                          }}
                        >
                          <option value="auto">
                            {recommendation?.multiplier != null
                              ? `自动推荐（${recommendation.multiplier} 倍）`
                              : "自动推荐"}
                          </option>
                          <option value="5">5 倍</option>
                          <option value="6">6 倍</option>
                          <option value="7">7 倍</option>
                          <option value="custom">自定义</option>
                        </select>
                        {multiplierChoice === "custom" && (
                          <input
                            required
                            type="number"
                            step="any"
                            min="0.1"
                            placeholder="输入自定义倍数"
                            aria-label="自定义倍数"
                            value={multiplierText}
                            onChange={(event) =>
                              change({
                                multiplier: event.target.value,
                                runId: undefined,
                              })
                            }
                          />
                        )}
                      </div>
                      <div className="ww-field-block">
                        <span className="ww-field-caption">五日雷暴法</span>
                        {!(source && source.interval_minutes !== 60) &&
                          !(combinedWindow && stormYears.length > 1) && (
                            <input
                              type="text"
                              readOnly
                              value="1 h 自动计算"
                              aria-label="五日雷暴法状态"
                            />
                          )}
                        {source && source.interval_minutes !== 60 && (
                          <label className="ww-inline-file">
                            <input
                              type="file"
                              accept=".txt"
                              aria-label="补传同高的 1 h 风速 TXT"
                              onChange={(event) =>
                                void upload(
                                  event.target.files?.[0],
                                  "thunderstorm",
                                )
                              }
                            />
                            {stormSource && (
                              <small className="ww-inline-note">
                                {stormSource.name}
                                {stormSource.height !== source.height &&
                                  ` · 须同高（${source.height} m）`}
                              </small>
                            )}
                          </label>
                        )}
                        {combinedWindow && stormYears.length > 1 && (
                          <select
                            aria-label="五日雷暴法计算年"
                            value={stormYear ?? ""}
                            onChange={(event) =>
                              change({
                                thunderstormYear: event.target.value
                                  ? Number(event.target.value)
                                  : undefined,
                                runId: undefined,
                              })
                            }
                          >
                            <option value="">自动选取计算年</option>
                            {stormYears.map((year) => (
                              <option key={year} value={year}>
                                {year} 年
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                  </section>

                  {missingRunItems.length > 0 && (
                    <p className="ww-inline-note ww-inline-warn" role="status">
                      待完善：{missingRunItems.join("、")}
                    </p>
                  )}

                  <div className="ww-report-actions">
                    <button
                      className="ww-button primary"
                      disabled={!canRun || busy}
                    >
                      {busy ? "正在计算…" : "开启风资源分析"}
                    </button>
                    {state.runId && (
                      <button
                        type="button"
                        className="ww-button"
                        onClick={() => onNavigate(2)}
                      >
                        查看已有结果
                      </button>
                    )}
                  </div>
                </fieldset>
              </form>
            )}

            {tab === LONG_TERM && (
              <div className="ww-assessment-longterm">
                {!source?.year ? (
                  <p className="ww-inline-note">
                    {source?.coverage_error ||
                      "请先在「数据资料」上传测风数据。"}
                  </p>
                ) : (
                  <>
                    <div className="ww-assessment-summary-bar">
                      <span>
                        资料期 {assessmentPeriod}（{windowYears} 年）
                      </span>
                      <span>
                        多年平均风速 {source.mean_speed?.toFixed(2)} m/s
                      </span>
                      <span>
                        {combinedWindow
                          ? "合并完整自然年分析"
                          : `推荐代表年 ${yearLabel(source.year)}`}
                      </span>
                    </div>
                    {windowYears === 20 && (
                      <section
                        className="ww-assessment-annual-chart"
                        aria-label="年际平均风速"
                      >
                        <h3>年际平均风速</h3>
                        <CartesianPlot
                          rows={(source.annual ?? []).map(
                            (mean_speed, index) => ({
                              period: (source.start_year ?? 0) + index,
                              mean_speed,
                            }),
                          )}
                          outputId="reference-years"
                          means={[
                            {
                              years: windowYears,
                              mean_speed: source.mean_speed,
                            },
                          ]}
                          selectedAnnualYear={analysisYear}
                        />
                      </section>
                    )}
                    <div className="ww-table-scroll">
                      <table className="ww-result-table ww-longterm-table">
                        <thead>
                          <tr>
                            <th>{rollingWindow ? "年度起止" : "自然年"}</th>
                            <th>平均风速（m/s）</th>
                            <th>较多年均值偏差</th>
                            <th>风年与偏差条</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(() => {
                            const annualList = source.annual ?? [];
                            const baseline = source.mean_speed || 1;
                            const maxAbsDev = Math.max(
                              1,
                              ...annualList.map((v) =>
                                Math.abs((v / baseline - 1) * 100),
                              ),
                            );
                            return annualList.map((value, index) => {
                              const year = (source.start_year ?? 0) + index;
                              const isSelected =
                                !combinedWindow && year === analysisYear;
                              const canSelect =
                                !combinedWindow && windowYears >= 5;
                              const label = rollingWindow
                                ? yearLabel(year)
                                : year;
                              const pickYear = () => {
                                if (!busy && state.analysisYear !== year)
                                  selectAnalysisYear(year);
                              };
                              const dev = (value / baseline - 1) * 100;
                              const kind =
                                dev > 2
                                  ? "大风年"
                                  : dev < -2
                                    ? "小风年"
                                    : "平风年";
                              const barClass = `ww-year-bar ${dev >= 0 ? "higher" : "lower"}${kind === "平风年" ? " typical" : ""}`;
                              return (
                                <tr
                                  key={year}
                                  onClick={
                                    canSelect && !busy ? pickYear : undefined
                                  }
                                  data-year-selectable={
                                    canSelect && !busy ? true : undefined
                                  }
                                  className={
                                    isSelected
                                      ? "ww-selected-year-row"
                                      : undefined
                                  }
                                >
                                  <td>
                                    {canSelect ? (
                                      <button
                                        type="button"
                                        className="ww-year-select"
                                        disabled={busy}
                                        aria-label={`将 ${yearLabel(year)} 设为分析年`}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          pickYear();
                                        }}
                                      >
                                        {label}
                                      </button>
                                    ) : (
                                      label
                                    )}
                                    {isSelected ? "（当前分析年）" : ""}
                                    {!combinedWindow &&
                                    year === source.year &&
                                    year !== analysisYear
                                      ? "（推荐）"
                                      : ""}
                                  </td>
                                  <td>{value.toFixed(2)}</td>
                                  <td>
                                    {dev > 0 ? "+" : ""}
                                    {dev.toFixed(2)}%
                                  </td>
                                  <td>
                                    <span className="ww-longterm-bar-cell">
                                      <span className="ww-longterm-kind">
                                        {kind}
                                      </span>
                                      <span
                                        className="ww-year-track ww-longterm-track"
                                        aria-hidden="true"
                                      >
                                        <span className={barClass}>
                                          <i
                                            style={{
                                              width: `${(100 * Math.abs(dev)) / maxAbsDev}%`,
                                            }}
                                          />
                                        </span>
                                      </span>
                                    </span>
                                  </td>
                                </tr>
                              );
                            });
                          })()}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === ENERGY && (
              <>
                <EnergySensitivityTable
                  losses={energyLosses}
                  custom={customEnergyLosses}
                  totals={sensitivity?.totals}
                  onChange={(energyLosses) => change({ energyLosses })}
                  onChangeCustom={(customEnergyLosses) =>
                    change({ customEnergyLosses })
                  }
                />
                <EnergyResultTable
                  file={state.energy}
                  kmz={state.energyKMZ}
                  match={state.energyMatch}
                  settings={energySettings}
                  factor={combinedFactorNum}
                  onManageFiles={() => setTab(DATA)}
                  onSettings={(energySettings) => change({ energySettings })}
                />
              </>
            )}
            {errorNotice}
          </section>
        </div>
      </div>
    );

  if (page === 2) {
    const shown = titles;
    const active = chosen;
    const result = runMeta?.id === visibleRunId ? savedResult : undefined;
    const defaultChart = result?.charts?.find(
      (entry) => entry.title === active,
    );
    const isWeibull = active === "威布尔分布图";
    const preferredMethod = state.weibullMethod ?? "mle";
    const alternate = isWeibull
      ? result?.weibull_charts?.[preferredMethod]
      : undefined;
    const chart = alternate ?? defaultChart;
    const method = alternate ? preferredMethod : "mle";
    const statistics = active ? result?.tables?.[active] : undefined;
    return (
      <div className="ww-results ww-assessment">
        {viewHistory && (runOutdated || visibleRunId !== state.runId) && (
          <p className="ww-recalc-banner" role="status">
            正在查看已保存的历史结果。使用当前配置或最新规则生成报告时，请重新运行风资源分析。
          </p>
        )}
        <div className="ww-gallery-filter ww-assessment-topbar">
          <div className="ww-assessment-topbar-meta">
            <strong>结果数据</strong>
            {result && (
              <span>
                {rollingWindow &&
                result.analysis_start_date &&
                result.analysis_end_exclusive
                  ? periodText(
                      result.analysis_start_date,
                      result.analysis_end_exclusive,
                    )
                  : (result.analysis_start_year !== undefined &&
                    result.analysis_end_year !== undefined &&
                    result.analysis_start_year !== result.analysis_end_year
                      ? `${result.analysis_start_year}–${result.analysis_end_year}`
                      : result.year) + " 年"}
                {" · 轮毂 "}
                {result.hub_height_m ?? result.height} m
                {result.density_adjustment
                  ? ` · 密度 ${result.density_adjustment.hub_density.toFixed(3)} kg/m³`
                  : ""}
                {result.window_years
                  ? ` · 基准资料 ${result.window_years} 年`
                  : ""}
                {result.interval_minutes
                  ? ` · ${result.interval_minutes === 10 ? "10 min" : "1 h"}`
                  : ""}
              </span>
            )}
          </div>
          <div className="ww-assessment-topbar-actions">
            <button
              className="ww-button"
              type="button"
              onClick={() => {
                setTab(WIND);
                onNavigate(1);
              }}
            >
              调整分析配置
            </button>
            <button
              className="ww-button primary"
              type="button"
              onClick={() => onNavigate(3)}
            >
              生成评估报告
            </button>
          </div>
        </div>
        <div className="ww-gallery-layout">
          <aside
            className="ww-chart-list ww-assessment-nav"
            aria-label="资源评估成果"
          >
            {shown.map((title) => (
              <button
                key={title}
                type="button"
                className={title === active ? "active" : ""}
                aria-label={title}
                title={title}
                aria-current={title === active ? "true" : undefined}
                onClick={() => setChosen(title)}
              >
                <strong>{shortTitles[title]}</strong>
              </button>
            ))}
          </aside>
          <section className="ww-panel ww-chart-stage">
            {active && (
              <div className="ww-assessment-chart-heading">
                <h2>{active}</h2>
                {isWeibull &&
                  result?.weibull_charts &&
                  (chart || Object.keys(result.weibull_charts).length > 0) && (
                    <label>
                      拟合算法
                      <select
                        value={method}
                        onChange={(event) =>
                          change({
                            weibullMethod: event.target.value as WeibullMethod,
                          })
                        }
                      >
                        {Object.entries(weibullMethods).map(
                          ([value, label]) => (
                            <option
                              key={value}
                              value={value}
                              disabled={
                                value === "mle"
                                  ? !defaultChart
                                  : !result.weibull_charts?.[
                                      value as WeibullMethod
                                    ]
                              }
                            >
                              {label}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                  )}
              </div>
            )}
            {active === "风速和风功率密度月变化图" &&
              result?.power_density_grade && (
                <p className="ww-inline-note">
                  风功率密度等级：
                  <strong>
                    {result.power_density_grade.grade
                      ? `${result.power_density_grade.grade} 级`
                      : result.power_density_grade.manual_review
                        ? "报告留空，待人工填写"
                        : "待复核"}
                  </strong>
                  {result.power_density_grade.method ===
                    "height_extrapolation" &&
                    result.power_density_grade.power_density != null &&
                    ` · ${result.power_density_grade.height_m} m 推算风功率密度 ${result.power_density_grade.power_density.toFixed(2)} W/m²`}
                </p>
              )}
            {resultError ? (
              <div className="ww-assessment-empty">
                <p role="alert">{resultError}</p>
                <button
                  className="ww-button primary"
                  type="button"
                  onClick={() => {
                    setTab(WIND);
                    onNavigate(1);
                  }}
                >
                  前往风资源分析
                </button>
              </div>
            ) : !visibleRunId ? (
              <div className="ww-assessment-empty">
                <strong>0 / {shown.length} 组成果可用</strong>
                <p className="ww-inline-note">
                  完成风资源分析配置并运行后，可在此查看全套图表与统计表。
                </p>
                <button
                  className="ww-button primary"
                  type="button"
                  onClick={() => {
                    setTab(WIND);
                    onNavigate(1);
                  }}
                >
                  前往风资源分析
                </button>
              </div>
            ) : !result ? (
              <p role="status">正在读取计算结果…</p>
            ) : active === "五十年极大风速" && result.extreme ? (
              <ExtremeWindResult result={result.extreme} />
            ) : !chart ? (
              <p className="ww-inline-note">当前资料无法生成这张图。</p>
            ) : (
              (() => {
                const syncKey = `${visibleRunId ?? ""}:${active}`;
                const linkedIndex =
                  hoveredPoint.key === syncKey ? hoveredPoint.index : null;
                const pinnedIndex =
                  pinnedPoint.key === syncKey ? pinnedPoint.index : null;
                const chartActiveIndex = linkedIndex ?? pinnedIndex;
                const summaryStart =
                  (statistics?.rows.length ?? 0) -
                  (statistics?.summary_rows ?? 0);
                const canSyncRows =
                  !!statistics &&
                  !!chart.rows &&
                  summaryStart === chart.rows.length;
                return (
                  <>
                    <div className="ww-assessment-plot">
                      {chart.rows && chart.plot === "rose" ? (
                        <RoseChart
                          rows={chart.rows}
                          title={chart.title}
                          energy={chart.energy}
                          activeIndex={canSyncRows ? chartActiveIndex : null}
                          onHoverIndex={
                            canSyncRows
                              ? (index) =>
                                  setHoveredPoint({ key: syncKey, index })
                              : undefined
                          }
                        />
                      ) : chart.rows && chart.fields ? (
                        <Plot
                          rows={chart.rows}
                          fields={chart.fields}
                          title={chart.title}
                          outputId={chart.plot}
                          fit={chart.fit}
                          fitMethod={
                            chart.plot === "weibull"
                              ? method === "mle"
                                ? "二参数最大似然法（MLE）"
                                : weibullMethods[method]
                              : undefined
                          }
                          activeIndex={canSyncRows ? chartActiveIndex : null}
                          onHoverIndex={
                            canSyncRows
                              ? (index) =>
                                  setHoveredPoint({ key: syncKey, index })
                              : undefined
                          }
                        />
                      ) : chart.image ? (
                        <img
                          src={"data:image/png;base64," + chart.image}
                          alt={chart.title}
                        />
                      ) : null}
                    </div>
                    {chart.plot === "weibull" &&
                      typeof chart.fit?.positive_count === "number" && (
                        <p className="ww-inline-note">
                          {result.interval_minutes === 10 ? "10 min" : "1 h"}{" "}
                          序列 · 正风速样本{" "}
                          {chart.fit.positive_count.toLocaleString("zh-CN")} 条
                          · 零风速比例{" "}
                          {(Number(chart.fit.zero_fraction) * 100).toFixed(2)}%
                        </p>
                      )}
                    {chart.plot === "rose" && result.monthly_roses && (
                      <section className="ww-assessment-monthly-roses">
                        <h3>
                          {chart.energy
                            ? "各月风能频率玫瑰图"
                            : "各月风向频率玫瑰图"}
                        </h3>
                        <div className="ww-rose-month-grid">
                          {result.monthly_roses[
                            chart.energy ? "energy_frequency" : "frequency"
                          ].map((rows, i) =>
                            rows.length ? (
                              <RoseChart
                                key={i}
                                title={`${i + 1} 月`}
                                rows={rows}
                                energy={chart.energy}
                                compact
                              />
                            ) : (
                              <div key={i} className="ww-simple-empty">
                                <strong>{i + 1} 月</strong>
                                <p>有效资料不足</p>
                              </div>
                            ),
                          )}
                        </div>
                      </section>
                    )}
                    {statistics && (
                      <div className="ww-table-scroll ww-assessment-table">
                        <table className="ww-result-table">
                          <caption>报告统计表</caption>
                          <colgroup>
                            {statistics.headers.map((header) => (
                              <col key={header} />
                            ))}
                          </colgroup>
                          <thead>
                            <tr>
                              {statistics.headers.map((header) => (
                                <th scope="col" key={header}>
                                  {header}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {statistics.rows.map(
                              ([label, ...values], index) => {
                                const isSummary = index >= summaryStart;
                                const isLinked =
                                  !isSummary &&
                                  canSyncRows &&
                                  linkedIndex === index;
                                const isPinned =
                                  !isSummary && pinnedIndex === index;
                                const rowClass = isSummary
                                  ? "ww-assessment-total"
                                  : [
                                      "ww-row-interactive",
                                      isLinked ? "ww-row-linked" : "",
                                      isPinned ? "ww-row-pinned" : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" ");
                                return (
                                  <tr
                                    key={label}
                                    className={rowClass}
                                    onMouseEnter={
                                      !isSummary && canSyncRows
                                        ? () =>
                                            setHoveredPoint({
                                              key: syncKey,
                                              index,
                                            })
                                        : undefined
                                    }
                                    onMouseLeave={
                                      !isSummary && canSyncRows
                                        ? () =>
                                            setHoveredPoint((prev) =>
                                              prev.key === syncKey &&
                                              prev.index === index
                                                ? { key: syncKey, index: null }
                                                : prev,
                                            )
                                        : undefined
                                    }
                                    onClick={
                                      !isSummary
                                        ? () => {
                                            if (
                                              window.getSelection()?.toString()
                                            )
                                              return;
                                            setPinnedPoint((prev) =>
                                              prev.key === syncKey &&
                                              prev.index === index
                                                ? { key: syncKey, index: null }
                                                : { key: syncKey, index },
                                            );
                                          }
                                        : undefined
                                    }
                                  >
                                    <th scope="row">{label}</th>
                                    {values.map((value, column) => (
                                      <td key={column}>{value}</td>
                                    ))}
                                  </tr>
                                );
                              },
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                );
              })()
            )}
          </section>
        </div>
      </div>
    );
  }

  return (
    <section className="ww-panel ww-assessment ww-assessment-export-card">
      <div className="ww-assessment-export-header">
        <div>
          <h2>风资源评估报告</h2>
          {template && (
            <p className="ww-inline-note">
              内置模板：{template.title} · v{template.version}
            </p>
          )}
        </div>
        {templateUrl && (
          <a className="ww-button" href={templateUrl + "/source"}>
            下载内置模板
          </a>
        )}
      </div>

      {source?.year && (
        <div className="ww-assessment-export-meta">
          <div>
            <span>测风数据</span>
            <strong>{source.name}</strong>
          </div>
          <div>
            <span>分析期</span>
            <strong>
              {rollingWindow && analysisYear !== undefined
                ? yearLabel(analysisYear)
                : analysisStart === analysisEnd
                  ? `${analysisStart} 年`
                  : `${analysisStart}–${analysisEnd} 年`}
            </strong>
          </div>
          <div>
            <span>轮毂高度 / 空气密度</span>
            <strong>
              {hubHeight ?? source.height} m ·{" "}
              {hubDensityPreview !== undefined
                ? `${hubDensityPreview.toFixed(3)} kg/m³`
                : "—"}
            </strong>
          </div>
          <div>
            <span>综合折减系数</span>
            <strong>{combinedFactorText}%</strong>
          </div>
        </div>
      )}

      {runOutdated ? (
        <div className="ww-recalc-banner" role="status">
          当前成果由旧版计算生成（v{runVersion ?? 0}
          ），请返回「风资源分析」重新计算后再导出。
        </div>
      ) : !state.runId && state.hasAnalyzed ? (
        <div className="ww-recalc-banner" role="status">
          分析配置已修改，当前成果已失效，请重新运行风资源分析后再生成报告。
        </div>
      ) : !state.runId ? (
        <p className="ww-inline-note">
          请先在「风资源分析」完成配置并运行分析。
        </p>
      ) : null}
      {combinedFactorNum === undefined && (
        <p className="ww-inline-note ww-inline-warn" role="status">
          请在「发电量分析」检查折减系数后再导出。
        </p>
      )}
      <div className="ww-report-actions">
        <button
          className="ww-button primary"
          type="button"
          disabled={
            !templateUrl ||
            !state.runId ||
            runOutdated ||
            busy ||
            combinedFactorNum === undefined
          }
          onClick={() => void download()}
        >
          {busy ? "正在生成报告…" : "生成 Word 评估报告"}
        </button>
        {savedNotice && (
          <span className="ww-inline-note" role="status">
            {savedNotice}
          </span>
        )}
        {savedNotice && !isArchived && onArchiveProject && (
          <button
            className="ww-button"
            type="button"
            onClick={onArchiveProject}
          >
            归档至历史项目
          </button>
        )}
        <button
          className={
            runOutdated || (!state.runId && state.hasAnalyzed)
              ? "ww-button primary"
              : "ww-button"
          }
          type="button"
          onClick={() => {
            setTab(WIND);
            onNavigate(1);
          }}
        >
          {runOutdated || (!state.runId && state.hasAnalyzed)
            ? "返回重新分析"
            : "调整分析配置"}
        </button>
      </div>
      {errorNotice}
    </section>
  );
}

function ExtremeWindResult({
  result,
}: {
  result: NonNullable<Result["extreme"]>;
}) {
  const station = result.station;
  const pressureSource = station?.manual
    ? "手动填写"
    : station
      ? [
          station.level && pressureLevels[station.level],
          (station.province ?? "") + station.name,
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
  return (
    <>
      <div className="ww-extreme-summary">
        <div>
          <span>前期采用值 · 标准空气密度</span>
          <strong>{result.adopted?.toFixed(2)} m/s</strong>
        </div>
        <span>场址空气密度 {result.density.toFixed(3)} kg/m³</span>
      </div>
      <div className="ww-table-scroll ww-assessment-table ww-extreme-table">
        <table className="ww-result-table" aria-label="极大风速估算方法对比">
          <thead>
            <tr>
              <th scope="col">方法</th>
              <th scope="col">计算依据</th>
              <th scope="col">
                场址密度风速
                <br />
                m/s
              </th>
              <th scope="col">
                标准密度风速
                <br />
                m/s
              </th>
            </tr>
          </thead>
          <tbody>
            {station && result.pressure_standard !== null && (
              <tr>
                <th scope="row">风压法</th>
                <td>
                  <strong>{station.pressure} kN/m²</strong>
                  <small>{pressureSource}</small>
                </td>
                <td>{result.pressure_site?.toFixed(2) ?? "—"}</td>
                <td>{result.pressure_standard.toFixed(2)}</td>
              </tr>
            )}
            <tr>
              <th scope="row">平均风速倍数法</th>
              <td>
                <strong>
                  {(result.mean_speed_used ?? result.mean_speed).toFixed(2)} m/s
                  × {result.multiplier}
                </strong>
                <small>平均风速保留两位小数后乘倍数</small>
              </td>
              <td>{result.site_speed.toFixed(2)}</td>
              <td>{result.multiplier_standard.toFixed(2)}</td>
            </tr>
            {result.thunderstorm && (
              <tr>
                <th scope="row">五日雷暴法</th>
                <td>
                  {result.thunderstorm.year} 年 · {result.thunderstorm.height} m
                  · {result.thunderstorm.sample_size} 组五日最大风速（1 h）
                </td>
                <td>{result.thunderstorm.site_speed.toFixed(2)}</td>
                <td>{result.thunderstorm.standard_speed.toFixed(2)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
