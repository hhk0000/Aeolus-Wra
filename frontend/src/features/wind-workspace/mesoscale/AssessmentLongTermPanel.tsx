import { useState } from "react";
import { CartesianPlot } from "../BaseResultView";
import {
  shiftAnniversaryDate,
  sourceExclusiveEndDate,
  validateCustomPeriodDraft,
} from "./assessmentModel";
import TypicalYearMonthlyChart, {
  type TypicalYearSeries,
} from "./TypicalYearMonthlyChart";
import type { MesoscaleModel } from "./useMesoscale";

type Props = Pick<
  MesoscaleModel,
  | "analysisYear"
  | "assessmentPeriod"
  | "busy"
  | "combinedWindow"
  | "openWindTab"
  | "rollingWindow"
  | "selectAnalysisYear"
  | "source"
  | "state"
  | "updateLongTermPeriod"
  | "windowYears"
  | "yearLabel"
>;

const YEAR_SPANS = Array.from({ length: 20 }, (_, index) => index + 1);

export default function AssessmentLongTermPanel({
  analysisYear,
  assessmentPeriod,
  busy,
  combinedWindow,
  openWindTab,
  rollingWindow,
  selectAnalysisYear,
  source,
  state,
  updateLongTermPeriod,
  windowYears,
  yearLabel,
}: Props) {
  const defaultStart =
    state.periodStart ?? source?.window_start?.slice(0, 10) ?? "";
  const defaultEnd = state.periodEnd ?? source?.window_end?.slice(0, 10) ?? "";
  const syncKey = `${source?.id ?? ""}:${state.periodStart ?? ""}:${state.periodEnd ?? ""}:${defaultStart}:${defaultEnd}`;
  const [draft, setDraft] = useState<{
    key: string;
    start: string;
    end: string;
    years: number;
  }>({
    key: syncKey,
    start: defaultStart,
    end: defaultEnd,
    years: windowYears,
  });

  const current =
    draft.key === syncKey
      ? draft
      : {
          key: syncKey,
          start: defaultStart,
          end: defaultEnd,
          years: windowYears,
        };
  const { start: startValue, end: endValue } = current;
  const minDate = source?.first?.slice(0, 10);
  const maxDate = sourceExclusiveEndDate(source);
  const hasCustomActive = Boolean(state.periodStart && state.periodEnd);
  const isDirty = startValue !== defaultStart || endValue !== defaultEnd;
  const validation = validateCustomPeriodDraft(startValue, endValue, source);
  const draftYears = validateCustomPeriodDraft(startValue, endValue).years;

  const updateDraft = (
    nextStart: string,
    nextEnd: string,
    years = validateCustomPeriodDraft(nextStart, nextEnd).years ??
      current.years,
  ) => {
    if (busy) return;
    setDraft({ key: syncKey, start: nextStart, end: nextEnd, years });
    if (
      validateCustomPeriodDraft(nextStart, nextEnd, source).valid &&
      (nextStart !== defaultStart || nextEnd !== defaultEnd)
    ) {
      void updateLongTermPeriod(nextStart, nextEnd);
    }
  };

  const changeSpan = (start: string, years: number) => {
    updateDraft(start, shiftAnniversaryDate(start, years) ?? "", years);
  };

  const canSelect = !combinedWindow && windowYears >= 5;
  const chooseYear = (year: number) => {
    if (canSelect && !busy && state.analysisYear !== year)
      selectAnalysisYear(year);
  };

  return (
    <div className="ww-assessment-longterm">
      {!source?.year ? (
        <p className="ww-inline-note">
          {source?.coverage_error || "请先在「数据资料」上传测风数据。"}
        </p>
      ) : (
        <>
          <div
            className="ww-longterm-period-bar"
            role="region"
            aria-label="长期统计时期选择"
          >
            <div className="ww-longterm-period-inputs">
              <label>
                <span>统计起点（含当天）</span>
                <input
                  type="date"
                  min={minDate}
                  max={maxDate}
                  disabled={busy}
                  value={startValue}
                  onChange={(event) =>
                    changeSpan(event.target.value, current.years)
                  }
                />
              </label>
              <label>
                <span>统计终点（不含当天）</span>
                <input
                  type="date"
                  min={minDate}
                  max={maxDate}
                  disabled={busy}
                  value={endValue}
                  onChange={(event) =>
                    updateDraft(startValue, event.target.value)
                  }
                />
              </label>
              <label>
                <span>统计跨度</span>
                <select
                  value={draftYears ?? ""}
                  disabled={busy || !startValue}
                  onChange={(event) =>
                    changeSpan(startValue, Number(event.target.value))
                  }
                >
                  <option value="" disabled>
                    请选择年数
                  </option>
                  {YEAR_SPANS.map((years) => {
                    const candidateEnd = shiftAnniversaryDate(
                      startValue,
                      years,
                    );
                    return (
                      <option
                        key={years}
                        value={years}
                        disabled={
                          !candidateEnd ||
                          Boolean(maxDate && candidateEnd > maxDate)
                        }
                      >
                        {years} 年
                      </option>
                    );
                  })}
                </select>
              </label>
              <button
                type="button"
                className="ww-button"
                disabled={busy || (!hasCustomActive && !isDirty)}
                onClick={() => {
                  setDraft({
                    key: syncKey,
                    start: defaultStart,
                    end: defaultEnd,
                    years: windowYears,
                  });
                  if (hasCustomActive) {
                    void updateLongTermPeriod(undefined, undefined);
                  }
                }}
              >
                恢复默认
              </button>
              <div className="ww-longterm-period-actions">
                <button
                  type="button"
                  className="ww-button"
                  disabled={busy || isDirty}
                  onClick={() => openWindTab("representative")}
                >
                  进入代表年分析 →
                </button>
              </div>
            </div>
            <div className="ww-longterm-period-meta">
              <span>
                可用资料范围：{minDate ?? "—"} 至 {maxDate ?? "—"}
                （按截取起点划滚动周年，终点当天不纳入统计）
              </span>
              {busy ? (
                <span className="ww-busy-label" role="status">
                  正在计算…
                </span>
              ) : isDirty ? (
                <span role="status">下方仍显示上次计算结果</span>
              ) : null}
            </div>
            {!busy && isDirty && validation.valid && (
              <div className="ww-longterm-period-hint" role="alert">
                <span>当前时期计算未完成。</span>
                <button
                  type="button"
                  className="ww-button"
                  onClick={() => updateDraft(startValue, endValue)}
                >
                  重试
                </button>
              </div>
            )}
            {validation.error && (
              <div className="ww-longterm-period-hint" role="alert">
                <span>{validation.error}</span>
                {validation.suggestedEnd &&
                  (!maxDate || validation.suggestedEnd <= maxDate) && (
                    <button
                      type="button"
                      className="ww-button ww-chip-button"
                      disabled={busy}
                      onClick={() =>
                        updateDraft(startValue, validation.suggestedEnd!)
                      }
                    >
                      一键对齐至 {validation.suggestedEnd}
                    </button>
                  )}
              </div>
            )}
          </div>

          <div className="ww-assessment-summary-bar">
            <span>
              资料期 {assessmentPeriod}（{windowYears} 年）
            </span>
            <span>多年平均风速 {source.mean_speed?.toFixed(2)} m/s</span>
            <span>
              {combinedWindow
                ? "合并完整周年分析"
                : `当前分析年 ${yearLabel(analysisYear ?? source.year)}`}
            </span>
          </div>
          {windowYears >= 2 && (
            <section
              className="ww-assessment-annual-chart"
              aria-label="年际平均风速"
            >
              <h3>年际平均风速</h3>
              <CartesianPlot
                key={syncKey}
                rows={(source.annual ?? []).map((mean_speed, index) => ({
                  period: (source.start_year ?? 0) + index,
                  mean_speed,
                }))}
                outputId="reference-years"
                means={[
                  {
                    years: windowYears,
                    mean_speed: source.mean_speed,
                  },
                ]}
                selectedAnnualYear={analysisYear}
                onAnnualYearSelect={canSelect && !busy ? chooseYear : undefined}
              />
            </section>
          )}
          {(() => {
            const annualList = source.annual ?? [];
            const baseline = source.mean_speed || 1;
            const maxAbsDev = Math.max(
              1,
              ...annualList.map((v) => Math.abs((v / baseline - 1) * 100)),
            );
            const variances = source.annual_monthly_variance ?? [];
            const monthlyRows = source.annual_monthly ?? [];
            const monthLabels =
              source.monthly_labels && source.monthly_labels.length === 12
                ? source.monthly_labels
                : Array.from({ length: 12 }, (_, idx) => `${idx + 1}月`);

            const rowItems = annualList.map((value, index) => {
              const year = (source.start_year ?? 0) + index;
              const dev = (value / baseline - 1) * 100;
              const kind =
                value > baseline * 1.02
                  ? "大风年"
                  : value < baseline * 0.98
                    ? "小风年"
                    : "平风年";
              const rawVariance = variances[index];
              const variance =
                typeof rawVariance === "number" && Number.isFinite(rawVariance)
                  ? rawVariance
                  : null;
              return {
                year,
                value,
                dev,
                kind,
                variance,
                monthly: monthlyRows[index],
              };
            });

            const typicalVariances = rowItems
              .filter((r) => r.kind === "平风年" && r.variance !== null)
              .map((r) => r.variance as number);
            const minTypicalVariance = typicalVariances.length
              ? Math.min(...typicalVariances)
              : null;
            const minAbsDev = Math.min(
              ...rowItems.map(({ dev }) => Math.abs(dev)),
            );

            const typicalSeries: TypicalYearSeries[] = rowItems
              .filter(
                (r) =>
                  (r.kind === "平风年" ||
                    (!combinedWindow && r.year === analysisYear)) &&
                  Array.isArray(r.monthly) &&
                  r.monthly.some((v) => typeof v === "number"),
              )
              .map((r) => ({
                year: r.year,
                label: String(rollingWindow ? yearLabel(r.year) : r.year),
                values: r.monthly!,
                isTypical: r.kind === "平风年",
                isSelected: !combinedWindow && r.year === analysisYear,
                isMinVariance:
                  r.kind === "平风年" &&
                  minTypicalVariance !== null &&
                  r.variance !== null &&
                  Math.abs(r.variance - minTypicalVariance) < 1e-9,
              }))
              .sort((a, b) => Number(b.isTypical) - Number(a.isTypical));

            return (
              <>
                <div className="ww-table-scroll">
                  <table className="ww-result-table ww-longterm-table">
                    <thead>
                      <tr>
                        <th>{rollingWindow ? "年度起止" : "自然年"}</th>
                        <th>平均风速（m/s）</th>
                        <th>较多年均值偏差</th>
                        <th>风年与偏差条</th>
                        <th title="12 个月平均风速的总体方差 VAR.P，单位 (m/s)²">
                          月变化方差
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rowItems.map((item) => {
                        const { year, value, dev, kind, variance } = item;
                        const isSelected =
                          !combinedWindow && year === analysisYear;
                        const label = rollingWindow ? yearLabel(year) : year;
                        const pickYear = () => chooseYear(year);
                        const isTypical = kind === "平风年";
                        const isMinTypical =
                          isTypical &&
                          minTypicalVariance !== null &&
                          variance !== null &&
                          Math.abs(variance - minTypicalVariance) < 1e-9;
                        const barClass = `ww-year-bar ${dev >= 0 ? "higher" : "lower"}${isTypical ? " typical" : ""}`;
                        return (
                          <tr
                            key={year}
                            onClick={canSelect && !busy ? pickYear : undefined}
                            data-year-selectable={
                              canSelect && !busy ? true : undefined
                            }
                            className={
                              isSelected ? "ww-selected-year-row" : undefined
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
                            </td>
                            <td>{value.toFixed(2)}</td>
                            <td>
                              {dev > 0 ? "+" : ""}
                              {dev.toFixed(2)}%
                            </td>
                            <td>
                              <span className="ww-longterm-bar-cell">
                                <span className="ww-longterm-kind">{kind}</span>
                                <span
                                  className="ww-year-track ww-longterm-track"
                                  aria-hidden="true"
                                >
                                  <span className={barClass}>
                                    <i
                                      key={syncKey}
                                      style={{
                                        width: `${(100 * Math.abs(dev)) / maxAbsDev}%`,
                                      }}
                                    />
                                  </span>
                                </span>
                                {Math.abs(Math.abs(dev) - minAbsDev) < 1e-9 && (
                                  <span className="ww-variance-badge">
                                    最小
                                  </span>
                                )}
                              </span>
                            </td>
                            <td
                              className={
                                isTypical
                                  ? "ww-variance-cell is-typical"
                                  : "ww-variance-cell"
                              }
                            >
                              {variance !== null ? (
                                <>
                                  <span>{variance.toFixed(3)}</span>
                                  {isMinTypical && (
                                    <span className="ww-variance-badge">
                                      最小
                                    </span>
                                  )}
                                </>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {monthlyRows.length > 0 && (
                  <TypicalYearMonthlyChart
                    key={syncKey}
                    monthLabels={monthLabels}
                    series={typicalSeries}
                    longTermMonthly={source.long_term_monthly}
                    windowYears={windowYears}
                  />
                )}
              </>
            );
          })()}
        </>
      )}
    </div>
  );
}
