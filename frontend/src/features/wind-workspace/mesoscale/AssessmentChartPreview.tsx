import { Plot } from "../InteractiveResultView";
import { RoseChart } from "../RoseChart";
import { type WeibullMethod, weibullMethods } from "../weibullMethods";
import type { MesoscaleModel } from "./useMesoscale";
import {
  pressureLevels,
  shortTitles,
  titles,
  type Result,
} from "./assessmentModel";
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
  const shown = titles;
  const active = chosen;
  const result = runMeta?.id === visibleRunId ? savedResult : undefined;
  const defaultChart = result?.charts?.find((entry) => entry.title === active);
  const isWeibull = active === "威布尔分布图";
  const preferredMethod = state.weibullMethod ?? "mle";
  const alternate = isWeibull
    ? result?.weibull_charts?.[preferredMethod]
    : undefined;
  const chart = alternate ?? defaultChart;
  const method = alternate ? preferredMethod : "mle";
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
    (active ? result?.tables?.[active] : undefined) ?? weibullTable;
  return (
    <div className="ww-results ww-assessment ww-page-enter">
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
                {result.power_density_grade.method === "height_extrapolation" &&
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
                  openWindTab("representative");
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
                        key={syncKey}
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
                        key={`${syncKey}:${chart.plot === "weibull" ? method : ""}`}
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
                        {result.interval_minutes === 10 ? "10 min" : "1 h"} 序列
                        · 正风速样本{" "}
                        {chart.fit.positive_count.toLocaleString("zh-CN")} 条 ·
                        零风速比例{" "}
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
                      <div className="ww-rose-month-grid" key={syncKey}>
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
                          {statistics.rows.map(([label, ...values], index) => {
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
                                        if (window.getSelection()?.toString())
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
                          })}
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
