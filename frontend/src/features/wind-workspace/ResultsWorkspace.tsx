import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";
import {
  loadReadingSettings,
  readingDefault,
  useChartColors,
  type ReadingSettings,
} from "../../app/chartReading";
import { weibullMethods, type WeibullMethod } from "./weibullMethods";
import { activateTower } from "./autoSetup";
import { OUTPUTS, SOURCE_TYPES, outputStatus } from "./model";
import type {
  OutputSpec,
  ConcurrentJob,
  SourceKind,
  WorkspaceTab,
  WorkspaceViewProps,
} from "./model";
import { CartesianPlot, WindProfilePlot } from "./BaseResultView";
import { RoseChart } from "./RoseChart";
import { RoseComparison } from "./RoseComparison";
import { ExtremeTable, type ExtremeRecord } from "./FeasibilityExtreme";
import { useReferenceWindow } from "./useReferenceWindow";
import { ResultView } from "./ResultView";
import WorkspaceReportExport from "./WorkspaceReportExport";
import { ChartTextScale } from "./chartText";
import { api, type Run, type RunOutput } from "./api";
import { ConcurrentCharts } from "./ConcurrentCharts";
import type { ConcurrentComparison } from "./ConcurrentCharts";
import "./workspace.css";

function changeLabel(id: string) {
  return id === "monthly"
    ? "月变化"
    : id === "hourly"
      ? "日变化"
      : "各月日内变化";
}

export type GalleryFilter = SourceKind | "all" | "correlation" | "concurrent";
export type GalleryTarget = {
  filter?: GalleryFilter;
  activeId?: string;
  pairIndex?: number;
};

interface ResultsProps extends WorkspaceViewProps {
  onConfigure: (tab: WorkspaceTab) => void;
  projectId?: number;
  concurrentJobId?: string;
  galleryTarget?: GalleryTarget;
  reading?: ReadingSettings;
}
const gallerySelection = new Map<
  number,
  { filter: GalleryFilter; activeId: string; pairIndex: number }
>();

function ConcurrentGalleryResult({ job }: { job: ConcurrentJob }) {
  const [result, setResult] = useState<ConcurrentComparison>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api<ConcurrentComparison>(
      `/concurrent/${job.id}`,
      undefined,
      controller.signal,
    )
      .then(setResult)
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => controller.abort();
  }, [job.id, attempt]);
  return (
    <>
      <h2>{job.title || "同期分析结果对比"}</h2>
      <p>
        {job.start.replace("T", " ")} → {job.end.replace("T", " ")}（终点不含）
      </p>
      <div className="ww-concurrent-grid ww-concurrent-sources">
        {job.sources.map((source, index) => (
          <section key={index}>
            <h3>{index === 0 ? "数据 A" : "数据 B"}</h3>
            <p>{source.label}</p>
            {source.channels.map((channel) => (
              <p key={channel}>{channel}</p>
            ))}
          </section>
        ))}
      </div>
      {result ? (
        <>
          <p className="ww-inline-note">
            {result.config.aggregation === "hourly"
              ? "完整小时对齐"
              : "原始步长对齐"}
            {" · "}
            {result.config.paired_only
              ? "仅保留双方同时有数据的时刻"
              : "保留任一侧有数据的时刻"}
          </p>
          <ConcurrentCharts result={result} />
        </>
      ) : error ? (
        <div className="ww-chart-actions">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="ww-button"
            onClick={() => {
              setError("");
              setAttempt((previous) => previous + 1);
            }}
          >
            重新载入
          </button>
        </div>
      ) : (
        <p role="status">正在加载同期分析结果…</p>
      )}
    </>
  );
}

function referenceWindYear(output?: RunOutput) {
  const windows = (
    Array.isArray(output?.summary?.means) ? output.summary.means : []
  ) as { years: number; mean_speed: number | null }[];
  const baseline = windows.find(
    (window) =>
      typeof window?.mean_speed === "number" &&
      Number.isFinite(window.mean_speed) &&
      window.mean_speed > 0,
  );
  const concurrent = output?.rows?.find((row) => row.concurrent === true);
  if (
    typeof baseline?.mean_speed !== "number" ||
    concurrent?.complete !== true ||
    typeof concurrent.mean_speed !== "number" ||
    !Number.isFinite(concurrent.mean_speed)
  )
    return { baseline, windYear: undefined };
  const ratio = concurrent.mean_speed / baseline.mean_speed;
  const category =
    concurrent.mean_speed > baseline.mean_speed * 1.02
      ? "大风年"
      : concurrent.mean_speed < baseline.mean_speed * 0.98
        ? "小风年"
        : "平风年";
  const deviation = (ratio - 1) * 100;
  return {
    baseline,
    windYear: `${category} (${deviation >= 0 ? "+" : ""}${deviation.toFixed(1)}%)`,
  };
}

