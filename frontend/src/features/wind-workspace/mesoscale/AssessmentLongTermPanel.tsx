import { CartesianPlot } from "../BaseResultView";
import type { MesoscaleModel } from "./useMesoscale";
type Props = Pick<
  MesoscaleModel,
  | "analysisYear"
  | "assessmentPeriod"
  | "busy"
  | "combinedWindow"
  | "rollingWindow"
  | "selectAnalysisYear"
  | "source"
  | "state"
  | "windowYears"
  | "yearLabel"
>;
export default function AssessmentLongTermPanel({
  analysisYear,
  assessmentPeriod,
  busy,
  combinedWindow,
  rollingWindow,
  selectAnalysisYear,
  source,
  state,
  windowYears,
  yearLabel,
}: Props) {
  return (
    <div className="ww-assessment-longterm">
      {!source?.year ? (
        <p className="ww-inline-note">
          {source?.coverage_error || "请先在「数据资料」上传测风数据。"}
        </p>
      ) : (
        <>
          <div className="ww-assessment-summary-bar">
            <span>
              资料期 {assessmentPeriod}（{windowYears} 年）
            </span>
            <span>多年平均风速 {source.mean_speed?.toFixed(2)} m/s</span>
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
