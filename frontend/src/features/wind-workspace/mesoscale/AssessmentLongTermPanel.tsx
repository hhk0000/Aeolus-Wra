import { useState } from "react";
import { CartesianPlot } from "../BaseResultView";
import {
  shiftAnniversaryDate,
  sourceExclusiveEndDate,
  validateCustomPeriodDraft,
} from "./assessmentModel";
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

const QUICK_YEAR_SPANS = [10, 15, 20] as const;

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
  }>({
    key: syncKey,
    start: defaultStart,
    end: defaultEnd,
  });

  const startValue = draft.key === syncKey ? draft.start : defaultStart;
  const endValue = draft.key === syncKey ? draft.end : defaultEnd;
  const minDate = source?.first?.slice(0, 10);
  const maxDate = sourceExclusiveEndDate(source);
  const hasCustomActive = Boolean(state.periodStart && state.periodEnd);
  const isDirty =
    startValue !== (state.periodStart ?? defaultStart) ||
    endValue !== (state.periodEnd ?? defaultEnd);
  const validation = validateCustomPeriodDraft(startValue, endValue, source);

  const updateDraft = (nextStart: string, nextEnd: string) => {
    setDraft({ key: syncKey, start: nextStart, end: nextEnd });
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
                    updateDraft(event.target.value, endValue)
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
              {startValue && (
                <div
                  className="ww-longterm-quick-spans"
                  aria-label="按起点快捷对齐整周年"
                >
                  <span>快捷跨度</span>
                  <div className="ww-longterm-quick-buttons">
                    {QUICK_YEAR_SPANS.map((span) => {
                      const candidateEnd = shiftAnniversaryDate(
                        startValue,
                        span,
                      );
                      const outOfBounds = Boolean(
                        !candidateEnd || (maxDate && candidateEnd > maxDate),
                      );
                      return (
                        <button
                          key={span}
                          type="button"
                          className={`ww-button ww-chip-button ${endValue === candidateEnd ? "is-selected" : ""}`}
                          disabled={busy || outOfBounds}
                          title={
                            outOfBounds
                              ? `超出资料截止日期 ${maxDate ?? ""}`
                              : `将终点设为 ${candidateEnd}`
                          }
                          onClick={() => {
                            if (candidateEnd) {
                              updateDraft(startValue, candidateEnd);
                            }
                          }}
                        >
                          {span} 年
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="ww-longterm-period-actions">
                <button
                  type="button"
                  className="ww-button primary"
                  disabled={
                    busy || !validation.valid || (!isDirty && hasCustomActive)
                  }
                  onClick={() =>
                    void updateLongTermPeriod(startValue, endValue)
                  }
                >
                  {busy ? (
                    <span className="ww-busy-label">正在计算…</span>
                  ) : (
                    "应用时期"
                  )}
                </button>
                {(hasCustomActive || isDirty) && (
                  <button
                    type="button"
                    className="ww-button"
                    disabled={busy}
                    onClick={() => {
                      if (hasCustomActive) {
                        void updateLongTermPeriod(undefined, undefined);
                      } else {
                        updateDraft(defaultStart, defaultEnd);
                      }
                    }}
                  >
                    恢复默认资料期
                  </button>
                )}
                <button
                  type="button"
                  className="ww-button"
                  disabled={busy}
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
              {hasCustomActive && (
                <span className="ww-file-tag">
                  当前已应用自定义时期（{windowYears} 年）
                </span>
              )}
            </div>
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
                : `推荐代表年 ${yearLabel(source.year)}`}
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
                    const isSelected = !combinedWindow && year === analysisYear;
                    const canSelect = !combinedWindow && windowYears >= 5;
                    const label = rollingWindow ? yearLabel(year) : year;
                    const pickYear = () => {
                      if (!busy && state.analysisYear !== year)
                        selectAnalysisYear(year);
                    };
                    const dev = (value / baseline - 1) * 100;
                    const kind =
                      dev > 2 ? "大风年" : dev < -2 ? "小风年" : "平风年";
                    const barClass = `ww-year-bar ${dev >= 0 ? "higher" : "lower"}${kind === "平风年" ? " typical" : ""}`;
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
  );
}
