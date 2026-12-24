import { useCallback, useEffect, useRef, useState } from "react";
import { Plot } from "../InteractiveResultView";
import { type WeibullMethod, weibullMethods } from "../weibullMethods";
import type { MesoscaleModel } from "./useMesoscale";
import AssessmentRoseComparison from "./AssessmentRoseComparison";
import {
  assessmentChartGroups,
  pressureLevels,
  type AssessmentChartGroupId,
  type Result,
  annualRose,
} from "./assessmentModel";
import "../galleryActions.css";

type Props = Pick<
  MesoscaleModel,
  | "change"
  | "chosen"
  | "hoveredPoint"
  | "onNavigate"
  | "openWindTab"
  | "periodText"
  | "pinnedPoint"
  | "resultError"
  | "rollingWindow"
  | "runMeta"
  | "runOutdated"
  | "savedResult"
  | "setChosen"
  | "setHoveredPoint"
  | "setPinnedPoint"
  | "state"
  | "viewHistory"
  | "visibleRunId"
>;

function buildKpiItems(
  activeGroup: AssessmentChartGroupId,
  changeMode: "monthly" | "hourly",
  chart: Result["charts"][number] | undefined,
  statistics:
    { headers: string[]; rows: string[][]; summary_rows?: number } | undefined,
  result: Result | undefined,
): { label: string; value: string; unit?: string; accent?: boolean }[] {
  if (!chart?.rows?.length) return [];
  const rows = chart.rows;
  if (activeGroup === "wind-change") {
    const valid = rows
      .map((r) => ({
        label:
          changeMode === "monthly"
            ? `${String(r.period ?? "")} 月`
            : `${String(r.period ?? "")} 时`,
        speed: Number(r.mean_speed),
        power: Number(r.power_density),
      }))
      .filter((r) => Number.isFinite(r.speed));
    if (!valid.length) return [];
    const summaryRow =
      statistics &&
      (statistics.summary_rows ?? 0) > 0 &&
      statistics.rows.length > 0
        ? statistics.rows[statistics.rows.length - 1]
        : undefined;
    const summarySpeed = summaryRow ? Number(summaryRow[1]) : NaN;
    const summaryPower = summaryRow ? Number(summaryRow[2]) : NaN;
    const avgSpeed = Number.isFinite(summarySpeed)
      ? summarySpeed
      : valid.reduce((sum, r) => sum + r.speed, 0) / valid.length;
    const powers = valid.filter((r) => Number.isFinite(r.power));
    const avgPower = Number.isFinite(summaryPower)
      ? summaryPower
      : powers.length
        ? powers.reduce((sum, r) => sum + r.power, 0) / powers.length
        : undefined;
    const peak = valid.reduce((a, b) => (b.speed > a.speed ? b : a));
    const low = valid.reduce((a, b) => (b.speed < a.speed ? b : a));
    return [
      {
        label: changeMode === "monthly" ? "年平均风速" : "平均风速",
        value: avgSpeed.toFixed(2),
        unit: "m/s",
      },
      {
        label: changeMode === "monthly" ? "年平均风功率密度" : "平均风功率密度",
        value: avgPower !== undefined ? avgPower.toFixed(1) : "—",
        unit: "W/m²",
      },
      {
        label: changeMode === "monthly" ? "最大风速月份" : "峰值时段",
        value: peak.label,
        unit: `${peak.speed.toFixed(2)} m/s`,
        accent: true,
      },
      {
        label: changeMode === "monthly" ? "最小风速月份" : "谷值时段",
        value: low.label,
        unit: `${low.speed.toFixed(2)} m/s`,
      },
    ];
  }
  if (activeGroup === "frequency") {
    const freqRows = rows.filter((r) => Number.isFinite(Number(r.frequency)));
    const energyRows = rows.filter((r) =>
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
        value: peakFreq ? `${String(peakFreq.bin)} m/s` : "—",
        unit: peakFreq
          ? `${Number(peakFreq.frequency).toFixed(2)}%`
          : undefined,
        accent: true,
      },
      {
        label: "主导风能区间",
        value: peakEnergy ? `${String(peakEnergy.bin)} m/s` : "—",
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
  if (activeGroup === "weibull" && chart.fit) {
    const k = Number(chart.fit.k);
    const c = Number(chart.fit.c);
    const positive = Number(chart.fit.positive_count);
    const zeroFrac = Number(chart.fit.zero_fraction);
    return [
      {
        label: "形状参数 k",
        value: Number.isFinite(k) ? k.toFixed(3) : "—",
        accent: true,
      },
      {
        label: "尺度参数 A",
        value: Number.isFinite(c) ? c.toFixed(3) : "—",
        unit: "m/s",
      },
      {
        label: "正风速样本",
        value: Number.isFinite(positive)
          ? positive.toLocaleString("zh-CN")
          : "—",
        unit: result?.interval_minutes === 10 ? "条 (10min)" : "条 (1h)",
      },
      {
        label: "零风速比例",
        value: Number.isFinite(zeroFrac)
          ? `${(zeroFrac * 100).toFixed(2)}%`
          : "—",
      },
    ];
  }
  return [];
}

function normalizeGroup(chosen: string): AssessmentChartGroupId {
  if (assessmentChartGroups.some((g) => g.id === chosen)) {
    return chosen as AssessmentChartGroupId;
  }
  if (
    chosen === "风速和风功率密度月变化图" ||
    chosen === "风速和风功率密度日变化图"
  ) {
    return "wind-change";
  }
  if (chosen === "风速和风能频率图") return "frequency";
  if (chosen === "威布尔分布图") return "weibull";
  if (chosen === "风向频率玫瑰图" || chosen === "风能频率玫瑰图") return "rose";
  if (chosen === "五十年最大风速") return "extreme";
  return "wind-change";
}

export default function AssessmentChartPreview({
  change,
  chosen,
  hoveredPoint,
  onNavigate,
  openWindTab,
  periodText,
  pinnedPoint,
  resultError,
  rollingWindow,
  runMeta,
  runOutdated,
  savedResult,
  setChosen,
  setHoveredPoint,
  setPinnedPoint,
  state,
  viewHistory,
  visibleRunId,
}: Props) {
  const [changeMode, setChangeMode] = useState<"monthly" | "hourly">("monthly");
  const rootRef = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  const matrixScrollRef = useRef<HTMLDivElement>(null);
  const hoverSourceRef = useRef<"chart" | "table" | null>(null);
  const manualScrollUntilRef = useRef<number>(0);

  const activeGroup = normalizeGroup(chosen);
  const groupSpec =
    assessmentChartGroups.find((g) => g.id === activeGroup) ??
    assessmentChartGroups[0];
  const result = runMeta?.id === visibleRunId ? savedResult : undefined;
  const displayHeight = result?.hub_height_m ?? result?.height;

  const activeTitle =
    activeGroup === "wind-change"
      ? changeMode === "monthly"
        ? "风速和风功率密度月变化图"
        : "风速和风功率密度日变化图"
      : activeGroup === "frequency"
        ? "风速和风能频率图"
        : activeGroup === "weibull"
          ? "威布尔分布图"
          : activeGroup === "extreme"
            ? "五十年最大风速"
            : "";

  const defaultChart = activeTitle
    ? result?.charts?.find((entry) => entry.title === activeTitle)
    : undefined;
  const isWeibull = activeGroup === "weibull";
  const isCompactChartPage =
    activeGroup === "wind-change" ||
    activeGroup === "frequency" ||
    activeGroup === "weibull";
  const preferredMethod = state.weibullMethod ?? "mle";
  const alternate = isWeibull
    ? result?.weibull_charts?.[preferredMethod]
    : undefined;
  const chart = alternate ?? defaultChart;
  const method = alternate ? preferredMethod : "mle";

  const syncKey = `${visibleRunId ?? ""}:${activeTitle}:${displayHeight ?? ""}:${isWeibull ? method : ""}`;
  const linkedIndex = hoveredPoint.key === syncKey ? hoveredPoint.index : null;
  const pinnedIndex = pinnedPoint.key === syncKey ? pinnedPoint.index : null;

  useEffect(() => {
    const bar = topbarRef.current;
    const root = rootRef.current;
    if (!bar || !root) return;
    const update = () => {
      root.style.setProperty("--ww-filter-height", `${bar.offsetHeight}px`);
    };
    const observer = new ResizeObserver(update);
    observer.observe(bar);
    update();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    hoverSourceRef.current = null;
    setHoveredPoint({ key: syncKey, index: null });
    setPinnedPoint({ key: syncKey, index: null });
  }, [syncKey, setHoveredPoint, setPinnedPoint]);

  useEffect(() => {
    if (hoverSourceRef.current !== "chart" || linkedIndex === null) return;
    if (Date.now() < manualScrollUntilRef.current) return;
    const box = matrixScrollRef.current;
    if (!box) return;
    const raf = requestAnimationFrame(() => {
      const target = box.querySelector<HTMLElement>(
        `thead th[data-col-index="${linkedIndex}"]`,
      );
      if (!target) return;
      const sticky = box.querySelector<HTMLElement>(".ww-matrix-sticky-col");
      const stickyWidth = sticky ? sticky.offsetWidth : 0;
      const colLeft = target.offsetLeft;
      const colRight = colLeft + target.offsetWidth;
      const visibleLeft = box.scrollLeft + stickyWidth + 6;
      const visibleRight = box.scrollLeft + box.clientWidth - 6;
      if (colLeft < visibleLeft) {
        box.scrollTo({
          left: Math.max(0, colLeft - stickyWidth - 10),
          behavior: "smooth",
        });
      } else if (colRight > visibleRight) {
        box.scrollTo({
          left: Math.max(0, colRight - box.clientWidth + 10),
          behavior: "smooth",
        });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [linkedIndex, syncKey]);

  const showStage = useCallback(() => {
    const panel = stageRef.current;
    const bar = topbarRef.current;
    if (!panel || !bar) return;
    requestAnimationFrame(() => {
      if (!panel.isConnected) return;
      const barBottom = bar.getBoundingClientRect().bottom;
      const panelTop = panel.getBoundingClientRect().top;
      if (panelTop < barBottom + 12) {
        window.scrollBy({ top: panelTop - barBottom - 12 });
      }
    });
  }, []);

  const clearPin = useCallback(() => {
    setPinnedPoint({ key: syncKey, index: null });
  }, [setPinnedPoint, syncKey]);

  const togglePin = useCallback(
    (index: number) => {
      setPinnedPoint((prev) =>
        prev.key === syncKey && prev.index === index
          ? { key: syncKey, index: null }
          : { key: syncKey, index },
      );
    },
    [setPinnedPoint, syncKey],
  );

  const fmtPct = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value)
      ? `${value.toFixed(2)}%`
      : "—";
  const fmtDiff = (fitted: unknown, observed: unknown) => {
    if (
      typeof fitted !== "number" ||
      !Number.isFinite(fitted) ||
      typeof observed !== "number" ||
      !Number.isFinite(observed)
    ) {
      return "—";
    }
    const diff = fitted - observed;
    return `${diff >= 0 ? "+" : ""}${diff.toFixed(2)}%`;
  };
  const weibullTable =
    isWeibull && chart?.rows?.length
      ? {
          headers: [
            "风速区间 (m/s)",
            "实测风速频率",
            "Weibull 拟合频率",
            "拟合偏差",
          ],
          rows: [
            ...chart.rows.map((row) => [
              String(row.bin ?? "—"),
              fmtPct(row.frequency),
              fmtPct(row.fitted_frequency),
              fmtDiff(row.fitted_frequency, row.frequency),
            ]),
            ...(typeof chart.fit?.k === "number" &&
            typeof chart.fit?.c === "number"
              ? [
                  [
                    "拟合参数",
                    `k = ${chart.fit.k.toFixed(3)}`,
                    `A = ${chart.fit.c.toFixed(3)} m/s`,
                    method === "mle" ? "MLE" : weibullMethods[method],
                  ],
                ]
              : []),
          ],
          summary_rows:
            typeof chart.fit?.k === "number" && typeof chart.fit?.c === "number"
              ? 1
              : 0,
        }
      : undefined;
  const statistics =
    (activeTitle ? result?.tables?.[activeTitle] : undefined) ?? weibullTable;

  const rose =
    activeGroup === "rose" && result ? annualRose(result) : undefined;
  const sectors =
    rose &&
    (rose.direction.length ||
      rose.energy.length ||
      result?.monthly_roses?.frequency?.[0]?.length ||
      result?.monthly_roses?.energy_frequency?.[0]?.length);
  const showMethod =
    isWeibull &&
    result?.weibull_charts &&
    (chart || Object.keys(result.weibull_charts).length > 0);

  return (
    <div ref={rootRef} className="ww-results ww-assessment ww-page-enter">
      {viewHistory && (runOutdated || visibleRunId !== state.runId) && (
        <p className="ww-recalc-banner" role="status">
          正在查看已保存的历史结果。使用当前配置或最新规则生成报告时，请重新运行风资源分析。
        </p>
      )}
      <div ref={topbarRef} className="ww-gallery-filter ww-assessment-topbar">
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
              {displayHeight} m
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
              openWindTab("representative");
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
          {assessmentChartGroups.map((group) => (
            <button
              key={group.id}
              type="button"
              className={group.id === activeGroup ? "active" : ""}
              aria-label={group.title}
              title={group.title}
              aria-current={group.id === activeGroup ? "true" : undefined}
              onClick={() => {
                setChosen(group.id);
                showStage();
              }}
            >
              <span className="ww-mini-source result" aria-hidden="true" />
              <span>
                <strong>{group.title}</strong>
              </span>
              <span className="ww-chevron" aria-hidden="true">
                ›
              </span>
            </button>
          ))}
        </aside>
        <section
          ref={stageRef}
          className={
            isCompactChartPage
              ? "ww-panel ww-chart-stage ww-chart-stage-compact"
              : "ww-panel ww-chart-stage"
          }
        >
          <div className="ww-assessment-chart-heading">
            <div className="ww-assessment-heading-title">
              <h2>{groupSpec.title}</h2>
              {displayHeight !== undefined && (
                <span className="ww-assessment-meta">
                  分析高度 {displayHeight} m
                  {sectors ? ` · ${sectors} 扇区` : ""}
                </span>
              )}
            </div>
            {result && (activeGroup === "wind-change" || showMethod) && (
              <div className="ww-assessment-heading-controls">
                {activeGroup === "wind-change" && (
                  <div
                    className="ww-change-tabs"
                    role="group"
                    aria-label="风速和风能变化"
                  >
                    {(
                      [
                        ["monthly", "月变化"],
                        ["hourly", "日变化"],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={changeMode === id}
                        onClick={() => setChangeMode(id)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                {showMethod && (
                  <label className="ww-heading-select">
                    <span className="ww-param-name">拟合算法</span>
                    <select
                      aria-label="拟合算法"
                      value={method}
                      onChange={(event) =>
                        change({
                          weibullMethod: event.target.value as WeibullMethod,
                        })
                      }
                    >
                      {Object.entries(weibullMethods).map(([value, label]) => (
                        <option
                          key={value}
                          value={value}
                          disabled={
                            value === "mle"
                              ? !defaultChart
                              : !result.weibull_charts?.[value as WeibullMethod]
                          }
                        >
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
          </div>

          {resultError ? (
            <div className="ww-assessment-empty">
              <p role="alert">{resultError}</p>
              <button
                className="ww-button primary"
                type="button"
                onClick={() => {
                  openWindTab("representative");
                  onNavigate(1);
                }}
              >
                前往风资源分析
              </button>
            </div>
          ) : !visibleRunId ? (
            <div className="ww-assessment-empty">
              <strong>0 / {assessmentChartGroups.length} 组成果可用</strong>
              <p className="ww-inline-note">
                完成风资源分析配置并运行后，可在此查看全套图表与统计表。
              </p>
              <button
                className="ww-button primary"
                type="button"
                onClick={() => {
                  openWindTab("representative");
                  onNavigate(1);
                }}
              >
                前往风资源分析
              </button>
            </div>
          ) : !result ? (
            <div className="ww-chart-loading" role="status">
              <span>正在读取计算结果…</span>
              <div aria-hidden="true" />
            </div>
          ) : activeGroup === "extreme" && result.extreme ? (
            <ExtremeWindResult result={result.extreme} />
          ) : activeGroup === "rose" ? (
            <AssessmentRoseComparison
              result={result}
              heightMeters={displayHeight ?? result.height}
            />
          ) : (
            (() => {
              const chartActiveIndex = linkedIndex ?? pinnedIndex;
              const summaryStart =
                (statistics?.rows.length ?? 0) -
                (statistics?.summary_rows ?? 0);
              const canSyncRows =
                !!statistics &&
                !!chart?.rows &&
                summaryStart === chart.rows.length;
              const formatPinBadge = (raw: string) => {
                if (activeGroup === "frequency" || activeGroup === "weibull") {
                  return /m\/s/i.test(raw) ? raw : `${raw} m/s`;
                }
                return raw;
              };
              const pinnedRowLabel =
                pinnedIndex !== null &&
                statistics &&
                pinnedIndex >= 0 &&
                pinnedIndex < summaryStart
                  ? formatPinBadge(
                      String(statistics.rows[pinnedIndex]?.[0] ?? ""),
                    )
                  : null;
              return (
                <>
                  {activeGroup === "wind-change" &&
                    changeMode === "monthly" &&
                    result.power_density_grade && (
                      <p className="ww-inline-note ww-grade-row">
                        <span>风功率密度等级</span>
                        <strong className="ww-grade-badge">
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

                  {!chart ? (
                    <p className="ww-inline-note">当前资料无法生成这张图。</p>
                  ) : (
                    (() => {
                      const kpiItems = buildKpiItems(
                        activeGroup,
                        changeMode,
                        chart,
                        statistics,
                        result,
                      );
                      const getColumnClass = (index: number) => {
                        const isSummary = index >= summaryStart;
                        if (isSummary) return "ww-matrix-total";
                        const isActiveHover =
                          canSyncRows && linkedIndex === index;
                        const isPinned = pinnedIndex === index;
                        const isPinnedActive = isPinned && linkedIndex === null;
                        const isPinnedPassive =
                          isPinned &&
                          linkedIndex !== null &&
                          linkedIndex !== index;
                        return [
                          "ww-matrix-interactive",
                          isActiveHover ? "ww-col-linked" : "",
                          isPinnedActive ? "ww-col-pinned" : "",
                          isPinnedPassive ? "ww-col-pinned-passive" : "",
                        ]
                          .filter(Boolean)
                          .join(" ");
                      };
                      const columnHandlers = (index: number) => {
                        const isSummary = index >= summaryStart;
                        if (isSummary) return {};
                        return {
                          onMouseEnter: canSyncRows
                            ? () => {
                                hoverSourceRef.current = "table";
                                setHoveredPoint({ key: syncKey, index });
                              }
                            : undefined,
                          onMouseLeave: canSyncRows
                            ? () => {
                                setHoveredPoint((prev) =>
                                  prev.key === syncKey && prev.index === index
                                    ? { key: syncKey, index: null }
                                    : prev,
                                );
                              }
                            : undefined,
                          onClick: () => {
                            if (window.getSelection()?.toString()) return;
                            togglePin(index);
                          },
                        };
                      };
                      return (
                        <div
                          className={
                            isCompactChartPage
                              ? "ww-assessment-landscape is-compact-chart"
                              : "ww-assessment-landscape"
                          }
                          tabIndex={-1}
                          onKeyDown={(event) => {
                            if (
                              event.key === "Escape" &&
                              pinnedIndex !== null
                            ) {
                              event.stopPropagation();
                              clearPin();
                            }
                          }}
                        >
                          {kpiItems.length > 0 && (
                            <div
                              className="ww-assessment-kpis"
                              aria-label="核心统计指标"
                            >
                              {kpiItems.map((item) => (
                                <div
                                  key={item.label}
                                  className={
                                    item.accent
                                      ? "ww-assessment-kpi is-accent"
                                      : "ww-assessment-kpi"
                                  }
                                >
                                  <span>{item.label}</span>
                                  <strong>
                                    {item.value}
                                    {item.unit && <small>{item.unit}</small>}
                                  </strong>
                                </div>
                              ))}
                            </div>
                          )}
                          <div
                            className={
                              isCompactChartPage
                                ? "ww-assessment-plot ww-assessment-landscape-plot is-compact"
                                : "ww-assessment-plot ww-assessment-landscape-plot"
                            }
                          >
                            {chart.rows && chart.fields ? (
                              <Plot
                                key={`${syncKey}:${chart.plot === "weibull" ? method : ""}`}
                                rows={chart.rows}
                                fields={chart.fields}
                                title={chart.title}
                                outputId={chart.plot}
                                fit={chart.fit}
                                compactLayout={isCompactChartPage}
                                fitMethod={
                                  chart.plot === "weibull"
                                    ? method === "mle"
                                      ? "二参数最大似然法（MLE）"
                                      : weibullMethods[method]
                                    : undefined
                                }
                                activeIndex={
                                  canSyncRows ? chartActiveIndex : null
                                }
                                onHoverIndex={
                                  canSyncRows
                                    ? (index) => {
                                        hoverSourceRef.current = "chart";
                                        setHoveredPoint({
                                          key: syncKey,
                                          index,
                                        });
                                      }
                                    : undefined
                                }
                                onClickIndex={
                                  canSyncRows ? togglePin : undefined
                                }
                              />
                            ) : chart.image ? (
                              <img
                                src={"data:image/png;base64," + chart.image}
                                alt={chart.title}
                              />
                            ) : null}
                          </div>
                          {statistics &&
                            statistics.headers.length > 1 &&
                            statistics.rows.length > 0 && (
                              <div className="ww-assessment-matrix-card">
                                <div className="ww-side-table-head">
                                  <strong>统计明细</strong>
                                  <div className="ww-matrix-head-meta">
                                    {pinnedRowLabel ? (
                                      <>
                                        <span
                                          className="ww-pin-status"
                                          role="status"
                                        >
                                          已锁定{" "}
                                          <strong>{pinnedRowLabel}</strong>
                                        </span>
                                        <button
                                          type="button"
                                          className="ww-pin-clear"
                                          onClick={clearPin}
                                        >
                                          取消锁定
                                        </button>
                                      </>
                                    ) : (
                                      canSyncRows && (
                                        <span>悬停联动 · 点击锁定</span>
                                      )
                                    )}
                                  </div>
                                </div>
                                <div
                                  ref={matrixScrollRef}
                                  className="ww-matrix-scroll"
                                  onWheel={() => {
                                    manualScrollUntilRef.current =
                                      Date.now() + 700;
                                  }}
                                  onPointerDown={() => {
                                    manualScrollUntilRef.current =
                                      Date.now() + 700;
                                  }}
                                  onTouchStart={() => {
                                    manualScrollUntilRef.current =
                                      Date.now() + 700;
                                  }}
                                >
                                  <table className="ww-result-table ww-matrix-table">
                                    <caption>报告统计表</caption>
                                    <thead>
                                      <tr>
                                        <th
                                          scope="col"
                                          className="ww-matrix-sticky-col"
                                        >
                                          {statistics.headers[0]}
                                        </th>
                                        {statistics.rows.map(
                                          ([label], index) => {
                                            const isSummary =
                                              index >= summaryStart;
                                            const isPinned =
                                              !isSummary &&
                                              pinnedIndex === index;
                                            return (
                                              <th
                                                scope="col"
                                                key={`${label}-${index}`}
                                                data-col-index={index}
                                                tabIndex={
                                                  isSummary ? undefined : 0
                                                }
                                                aria-pressed={
                                                  isSummary
                                                    ? undefined
                                                    : isPinned
                                                }
                                                className={getColumnClass(
                                                  index,
                                                )}
                                                onKeyDown={
                                                  isSummary
                                                    ? undefined
                                                    : (event) => {
                                                        if (
                                                          event.key ===
                                                            "Enter" ||
                                                          event.key === " "
                                                        ) {
                                                          event.preventDefault();
                                                          togglePin(index);
                                                        } else if (
                                                          event.key ===
                                                            "Escape" &&
                                                          pinnedIndex !== null
                                                        ) {
                                                          event.stopPropagation();
                                                          clearPin();
                                                        }
                                                      }
                                                }
                                                {...columnHandlers(index)}
                                              >
                                                <span className="ww-matrix-th-inner">
                                                  {label}
                                                  {isPinned && (
                                                    <i
                                                      className="ww-pin-dot"
                                                      aria-hidden="true"
                                                    />
                                                  )}
                                                </span>
                                              </th>
                                            );
                                          },
                                        )}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {statistics.headers
                                        .slice(1)
                                        .map((metricHeader, metricOffset) => (
                                          <tr key={metricHeader}>
                                            <th
                                              scope="row"
                                              className="ww-matrix-sticky-col"
                                            >
                                              {metricHeader}
                                            </th>
                                            {statistics.rows.map(
                                              (row, index) => (
                                                <td
                                                  key={`${row[0]}-${index}`}
                                                  className={getColumnClass(
                                                    index,
                                                  )}
                                                  {...columnHandlers(index)}
                                                >
                                                  {row[metricOffset + 1] ?? "—"}
                                                </td>
                                              ),
                                            )}
                                          </tr>
                                        ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            )}
                        </div>
                      );
                    })()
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
        <table className="ww-result-table" aria-label="最大风速估算方法对比">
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
                  <small>
                    10 m 密度 {result.pressure_density_10?.toFixed(3)}{" "}
                    kg/m³，最大风速 {result.pressure_speed_10?.toFixed(2)}{" "}
                    m/s，切变指数 {result.pressure_shear}
                  </small>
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
