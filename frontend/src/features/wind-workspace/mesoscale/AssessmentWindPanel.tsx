import type { MesoscaleModel } from "./useMesoscale";
type Props = Pick<
  MesoscaleModel,
  | "analysisEnd"
  | "analysisStart"
  | "analysisYears"
  | "analyze"
  | "assessmentPeriod"
  | "busy"
  | "canRun"
  | "change"
  | "combinedWindow"
  | "densityReferenceText"
  | "densityText"
  | "deviation"
  | "estimatedHubDensity"
  | "hubDensityInvalid"
  | "hubDensityText"
  | "hubHeightText"
  | "latText"
  | "lonText"
  | "missingRunItems"
  | "multiplierChoice"
  | "multiplierText"
  | "needsExtrapolation"
  | "onNavigate"
  | "place"
  | "pressureNote"
  | "pressureStation"
  | "recommendation"
  | "selectAnalysisYear"
  | "setResult"
  | "setResultError"
  | "source"
  | "state"
  | "stormSource"
  | "stormYear"
  | "stormYears"
  | "upload"
  | "validDensityHeight"
  | "windowYears"
  | "windShearText"
  | "yearLabel"
>;
export default function AssessmentWindPanel({
  analysisEnd,
  analysisStart,
  analysisYears,
  analyze,
  assessmentPeriod,
  busy,
  canRun,
  change,
  combinedWindow,
  densityReferenceText,
  densityText,
  deviation,
  estimatedHubDensity,
  hubDensityInvalid,
  hubDensityText,
  hubHeightText,
  latText,
  lonText,
  missingRunItems,
  multiplierChoice,
  multiplierText,
  needsExtrapolation,
  onNavigate,
  place,
  pressureNote,
  pressureStation,
  recommendation,
  selectAnalysisYear,
  setResult,
  setResultError,
  source,
  state,
  stormSource,
  stormYear,
  stormYears,
  upload,
  validDensityHeight,
  windowYears,
  windShearText,
  yearLabel,
}: Props) {
  return (
    <form
      className="ww-assessment-form"
      onSubmit={(event) => {
        event.preventDefault();
        void analyze();
      }}
    >
      {!source?.year && (
        <p className="ww-inline-note">请先在「数据资料」上传测风数据。</p>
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
              onChange={(event) => change({ lat: event.target.value })}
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
              onChange={(event) => change({ lon: event.target.value })}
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
                    event.target.value ? Number(event.target.value) : undefined,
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
              onChange={(event) => change({ alt: event.target.value })}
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
              ? densityReferenceText + " m 高度的中尺度空气密度（kg/m³）"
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
              placeholder={source ? `默认 ${source.height}` : "如 125"}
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
              placeholder={estimatedHubDensity?.toFixed(3) ?? "自动推算"}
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
                    state.pressureOverride ?? pressureStation?.pressure ?? ""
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
                      void upload(event.target.files?.[0], "thunderstorm")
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
          <button className="ww-button primary" disabled={!canRun || busy}>
            {busy ? (
              <span className="ww-busy-label">正在计算…</span>
            ) : (
              "开启代表年分析"
            )}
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
  );
}
