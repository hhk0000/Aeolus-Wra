import { useAssessmentFiles } from "./useAssessmentFiles";
import { useAssessmentReport } from "./useAssessmentReport";
import { useAssessmentResult } from "./useAssessmentResult";
import { api } from "../api";
import { assessmentFiles } from "../assessmentHistory";
import {
  convertLegacyAirDensity,
  convertLegacyEnergyLosses,
  energySensitivity,
} from "../energySensitivity";
import { useEffect, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
  type Assessment,
  identifiedDensity,
  initial,
  pressureLevels,
  type PressureLibrary,
  type PressureStation,
  REQUIRED_CALCULATION_VERSION,
  type Source,
  type WindSubTab,
  DATA,
  WIND,
} from "./assessmentModel";

export function useMesoscale({
  project,
  region,
  workspaceId,
  projectId,
  page,
  onNavigate,
  onProjectChanged,
  viewHistory = false,
}: MesoscaleProps) {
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
  const windSubTab: WindSubTab = state.windSubTab ?? "long-term";

  const [pressureLibrary, setPressureLibrary] = useState<PressureLibrary>();
  const [pressureLookup, setPressureLookup] = useState<{
    place: string;
    station?: PressureStation | null;
    error?: string;
  }>();
  const [multiplierSuggestion, setMultiplierSuggestion] = useState<{
    key: string;
    k: number | null;
    multiplier: number | null;
  }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const {
    savedResult,
    setResult,
    resultError,
    setResultError,
    runMeta,
    visibleRunId,
    runVersion,
    runOutdated,
    template,
    templateUrl,
  } = useAssessmentResult({
    page,
    viewHistory,
    runId: state.runId,
    lastRunId: state.lastRunId,
    setError,
  });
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
  const periodQueryKey =
    state.periodStart && state.periodEnd
      ? `${state.periodStart}:${state.periodEnd}`
      : "";
  const multiplierKey =
    source?.id &&
    `${source.id}:${selectedAnalysisYear ?? ""}:${periodQueryKey}`;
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

  const shearRequired =
    needsExtrapolation || !!pressureStation || pressureOverride !== undefined;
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
    const params = new URLSearchParams();
    if (state.periodStart && state.periodEnd) {
      params.set("period_start", state.periodStart);
      params.set("period_end", state.periodEnd);
    }
    const qs = params.toString();
    void api<Source>(
      "/reports/assessment/files/source/" + sourceId + (qs ? "?" + qs : ""),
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
  }, [
    sourceId,
    needsSourceRefresh,
    needsAnalysisMetadata,
    state.periodStart,
    state.periodEnd,
  ]);

  useEffect(() => {
    if (!sourceId || !source?.year || !multiplierKey) return;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (selectedAnalysisYear !== undefined)
      params.set("analysis_year", String(selectedAnalysisYear));
    if (state.periodStart && state.periodEnd) {
      params.set("period_start", state.periodStart);
      params.set("period_end", state.periodEnd);
    }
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
  }, [
    sourceId,
    source?.year,
    selectedAnalysisYear,
    multiplierKey,
    state.periodStart,
    state.periodEnd,
  ]);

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
    (!shearRequired ||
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
  const missingRunItems: string[] = [];
  if (source?.year) {
    if (!validDensityHeight) missingRunItems.push("中尺度空气密度参考高度");
    if (!Number.isFinite(density) || density <= 0 || density >= 3) {
      missingRunItems.push("中尺度数据空气密度（0–3）");
    }
    if (
      shearRequired &&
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

  function change(values: Partial<Assessment>) {
    setState((current) => ({
      ...current,
      ...values,
      ...(("energy" in values && current.energy?.id !== values.energy?.id) ||
      "energySettings" in values
        ? {
            curves: current.curves?.map((c) => ({
              ...c,
              binding: undefined,
              confirmed: false,
            })),
            curveEnergyId: values.energy?.id ?? current.energy?.id,
          }
        : {}),
    }));
  }

  const {
    energySettings,
    legacyEnergyId,
    removeDialog,
    removeKMZ,
    removeSource,
    upload,
    uploadEnergyKMZ,
    uploadingKMZ,
  } = useAssessmentFiles({
    state,
    setState,
    change,
    projectId,
    onProjectChanged,
    busy,
    setBusy,
    setError,
    clearResult: (clearError) => {
      if (clearError) setResultError("");
      setResult(undefined);
    },
  });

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
        ...(state.periodStart && state.periodEnd
          ? {
              period_start: state.periodStart,
              period_end: state.periodEnd,
            }
          : {}),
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

  function openWindTab(subTab: WindSubTab) {
    setError("");
    setTab(WIND);
    change({ windSubTab: subTab });
  }

  async function updateLongTermPeriod(
    periodStart?: string,
    periodEnd?: string,
  ) {
    if (!source || busy) return;
    setBusy(true);
    setError("");
    try {
      const fresh = await api<Source>(
        `/reports/assessment/files/source/${source.id}/long-term`,
        {
          period_start: periodStart ?? null,
          period_end: periodEnd ?? null,
        },
      );
      setResult(undefined);
      setResultError("");
      setState((current) => {
        if (current.source?.id !== source.id) return current;
        const nextCombined =
          (fresh.window_years ?? 0) > 1 && (fresh.window_years ?? 0) < 5;
        const keepAnalysisYear =
          !nextCombined &&
          current.analysisYear !== undefined &&
          fresh.start_year !== undefined &&
          fresh.end_year !== undefined &&
          current.analysisYear >= fresh.start_year &&
          current.analysisYear <= fresh.end_year
            ? current.analysisYear
            : undefined;
        const keepStormYear =
          current.thunderstormYear !== undefined &&
          fresh.start_year !== undefined &&
          fresh.end_year !== undefined &&
          current.thunderstormYear >= fresh.start_year &&
          current.thunderstormYear <= fresh.end_year
            ? current.thunderstormYear
            : undefined;
        return {
          ...current,
          source: fresh,
          periodStart: periodStart || undefined,
          periodEnd: periodEnd || undefined,
          analysisYear: keepAnalysisYear,
          thunderstormYear: keepStormYear,
          runId: undefined,
        };
      });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const { download, savedNotice } = useAssessmentReport({
    templateUrl,
    source,
    state,
    busy,
    sensitivity,
    legacyEnergyId,
    energySettings,
    setError,
    project,
    setBusy,
    density,
    densityReferenceHeight,
    hubHeight,
    hubDensity,
    windShear,
    selectedAnalysisYear,
    combinedFactorText,
    projectId,
    region,
    extremeOptions,
    latText,
    lonText,
    setState,
    onProjectChanged,
  });

  return {
    analysisEnd,
    analysisStart,
    analysisYear,
    analysisYears,
    analyze,
    assessmentPeriod,
    busy,
    canRun,
    change,
    combinedFactorNum,
    combinedFactorText,
    combinedWindow,
    customEnergyLosses,
    densityReferenceText,
    densityText,
    deviation,
    download,
    energyLosses,
    energySettings,
    error,
    estimatedHubDensity,
    hubDensityInvalid,
    hubDensityPreview,
    hubDensityText,
    hubHeight,
    hubHeightText,
    latText,
    lonText,
    missingRunItems,
    multiplierChoice,
    multiplierText,
    needsExtrapolation,
    openWindTab,
    periodText,
    place,
    pressureNote,
    pressureStation,
    recommendation,
    removeDialog,
    removeKMZ,
    removeSource,
    resultError,
    rollingWindow,
    runMeta,
    runOutdated,
    runVersion,
    savedNotice,
    savedResult,
    selectAnalysisYear,
    sensitivity,
    setError,
    setResult,
    setResultError,
    setTab,
    source,
    state,
    stormSource,
    stormYear,
    stormYears,
    tab,
    template,
    templateUrl,
    updateLongTermPeriod,
    upload,
    uploadEnergyKMZ,
    uploadingKMZ,
    validDensityHeight,
    visibleRunId,
    windShearText,
    windSubTab,
    windowYears,
    yearLabel,
  };
}

export type MesoscaleModel = ReturnType<typeof useMesoscale> &
  AssessmentViewProps;

export type MesoscaleProps = {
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
};

type AssessmentViewProps = Pick<
  MesoscaleProps,
  "viewHistory" | "onArchiveProject" | "onNavigate" | "isArchived"
> & {
  chosen: string;
  setChosen: Dispatch<SetStateAction<AssessmentViewProps["chosen"]>>;
  hoveredPoint: { key: string; index: number | null };
  setHoveredPoint: Dispatch<
    SetStateAction<AssessmentViewProps["hoveredPoint"]>
  >;
  pinnedPoint: { key: string; index: number | null };
  setPinnedPoint: Dispatch<SetStateAction<AssessmentViewProps["pinnedPoint"]>>;
};