function GalleryOverview({
  run,
  referenceRun,
  hubHeight,
  roseStyle,
  extremeRecord,
  onSelect,
}: {
  run?: Run;
  referenceRun?: Run;
  hubHeight: string;
  densityMinimum?: number;
  roseStyle: ReadingSettings["roseStyle"];
  extremeRecord?: ExtremeRecord;
  onSelect: (id: string) => void;
}) {
  const chartColors = useChartColors();
  const referenceOutput = referenceRun?.outputs["reference-years"];
  const { baseline, windYear } = referenceWindYear(referenceOutput);
  const referenceRows =
    referenceOutput?.status === "ready"
      ? (referenceOutput.rows ?? []).slice(-(baseline?.years || Infinity))
      : [];
  if (!run && !referenceRows.some((row) => Number.isFinite(row.mean_speed)))
    return (
      <div className="ww-simple-empty">
        <h3>当前测风塔暂无资源统计成果</h3>
      </div>
    );
  const monthly = run?.outputs.monthly?.summary?.channels;
  const channels = Array.isArray(monthly)
    ? (monthly as Record<string, unknown>[])
    : [];
  const matching = channels.filter(
    (channel) => Number(channel.height) === Number(hubHeight),
  );
  const representative = matching.length === 1 ? matching[0] : undefined;
  const height = representative ? `（${String(representative.height)} m）` : "";
  const metrics = [
    {
      label: `代表高度平均风速${height}`,
      value: representative?.mean_speed,
      digits: 2,
      unit: " m/s",
    },
    {
      label: `风功率密度${height}`,
      value: representative?.power_density,
      digits: 1,
      unit: " W/m²",
    },
    {
      label: "空气密度（工程计算值）",
      value: run?.outputs.density?.summary?.density,
      digits: 3,
      unit: " kg/m³",
    },
    {
      label: "综合风切变指数 α",
      value: run?.outputs.shear?.summary?.alpha,
      digits: 4,
      unit: "",
    },
  ];
  const { start, end } = run?.config ?? {};
  const rowsFor = (id: string) =>
    run?.outputs[id]?.status === "ready" ? (run?.outputs[id].rows ?? []) : [];
  const isRepresentative = (row: Record<string, unknown>) =>
    representative &&
    row.height === representative.height &&
    row.channel === representative.channel;
  const monthlyRows = rowsFor("monthly").filter(isRepresentative);
  const densityRows = rowsFor("density").filter((row) =>
    /^(?:[1-9]|1[0-2])$/.test(String(row.period)),
  );
  const densityValues = densityRows.flatMap(({ density }) =>
    typeof density === "number" && Number.isFinite(density) ? [density] : [],
  );
  const densityMean =
    densityValues.length > 0
      ? densityValues.reduce((sum, value) => sum + value, 0) /
        densityValues.length
      : undefined;
  const weibullRows = rowsFor("weibull").filter(isRepresentative);
  const roseRows = rowsFor("annual-rose");
  const roseLayer =
    roseRows.find(
      (row) => isRepresentative(row) && Number.isFinite(row.frequency),
    ) ??
    roseRows.find(
      (row) =>
        representative &&
        row.height === representative.height &&
        typeof row.channel === "string" &&
        row.channel.startsWith(`${String(representative.channel)} / WD-`) &&
        Number.isFinite(row.frequency),
    );
  const rosePreview = roseRows.filter(
    (row) =>
      roseLayer &&
      row.channel === roseLayer.channel &&
      row.height === roseLayer.height &&
      row.direction_height === roseLayer.direction_height &&
      row.direction_channel === roseLayer.direction_channel &&
      Number.isFinite(row.frequency),
  );
  const shear = run?.outputs.shear;
  const shearProfile = shear?.summary?.profile;
  const turbulenceRows = rowsFor("turbulence").filter(
    (row) =>
      row.sufficient_samples !== false &&
      (Number.isFinite(row.mean) ||
        Number.isFinite(row.characteristic) ||
        Number.isFinite(row.representative)),
  );
  const tiLayer = turbulenceRows.reduce<
    (typeof turbulenceRows)[number] | undefined
  >(
    (highest, row) =>
      !highest || Number(row.height) > Number(highest.height) ? row : highest,
    undefined,
  );
  const tiPreview = turbulenceRows.filter(
    (row) =>
      tiLayer &&
      row.channel === tiLayer.channel &&
      row.height === tiLayer.height,
  );
  const tiNote = [15, 10].map((speed) => {
    const value = tiPreview.find(
      (row) => Number(row.bin) === speed,
    )?.representative;
    return `${speed} m/s 代表 TI ${typeof value === "number" && Number.isFinite(value) ? value.toFixed(3) : "—"}`;
  });
  const weibullChannels = run?.outputs.weibull?.summary?.channels;
  const weibullFit =
    Array.isArray(weibullChannels) && representative
      ? (weibullChannels as Record<string, unknown>[]).find(
          (channel) => channel.channel === representative.channel,
        )
      : undefined;
  const method = String(run?.config.weibull_method ?? "mle");
  const methodLabel = Object.hasOwn(weibullMethods, method)
    ? weibullMethods[method as WeibullMethod].replace("（默认）", "")
    : method;
  const previews = [
    {
      id: "reference-years",
      title: "中尺度长期风速变化",
      note: windYear
        ? `同期风年：${windYear}`
        : baseline
          ? "同期资料不足，无法判定风年。"
          : "没有完整的中尺度多年窗口，无法绘制均值线或判定风年。",
      plot: referenceRows.some((row) => Number.isFinite(row.mean_speed)) && (
        <CartesianPlot
          rows={referenceRows}
          outputId="reference-years"
          means={baseline ? [baseline] : []}
        />
      ),
    },
    {
      id: "density",
      title: "空气密度月变化",
      note:
        densityMean === undefined
          ? undefined
          : `各月均值的算术平均 ${densityMean.toFixed(3)} kg/m³`,
      plot: densityMean !== undefined && (
        <CartesianPlot
          rows={densityRows}
          outputId="density"
          bars={false}
          densityMinimum={0}
          densityMean={densityMean}
        />
      ),
    },
    {
      id: "turbulence",
      title:
        tiLayer && Number.isFinite(tiLayer.height)
          ? `湍流强度（${String(tiLayer.height)} m 实测）`
          : "湍流强度",
      note: tiNote,
      plot: tiPreview.length > 0 && (
        <CartesianPlot rows={tiPreview} outputId="turbulence" bars={false} />
      ),
    },
    {
      id: "shear",
      title: "风切变与综合风廓线",
      note:
        typeof shear?.summary?.alpha === "number"
          ? `幂律拟合 · α = ${shear.summary.alpha.toFixed(4)}${typeof shear.summary.r_squared === "number" ? ` · R² = ${shear.summary.r_squared.toFixed(4)}` : ""}`
          : undefined,
      plot: shear?.status === "ready" &&
        Array.isArray(shearProfile) &&
        shearProfile.length > 0 &&
        Number.isFinite(shear.summary?.alpha) &&
        Number.isFinite(shear.summary?.intercept) && (
          <WindProfilePlot summary={shear.summary} />
        ),
    },
    {
      id: "monthly",
      title: `风速与风功率密度月变化${height}`,
      plot: monthlyRows.some(
        (row) =>
          Number.isFinite(row.mean_speed) || Number.isFinite(row.power_density),
      ) && <CartesianPlot rows={monthlyRows} outputId="monthly" bars={false} />,
    },
    {
      id: "weibull",
      title: `Weibull 风速分布${height}`,
      note:
        weibullFit &&
        typeof weibullFit.c === "number" &&
        typeof weibullFit.k === "number"
          ? `k = ${weibullFit.k.toFixed(4)} · A = ${weibullFit.c.toFixed(4)} m/s · ${methodLabel}`
          : undefined,
      plot: weibullRows.some((row) =>
        Number.isFinite(row.fitted_frequency),
      ) && <CartesianPlot rows={weibullRows} outputId="weibull" />,
    },
    {
      id: "annual-rose",
      title: "全年风向与风能玫瑰",
      note:
        roseLayer && rosePreview.length > 0
          ? `风向（蓝实线）叠加风能（橙虚线） · 风速 ${String(roseLayer.height)} m · 风向 ${String(roseLayer.direction_height ?? "—")} m`
          : undefined,
      plot: roseLayer && rosePreview.length > 0 && (
        <RoseChart
          comparison
          compact
          rows={rosePreview}
          rose={roseStyle}
          radialMax={
            Math.ceil(
              Math.max(
                1,
                ...rosePreview.map((r) => Number(r.frequency) || 0),
                ...rosePreview.map((r) => Number(r.energy_frequency) || 0),
              ) / 5,
            ) * 5
          }
          title={`全年风向与风能玫瑰 · 风速 ${String(roseLayer.height)} m`}
          overlay={
            rosePreview.some((row) => Number.isFinite(row.energy_frequency))
              ? {
                  rows: rosePreview.map((r) => ({
                    ...r,
                    frequency: r.energy_frequency,
                  })),
                  color: chartColors.windEnergyRose,
                  colorKey: "windEnergyRose",
                }
              : undefined
          }
        />
      ),
    },
    {
      id: "feasibility-extreme",
      title: "五十年一遇极大风速",
      note: extremeRecord?.result.rows.length
        ? `已估算 ${extremeRecord.result.rows.length} 层高度 · 点击查看详情`
        : "尚未完成估算 · 点击前往配置",
      plot: extremeRecord?.result.rows.length ? (
        <div className="ww-extreme-overview">
          <table className="ww-shear-side-table">
            <thead>
              <tr>
                <th>高度</th>
                <th>10 min 最大</th>
                <th>3 s 极大风速</th>
                <th>抗风等级</th>
              </tr>
            </thead>
            <tbody>
              {extremeRecord.result.rows.map((r) => (
                <tr key={r.height}>
                  <td>
                    <strong>{r.height} m</strong>
                  </td>
                  <td>{r.maximum.toFixed(2)} m/s</td>
                  <td>
                    {r.gust != null ? `${r.gust.toFixed(2)} m/s` : "未估算"}
                  </td>
                  <td>
                    <span className="ww-grade-chip">
                      {r.wind_class ?? "专项复核"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="ww-extreme-overview is-empty">
          <p>暂无本次分析的五十年极大风速估算结果</p>
          <span>点击卡片前往配置并估算 →</span>
        </div>
      ),
    },
  ].filter(({ plot }) => Boolean(plot));
  return (
    <div className="ww-gallery-overview">
      <div className="ww-section-heading">
        <div>
          <h2>基础统计</h2>
          {typeof start === "string" && typeof end === "string" && (
            <p>
              代表年 {start.replace("T", " ")} 至 {end.replace("T", " ")}
            </p>
          )}
        </div>
      </div>
      {run && (
        <div className="ww-inline-metrics">
          {metrics.map(({ label, value, digits, unit }) => (
            <div key={label}>
              <span>{label}</span>
              <strong>
                {typeof value === "number" ? value.toFixed(digits) + unit : "—"}
              </strong>
            </div>
          ))}
        </div>
      )}
      {previews.length > 0 && (
        <div className="ww-overview-previews">
          {previews.map(({ id, title, plot, note }) => (
            <section key={title}>
              <div className="ww-overview-card-heading">
                <h3>{title}</h3>
                {note && (
                  <strong className="ww-overview-plot-note">
                    {Array.isArray(note)
                      ? note.map((line) => (
                          <span className="ww-overview-note-line" key={line}>
                            {line}
                          </span>
                        ))
                      : note}
                  </strong>
                )}
              </div>
              <div className="ww-overview-plot">{plot}</div>
              <button
                type="button"
                className="ww-preview-open"
                aria-label={`查看${title}`}
                onClick={() => onSelect(id)}
              />
            </section>
          ))}
        </div>
      )}
      <div className="ww-overview-detail-links">
        {[
          "completeness",
          "monthly",
          "annual-rose",
          "weibull",
          "density",
          "shear",
          "turbulence",
        ]
          .filter(
            (id) =>
              run?.outputs[id]?.status === "ready" &&
              !previews.some((preview) => preview.id === id),
          )
          .map((id) => (
            <button
              key={id}
              type="button"
              className="ww-button"
              onClick={() => onSelect(id)}
            >
              {OUTPUTS.find((output) => output.id === id)?.title} →
            </button>
          ))}
      </div>
    </div>
  );
}

export function ResultsWorkspace({
  state,
  onChange,
  onConfigure,
  projectId,
  concurrentJobId,
  galleryTarget,
  reading = readingDefault,
}: ResultsProps) {
  const requested = state.concurrentJobs?.find(
    (job) => job.id === concurrentJobId,
  );
  const explicitTarget = requested
    ? { filter: "concurrent" as const, activeId: requested.id, pairIndex: 0 }
    : galleryTarget?.filter || galleryTarget?.activeId
      ? {
          filter: galleryTarget.filter ?? ("all" as const),
          activeId: galleryTarget.activeId ?? "",
          pairIndex: galleryTarget.pairIndex ?? 0,
        }
      : undefined;
  const selection =
    explicitTarget ??
    (projectId === undefined ? undefined : gallerySelection.get(projectId));
  const [filter, setFilter] = useState<GalleryFilter>(
    selection?.filter ?? "all",
  );
  const [activeId, setActiveId] = useState(selection?.activeId ?? "");
  const [pairIndex, setPairIndex] = useState(selection?.pairIndex ?? 0);
  useEffect(() => {
    if (projectId !== undefined)
      gallerySelection.set(projectId, { filter, activeId, pairIndex });
  }, [projectId, filter, activeId, pairIndex]);
  const styles = {
    "--ww-plot-scale": reading.chart / 100,
    "--ww-table-scale": reading.table / 100,
  } as CSSProperties;
  const selected = OUTPUTS.filter(
    (o) =>
      state.selectedOutputs.includes(o.id) ||
      state.analysisRuns[state.activeTowerId]?.outputs[o.id]?.status ===
        "ready" ||
      state.longTermRuns[state.activeTowerId]?.outputs[o.id]?.status ===
        "ready",
  );
  const groups = selected;
  const views: OutputSpec[] = groups
    .filter(
      (item) =>
        item.id !== "monthly-rose" ||
        !groups.some((other) => other.id === "annual-rose"),
    )
    .map((item) =>
      item.id === "annual-rose" || item.id === "monthly-rose"
        ? { ...item, title: "风向与风能玫瑰图", form: "全年、季度与月份" }
        : item.id === "reference-rose"
          ? { ...item, title: "长期累计风向与风能" }
          : item,
    );
  const monthlyRoseIndex = views.findIndex(
    (item) => item.id === "monthly-rose" || item.id === "annual-rose",
  );
  views.splice(monthlyRoseIndex < 0 ? views.length : monthlyRoseIndex + 1, 0, {
    id: "feasibility-extreme",
    title: "五十年极大风速",
    description: "可研第 2.12 节 · 50 年一遇风速估算",
    kind: "result",
    required: [],
    form: "极值Ⅰ型 · 风压法",
  });
  const overviewViews = [
    ...views.filter((item) => item.kind === "reference"),
    ...views.filter((item) => item.kind !== "reference"),
  ];
  const filtered = (
    filter === "all" ? overviewViews : views
  ).flatMap<OutputSpec>((o) => {
    if (o.id === "completeness" && filter === "raw")
      return [
        {
          ...o,
          id: "raw-records",
          kind: "raw",
          required: ["raw"],
          title: "实测数据完整率",
          description: "按原始有效记录数和应测数统计",
        },
      ];
    if (o.id === "completeness" && filter === "qc")
      return [
        {
          ...o,
          title: "实测有效数据完整率",
          description: "按质控有效记录数和同期原始记录数统计",
        },
      ];
    return filter === "all" || o.kind === filter ? [o] : [];
  });
  const gallery = useRef<HTMLDivElement>(null);
  const filterBar = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = filterBar.current;
    const root = gallery.current;
    if (!bar || !root) return;
    const update = () =>
      root.style.setProperty("--ww-filter-height", `${bar.offsetHeight}px`);
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    update();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const panel = stage.current;
    if ((!requested && !galleryTarget) || !panel) return;
    panel.focus({ preventScroll: true });
    panel.scrollIntoView({ block: "start" });
  }, [requested, galleryTarget]);
  function showStage() {
    const panel = stage.current;
    const bar = filterBar.current;
    if (!panel || !bar) return;
    requestAnimationFrame(() => {
      if (!panel.isConnected) return;
      const navigationBottom = bar.getBoundingClientRect().bottom;
      if (panel.getBoundingClientRect().top < navigationBottom)
        window.scrollBy({
          top: panel.getBoundingClientRect().top - navigationBottom - 12,
        });
    });
  }
  const changes = filtered.filter((item) =>
    ["monthly", "hourly", "monthly-hourly"].includes(item.id),
  );
  const directory = filtered.filter(
    (item) =>
      (!changes.includes(item) || item === changes[0]) &&
      (item.id !== "turbulence-hourly" ||
        !filtered.some((other) => other.id === "turbulence")),
  );
  const selectedOutput =
    (activeId === "turbulence-hourly"
      ? directory.find((item) => item.id === "turbulence")
      : undefined) ??
    filtered.find((o) => o.id === activeId) ??
    (activeId === "monthly-rose"
      ? filtered.find((o) => o.id === "annual-rose")
      : undefined);
  const overview = filter === "all" && !selectedOutput;
  const active = selectedOutput ?? (overview ? undefined : directory[0]);
  const showChanges = !!active && changes.includes(active);
  const directoryId = showChanges ? changes[0].id : active?.id;
  const tower = state.towers.find((t) => t.id === state.activeTowerId)!;
  const source = state.longTermRuns[tower.id];
  const isLongTerm =
    active?.id === "reference-years" || active?.id === "reference-rose";
  const windowView = useReferenceWindow(
    isLongTerm ? source : undefined,
    state.files.find((f) => f.dataset?.id === source?.config.reference_id)
      ?.dataset,
  );
  const run = isLongTerm
    ? windowView.run
    : active?.kind === "reference"
      ? source
      : state.analysisRuns[tower.id];
  const output = active && run?.outputs[active.id];
  const correlationJobs = state.correlationJobs.filter((job) => {
    const source = state.files.find((file) => file.id === job.leftFileId);
    return !source || source.towerId === tower.id;
  });
  const heightChoices = new Map<
    string,
    { job: (typeof correlationJobs)[number]; index: number }[]
  >();
  for (const entry of correlationJobs) {
    entry.pairs.forEach(([y, x], index) => {
      const label = `测风塔 ${y} m / 参考站 ${x} m`;
      const choices = heightChoices.get(label) ?? [];
      choices.push({ job: entry, index });
      heightChoices.set(label, choices);
    });
  }
  const selectedHeight =
    [...heightChoices].find(([, choices]) =>
      choices.some(
        (choice) => choice.job.id === activeId && choice.index === pairIndex,
      ),
    ) ?? [...heightChoices][0];
  const selectedRun =
    selectedHeight?.[1].find(
      (choice) => choice.job.id === activeId && choice.index === pairIndex,
    ) ?? selectedHeight?.[1].at(-1);
  const job = selectedRun?.job;
  const pairRun = selectedRun && job?.runs?.[selectedRun.index];
  const direction = state.files
    .find((file) => file.id === job?.directionFileId)
    ?.dataset?.channels.find(
      (channel) =>
        channel.id ===
        (pairRun?.config.direction_channel ?? job?.directionChannelId),
    );
  const concurrentJobs = state.concurrentJobs ?? [];
  const concurrentJob =
    concurrentJobs.find((entry) => entry.id === activeId) ??
    concurrentJobs.at(-1);
  const taskDialog = useRef<HTMLDialogElement>(null);
  const [taskAction, setTaskAction] = useState<"rename" | "delete">("rename");
  const [editingTask, setEditingTask] = useState<{
    id: string;
    kind: "concurrent" | "correlation";
  }>();
  const [taskTitle, setTaskTitle] = useState("");
  useEffect(() => {
    if (editingTask && !taskDialog.current?.open)
      taskDialog.current?.showModal();
  }, [editingTask]);
  const taskKind = filter === "correlation" ? "correlation" : "concurrent";
  const currentTask = taskKind === "correlation" ? job : concurrentJob;
  const taskLabel =
    (editingTask?.kind ?? taskKind) === "correlation" ? "相关性" : "同期";
  function editTask(action: "rename" | "delete") {
    if (!currentTask) return;
    setEditingTask({ id: currentTask.id, kind: taskKind });
    setTaskAction(action);
    const index =
      taskKind === "correlation"
        ? state.correlationJobs.findIndex(
            (entry) => entry.id === currentTask.id,
          )
        : concurrentJobs.findIndex((entry) => entry.id === currentTask.id);
    setTaskTitle(
      currentTask.title ||
        `${taskKind === "correlation" ? "相关性任务" : "同期分析"} ${index + 1}`,
    );
  }
  function confirmTask() {
    if (!editingTask) return;
    const id = editingTask.id;
    const name = taskTitle.trim();
    if (taskAction === "rename" && !name) return;
    function updateJobs<T extends { id: string; title?: string }>(jobs: T[]) {
      return taskAction === "rename"
        ? jobs.map((entry) =>
            entry.id === id ? { ...entry, title: name } : entry,
          )
        : jobs.filter((entry) => entry.id !== id);
    }
    onChange((current) =>
      editingTask.kind === "correlation"
        ? { ...current, correlationJobs: updateJobs(current.correlationJobs) }
        : {
            ...current,
            concurrentJobs: updateJobs(current.concurrentJobs ?? []),
          },
    );
    if (taskAction === "delete") {
      setActiveId("");
      setPairIndex(0);
    }
    taskDialog.current?.close();
  }
  const taskActions = (
    <div className="ww-concurrent-task-actions">
      <button
        type="button"
        title="编辑标题"
        aria-label="编辑标题"
        onClick={() => editTask("rename")}
      >
        ✎
      </button>
      <button
        type="button"
        title="删除任务"
        aria-label="删除任务"
        onClick={() => editTask("delete")}
      >
        ×
      </button>
    </div>
  );
  const changeTabs = showChanges && (
    <div className="ww-change-tabs" role="group" aria-label="风速和风功率变化">
      {changes.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={active.id === c.id}
          onClick={() => setActiveId(c.id)}
        >
          {changeLabel(c.id)}
        </button>
      ))}
    </div>
  );
  const groupCount =
    filter === "concurrent"
      ? concurrentJobs.length
      : filter === "correlation"
        ? heightChoices.size
        : directory.length;
  return (
    <div className="ww-results ww-page-enter" ref={gallery} style={styles}>
      <div className="ww-gallery-filter" ref={filterBar}>
        <div role="group" aria-label="图表来源筛选">
          {(
            [
              ["all", "成果概览"],
              ...(["reference", "raw", "qc", "result"] as const).map((kind) => [
                kind,
                SOURCE_TYPES.find((source) => source.id === kind)!.shortLabel,
              ]),
              ["correlation", "相关性"],
              ["concurrent", "同期对比"],
            ] as [typeof filter, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              aria-pressed={filter === id}
              className={filter === id ? "active" : ""}
              onClick={() => {
                setFilter(id);
                setActiveId("");
                setPairIndex(0);
                showStage();
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ww-gallery-tools">
          {filter !== "all" && (
            <span className="ww-gallery-count">共 {groupCount} 组</span>
          )}
          <label>
            测风塔
            <select
              aria-label="图表测风塔"
              value={state.activeTowerId}
              onChange={(e) =>
                onChange((current) => activateTower(current, e.target.value))
              }
            >
              {state.towers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="ww-button ww-configure-jump"
            title="调整分析配置"
            onClick={() =>
              onConfigure(
                active?.id === "feasibility-extreme" &&
                  (filter === "all" || filter === "result")
                  ? "extreme"
                  : filter === "correlation"
                    ? "correlation"
                    : filter === "concurrent"
                      ? "concurrent"
                      : filter === "reference" || active?.kind === "reference"
                        ? "long-term"
                        : "period",
              )
            }
          >
            分析配置 →
          </button>
        </div>
      </div>
      <div
        className={
          filter === "correlation" && !job
            ? "ww-gallery-layout ww-gallery-single"
            : "ww-gallery-layout"
        }
      >
        {filter === "correlation" && job && (
          <nav className="ww-chart-list" aria-label="相关性运行记录">
            {[...heightChoices].flatMap(([label, choices]) =>
              choices.map((choice, i) => (
                <button
                  key={`${choice.job.id}-${choice.index}`}
                  type="button"
                  className={selectedRun === choice ? "active" : ""}
                  aria-current={selectedRun === choice ? "true" : undefined}
                  onClick={() => {
                    setActiveId(choice.job.id);
                    setPairIndex(choice.index);
                    showStage();
                  }}
                >
                  <span>
                    <strong>
                      {label}
                      {choices.length > 1 ? ` · 运行 ${i + 1}` : ""}
                    </strong>
                    <small>
                      {choice.job.start.slice(0, 7)} 至{" "}
                      {choice.job.end.slice(0, 7)} ·{" "}
                      {choice.job.sectors === 1
                        ? "全风向"
                        : `${choice.job.sectors} 扇区`}
                    </small>
                  </span>
                </button>
              )),
            )}
            <details className="ww-correlation-history">
              <summary>当前运行详情</summary>
              <p>{job.title}</p>
              {pairRun?.created_at && (
                <p>计算时间 {new Date(pairRun.created_at).toLocaleString()}</p>
              )}
              <p>
                {job.start.replace("T", " ")} 至 {job.end.replace("T", " ")}
                （终点不含）
              </p>
              {job.sectors > 1 && (
                <p>
                  风向{" "}
                  {direction
                    ? `${direction.height} m · ${direction.name}`
                    : job.directionHeight
                      ? `${job.directionHeight} m`
                      : "见运行记录"}
                </p>
              )}
              <p>{job.sourceLabels.join(" ↔ ")}</p>
            </details>
            {taskActions}
          </nav>
        )}
        {filter !== "correlation" && (
          <nav
            className="ww-chart-list"
            aria-label="图表目录"
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              const items = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  ":scope > button",
                ),
              );
              const index = items.indexOf(event.target as HTMLButtonElement);
              if (index < 0) return;
              event.preventDefault();
              const next =
                items[
                  (index +
                    (event.key === "ArrowDown" ? 1 : -1) +
                    items.length) %
                    items.length
                ];
              next.focus({ preventScroll: true });
              next.click();
              next.scrollIntoView({ block: "nearest" });
            }}
          >
            {filter === "all" && (
              <button
                type="button"
                className={overview ? "active" : ""}
                aria-current={overview ? "true" : undefined}
                onClick={() => {
                  setActiveId("");
                  showStage();
                }}
              >
                <span
                  className="ww-mini-source ww-overview-directory-marker"
                  aria-hidden="true"
                />
                <span>
                  <strong>基础统计</strong>
                </span>
              </button>
            )}
            {filter === "concurrent"
              ? concurrentJobs.map((entry, index) => (
                  <button
                    type="button"
                    key={entry.id}
                    className={concurrentJob?.id === entry.id ? "active" : ""}
                    aria-current={
                      concurrentJob?.id === entry.id ? "true" : undefined
                    }
                    onClick={() => {
                      setActiveId(entry.id);
                      showStage();
                    }}
                  >
                    <span>
                      <strong>{entry.title || `同期分析 ${index + 1}`}</strong>
                      <small>
                        {entry.start.slice(0, 10)} 至 {entry.end.slice(0, 10)}
                      </small>
                    </span>
                  </button>
                ))
              : directory.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    title={
                      item === changes[0]
                        ? changes.map((c) => changeLabel(c.id)).join(" · ")
                        : item.form
                    }
                    className={directoryId === item.id ? "active" : ""}
                    aria-current={directoryId === item.id ? "true" : undefined}
                    onClick={() => {
                      setActiveId(item.id);
                      showStage();
                    }}
                  >
                    <span className={`ww-mini-source ${item.kind}`} />
                    <span>
                      <strong>
                        {item === changes[0] ? "风速和风功率变化" : item.title}
                      </strong>
                    </span>
                    <span className="ww-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                ))}
            {filter === "concurrent" && concurrentJob && taskActions}
          </nav>
        )}
        <ChartTextScale.Provider value={reading.axis / 100}>
          <section
            className="ww-panel ww-chart-stage"
            ref={stage}
            tabIndex={-1}
          >
            {filter === "concurrent" ? (
              concurrentJob ? (
                <ConcurrentGalleryResult
                  key={concurrentJob.id}
                  job={concurrentJob}
                />
              ) : (
                <div className="ww-simple-empty">
                  <h3>还没有同期分析结果</h3>
                  <button
                    className="ww-button"
                    onClick={() => onConfigure("concurrent")}
                  >
                    前往同期分析 →
                  </button>
                </div>
              )
            ) : filter === "correlation" ? (
              job ? (
                <>
                  {pairRun ? (
                    <ResultView
                      key={pairRun.id}
                      outputId="correlation"
                      output={pairRun.outputs.correlation}
                      run={pairRun}
                    />
                  ) : (
                    <div className="ww-simple-empty">
                      <p>此任务尚无拟合结果。</p>
                      <button
                        className="ww-button"
                        onClick={() => onConfigure("correlation")}
                      >
                        执行相关性计算
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <div className="ww-simple-empty">
                  <h3>还没有相关性任务</h3>
                  <button
                    className="ww-button"
                    onClick={() => onConfigure("correlation")}
                  >
                    配置并计算相关性 →
                  </button>
                </div>
              )
            ) : overview ? (
              <GalleryOverview
                run={state.analysisRuns[tower.id]}
                referenceRun={state.longTermRuns[tower.id]}
                hubHeight={tower.hubHeight}
                densityMinimum={reading.densityMinimum}
                roseStyle={reading.roseStyle}
                extremeRecord={
                  state.feasibilityByTower?.[tower.id]?.runId ===
                  state.analysisRuns[tower.id]?.id
                    ? state.feasibilityByTower?.[tower.id]
                    : undefined
                }
                onSelect={(id) => {
                  const spec = OUTPUTS.find((item) => item.id === id);
                  setFilter(spec?.kind ?? "all");
                  setActiveId(id);
                  showStage();
                }}
              />
            ) : active ? (
              <>
                <div
                  className={
                    [
                      "monthly",
                      "hourly",
                      "monthly-hourly",
                      "frequency",
                      "weibull",
                      "annual-rose",
                      "monthly-rose",
                      "reference-rose",
                      "reference-years",
                      "density",
                      "turbulence",
                      "shear",
                    ].includes(active.id)
                      ? "ww-section-heading is-centered"
                      : "ww-section-heading"
                  }
                >
                  <div className="ww-heading-title-row">
                    <h2>{showChanges ? "风速和风功率变化" : active.title}</h2>
                    {isLongTerm && windowView.label && (
                      <span className="ww-heading-sub">
                        ({windowView.label.replace(/^中尺度高度\s*/, "")})
                      </span>
                    )}
                  </div>
                </div>
                {(!output || !run) && changeTabs}
                {run?.warnings?.map((warning, i) => (
                  <p key={i} className="ww-callout">
                    {warning}
                  </p>
                ))}
                {isLongTerm && source && !run ? (
                  windowView.error ? (
                    <p role="alert">{windowView.error}</p>
                  ) : (
                    <p role="status">正在计算 {windowView.years} 年统计结果…</p>
                  )
                ) : active.id === "feasibility-extreme" ? (
                  <ExtremeTable
                    record={
                      state.feasibilityByTower?.[tower.id]?.runId === run?.id
                        ? state.feasibilityByTower?.[tower.id]
                        : undefined
                    }
                    configure={() => onConfigure("extreme")}
                  />
                ) : run &&
                  (active.id === "annual-rose" ||
                    active.id === "monthly-rose" ||
                    (active.id === "reference-rose" &&
                      output?.status === "ready")) ? (
                  <RoseComparison
                    key={run.id}
                    run={run}
                    rose={reading.roseStyle}
                    windowControl={
                      isLongTerm && windowView.options.length > 0 ? (
                        <label className="ww-heading-select">
                          <span className="ww-param-name">统计窗口</span>
                          <select
                            aria-label="统计窗口"
                            value={windowView.years}
                            onChange={(e) =>
                              windowView.select(Number(e.target.value))
                            }
                          >
                            {windowView.options.map((n) => (
                              <option key={n} value={n}>
                                {n} 年
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : undefined
                    }
                  />
                ) : output && run ? (
                  <ResultView
                    key={`${run.id}-${active.id}-${filter === "qc" ? "qc" : ""}`}
                    output={output}
                    outputId={active.id}
                    changeTabs={changeTabs}
                    run={run}
                    towerName={tower.name}
                    qcCompletenessOnly={filter === "qc"}
                    densityStart={reading.densityMinimum}
                    roseStyle={reading.roseStyle}
                    windowControl={
                      isLongTerm && windowView.options.length > 0 ? (
                        <label className="ww-heading-select">
                          <span className="ww-param-name">统计窗口</span>
                          <select
                            aria-label="统计窗口"
                            value={windowView.years}
                            onChange={(e) =>
                              windowView.select(Number(e.target.value))
                            }
                          >
                            {windowView.options.map((n) => (
                              <option key={n} value={n}>
                                {n} 年
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : undefined
                    }
                    completenessChannels={
                      active.id === "completeness" ||
                      active.id === "raw-records"
                        ? state.files.flatMap((file) =>
                            file.dataset &&
                            (file.dataset.id === run.config.raw_id ||
                              file.dataset.id === run.config.qc_id)
                              ? file.dataset.channels
                              : [],
                          )
                        : undefined
                    }
                  />
                ) : (
                  <div className="ww-simple-empty">
                    <span className="ww-empty-plot-icon">⌁</span>
                    <h3>{outputStatus(active, state)}</h3>
                    <p>解析数据并执行计算后显示真实图表。</p>
                    <button
                      className="ww-button"
                      onClick={() =>
                        onConfigure(
                          active.kind === "reference" ? "long-term" : "period",
                        )
                      }
                    >
                      前往配置与计算 →
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="ww-simple-empty">
                <p>尚未选择此分类的图表。</p>
              </div>
            )}
          </section>
        </ChartTextScale.Provider>
      </div>
      <dialog
        ref={taskDialog}
        className="modal ww-concurrent-task-dialog"
        aria-labelledby="ww-concurrent-task-heading"
        onClose={() => setEditingTask(undefined)}
      >
        <h2 id="ww-concurrent-task-heading">
          {taskAction === "rename"
            ? `编辑${taskLabel}任务标题`
            : `删除${taskLabel}任务`}
        </h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            confirmTask();
          }}
        >
          {taskAction === "rename" ? (
            <label className="field">
              标题
              <input
                autoFocus
                required
                maxLength={60}
                value={taskTitle}
                onChange={(event) => setTaskTitle(event.target.value)}
              />
            </label>
          ) : (
            <p>
              从本项目移除「{taskTitle}」。原始测风资料和本机计算记录会保留。
            </p>
          )}
          <div className="project-delete-actions">
            <button
              type="button"
              className="ww-button"
              autoFocus={taskAction === "delete"}
              onClick={() => taskDialog.current?.close()}
            >
              取消
            </button>
            <button
              type="submit"
              className={
                taskAction === "rename"
                  ? "ww-button primary"
                  : "ww-button project-delete-confirm"
              }
              disabled={taskAction === "rename" && !taskTitle.trim()}
            >
              {taskAction === "rename" ? "保存标题" : "确认删除"}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}

export function ReportOutline({
  state,
  onChange,
  projectName,
  onAnalyze,
  onOpenGallery,
}: {
  state: WorkspaceViewProps["state"];
  onChange: WorkspaceViewProps["onChange"];
  projectName: string;
  onAnalyze: () => void;
  onOpenGallery?: (target?: GalleryTarget) => void;
}) {
  const [chapter, setChapter] = useState<2 | 5>(2);
  function summarizeTower(towerId: string, hubHeight: string) {
    const run = state.analysisRuns[towerId];
    const ltRun = state.longTermRuns[towerId];
    const monthlyChannels = (
      run?.config.aggregation !== "hourly" &&
      Array.isArray(run?.outputs["monthly"]?.summary?.channels)
        ? run.outputs["monthly"].summary?.channels
        : []
    ) as Record<string, unknown>[];
    const topChannel =
      monthlyChannels.find((c) => String(c.height) === String(hubHeight)) ??
      [...monthlyChannels].sort(
        (a, b) => Number(b.height ?? 0) - Number(a.height ?? 0),
      )[0];
    const density = run?.outputs["density"]?.summary?.density;
    const alpha = run?.outputs["shear"]?.summary?.alpha;
    const tiRows = (run?.outputs["turbulence"]?.rows ?? []) as Record<
      string,
      unknown
    >[];
    const ti15 = tiRows
      .filter(
        (r) => Number(r.bin) === 15 && typeof r.representative === "number",
      )
      .sort(
        (a, b) => Number(b.height ?? 0) - Number(a.height ?? 0),
      )[0]?.representative;
    const { windYear } = referenceWindYear(ltRun?.outputs["reference-years"]);
    return {
      hasRun: Boolean(run || ltRun),
      height: topChannel?.height
        ? `${String(topChannel.height)} m`
        : hubHeight
          ? `${hubHeight} m`
          : "—",
      meanSpeed:
        typeof topChannel?.mean_speed === "number"
          ? `${topChannel.mean_speed.toFixed(2)} m/s`
          : "—",
      powerDensity:
        typeof topChannel?.power_density === "number"
          ? `${topChannel.power_density.toFixed(1)} W/m²`
          : "—",
      density:
        typeof density === "number" ? `${density.toFixed(3)} kg/m³` : "—",
      alpha: typeof alpha === "number" ? alpha.toFixed(4) : "—",
      ti15: typeof ti15 === "number" ? ti15.toFixed(3) : "—",
      windYear: windYear ?? "—",
    };
  }
  const activeTower = state.towers.find((t) => t.id === state.activeTowerId)!;
  const activeSummary = summarizeTower(activeTower.id, activeTower.hubHeight);
  return (
    <div className="ww-report-layout ww-page-enter">
      <aside className="ww-panel ww-report-navigation">
        <h2>章节与模板</h2>
        <button
          aria-pressed={chapter === 2}
          className={chapter === 2 ? "active" : ""}
          onClick={() => setChapter(2)}
        >
          <b>02</b>
          <span>
            风资源分析<small>计算图表与 Word 模板</small>
          </span>
        </button>
        <button
          aria-pressed={chapter === 5}
          className={chapter === 5 ? "active" : ""}
          onClick={() => setChapter(5)}
        >
          <b>05</b>
          <span>
            第五章模板<small>待提供</small>
          </span>
        </button>
      </aside>
      <section className="ww-panel ww-report-paper">
        <h2>{chapter === 2 ? "第二章 · 风资源分析" : "第五章 · 固定模板"}</h2>
        {chapter === 2 ? (
          <>
            <label className="ww-report-tower">
              测风塔
              <select
                value={state.activeTowerId}
                onChange={(event) => {
                  const id = event.target.value;
                  onChange((current) => activateTower(current, id));
                }}
              >
                {state.towers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            <div
              className="ww-inline-feedback ww-report-digest"
              role="region"
              aria-label="项目测风塔工程结论总览"
            >
              <div className="ww-inline-feedback-head">
                <div>
                  <strong>{activeTower.name} · 工程核心指标一页纸摘要</strong>
                  <span>
                    汇集当前运行快照的轮毂/最高层风况、空气密度、综合切变、15m/s
                    代表湍流及长期风年判定
                  </span>
                </div>
                {onOpenGallery && activeSummary.hasRun && (
                  <button
                    type="button"
                    className="ww-text-button"
                    onClick={() => onOpenGallery({ filter: "all" })}
                  >
                    在图表中心查看 →
                  </button>
                )}
              </div>
              <div className="ww-inline-metrics">
                <div>
                  <span>代表高度平均风速 ({activeSummary.height})</span>
                  <strong>{activeSummary.meanSpeed}</strong>
                </div>
                <div>
                  <span>风功率密度 ({activeSummary.height})</span>
                  <strong>{activeSummary.powerDensity}</strong>
                </div>
                <div>
                  <span>空气密度 / 综合切变 α</span>
                  <strong>
                    {activeSummary.density} · α={activeSummary.alpha}
                  </strong>
                </div>
                <div>
                  <span>15m/s 代表 TI / 长期风年</span>
                  <strong>
                    {activeSummary.ti15} · {activeSummary.windYear}
                  </strong>
                </div>
              </div>
              <div className="ww-table-scroll">
                <table
                  className="ww-result-table"
                  aria-label="全项目测风塔核心指标汇总表"
                >
                  <thead>
                    <tr>
                      <th>测风塔</th>
                      <th>代表高度</th>
                      <th>平均风速</th>
                      <th>风功率密度</th>
                      <th>空气密度</th>
                      <th>综合切变 α</th>
                      <th>15m/s 代表 TI</th>
                      <th>长期风年判定</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.towers.map((t) => {
                      const s = summarizeTower(t.id, t.hubHeight);
                      return (
                        <tr key={t.id}>
                          <td>
                            <strong>{t.name}</strong>
                          </td>
                          <td>{s.height}</td>
                          <td>{s.meanSpeed}</td>
                          <td>{s.powerDensity}</td>
                          <td>{s.density}</td>
                          <td>{s.alpha}</td>
                          <td>{s.ti15}</td>
                          <td>{s.windYear}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            <ChartTextScale.Provider value={loadReadingSettings().axis / 100}>
              <WorkspaceReportExport
                key={state.activeTowerId}
                state={state}
                projectName={projectName}
              />
            </ChartTextScale.Provider>
            {(!state.analysisRuns[state.activeTowerId] ||
              state.analysisRuns[state.activeTowerId].config.aggregation ===
                "hourly") && (
              <button className="ww-button" onClick={onAnalyze}>
                前往风资源分析
              </button>
            )}
          </>
        ) : (
          <div className="ww-simple-empty">
            <span className="ww-empty-plot-icon">▤</span>
            <h3>等待第五章模板</h3>
            <p>接入你提供的表格形式和描述方式后，再确定填充字段与引用关系。</p>
          </div>
        )}
      </section>
    </div>
  );
}
