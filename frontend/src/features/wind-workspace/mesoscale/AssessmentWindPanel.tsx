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
  const fields: Record<string, [string, string]> = {
    中尺度空气密度参考高度: ["中尺度参考高度", "density-height"],
    "中尺度数据空气密度（0–3）": [
      "参考高度空气密度",
      validDensityHeight ? "density" : "density-height",
    ],
    风切变指数: ["风切变指数", "shear"],
    "轮毂高度处空气密度（0–3）": ["轮毂空气密度", "hub-density"],
    平均风速倍数: [
      "平均风速倍数",
      multiplierChoice === "custom"
        ? "multiplier"
        : "assessment-multiplier-select",
    ],
  };
  const pending = missingRunItems.map(
    (item) => fields[item] ?? [item, "density-height"],
  );
  if (!source?.year) pending.push(["测风数据", "assessment-tab-0"]);
  else if (!canRun) {
    if (state.pressureOverride?.trim() && !(Number(state.pressureOverride) > 0))
      pending.push(["基本风压", "assessment-basic-pressure"]);
    if (hubHeightText !== "" && !(Number(hubHeightText) > 0))
      pending.push(["轮毂高度", "hub-height"]);
    if (!pending.length)
      pending.push(
        multiplierChoice === "auto" && !recommendation
          ? ["平均风速倍数", "assessment-multiplier-select"]
          : ["分析年", "assessment-year"],
      );
  }
  function locate(id: string) {
    const field = document.getElementById(id);
    if (!field) return;
    const details = field.closest("details");
    if (details) details.open = true;
    if (id === "assessment-tab-0") {
      field.click();
      return;
    }
    field.focus({ preventScroll: true });
    field.scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
      block: "center",
    });
    field.animate(
      [
        { boxShadow: "0 0 0 3px #fbbf2480", borderColor: "#d97706" },
        { boxShadow: "0 0 0 0 transparent" },
      ],
      1200,
    );
  }
  return (
    <form
      className="ww-assessment-form ww-year-config"
      onSubmit={(event) => {
        event.preventDefault();
        void analyze();
      }}
    >
      <header>
        <h2>
          代表年分析配置{" "}
          <span data-ready={canRun}>
            {canRun ? "参数已就绪" : `待完善 ${pending.length} 项`}
          </span>
        </h2>
        <p>设置场址、轮毂高度与最大风速参数，计算代表年风况。</p>
      </header>
      {!source?.year && (
        <p className="ww-inline-note">请先在「数据资料」上传测风数据。</p>
      )}
      <fieldset disabled={busy} className="ww-assessment-rows">
        <section>
          <h3>
            场址与基础参数<small>地理坐标用于匹配基本风压</small>
          </h3>{" "}
          <div className="ww-form-row ww-row-3">
            <label>
              <span>
                项目地点{" "}
                {pressureStation && state.pressureOverride === undefined && (
                  <em title={pressureNote}>已匹配风压</em>
                )}
              </span>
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
              纬度
              <span className="ww-unit-field">
                <input
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  placeholder="如 31.35"
                  value={latText}
                  onChange={(event) => change({ lat: event.target.value })}
                />
                <span aria-hidden="true">°</span>
              </span>
            </label>
            <label>
              经度
              <span className="ww-unit-field">
                <input
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  placeholder="如 121.90"
                  value={lonText}
                  onChange={(event) => change({ lon: event.target.value })}
                />
                <span aria-hidden="true">°</span>
              </span>
            </label>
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
                  id="assessment-year"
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
              海拔高度
              <span className="ww-unit-field">
                <input
                  type="number"
                  step="any"
                  min="-500"
                  max="9000"
                  placeholder="如 15"
                  value={state.alt}
                  onChange={(event) => change({ alt: event.target.value })}
                />
                <span aria-hidden="true">m</span>
              </span>
            </label>
            <label>
              风切变指数
              <input
                type="number"
                step="any"
                min="-1"
                max="2"
                required={
                  needsExtrapolation ||
                  !!pressureStation ||
                  !!state.pressureOverride?.trim()
                }
                placeholder="如 0.15"
                id="shear"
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
        </section>
        <section>
          <h3>
            空气密度与轮毂参数<small>基于中尺度参考值推算轮毂高度密度</small>
          </h3>
          <div className="ww-form-row ww-row-3">
            <label>
              <span>
                中尺度参考高度 <b>*</b>{" "}
                <abbr title="中尺度空气密度参考高度">?</abbr>
              </span>
              <span className="ww-unit-field">
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  placeholder="请输入参考高度"
                  id="density-height"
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
                <span aria-hidden="true">m</span>
              </span>
            </label>
            <label>
              <span>
                参考高度空气密度 <b>*</b>{" "}
                <abbr title="参考高度对应的中尺度空气密度，有效范围 0–3 kg/m³">
                  ?
                </abbr>
              </span>{" "}
              <span className="ww-unit-field">
                <input
                  required
                  disabled={!validDensityHeight}
                  type="number"
                  step="any"
                  min="0.001"
                  max="2.999"
                  placeholder="如 1.225"
                  id="density"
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
                <span aria-hidden="true">kg/m³</span>
              </span>
            </label>

            <label>
              轮毂高度
              <span className="ww-unit-field">
                <input
                  type="number"
                  min="1"
                  step="any"
                  placeholder={source ? `默认 ${source.height}` : "如 125"}
                  id="hub-height"
                  value={hubHeightText}
                  onChange={(event) => {
                    setResult(undefined);
                    change({
                      hubHeight: event.target.value,
                      runId: undefined,
                    });
                  }}
                />
                <span aria-hidden="true">m</span>
              </span>
            </label>
          </div>
          <div className="ww-density-result">
            <span>
              <em>自动推算</em> 轮毂高度空气密度
            </span>
            {estimatedHubDensity !== undefined ? (
              <strong>{estimatedHubDensity.toFixed(3)} kg/m³</strong>
            ) : (
              <small>完善参考高度与参考空气密度后自动计算</small>
            )}
          </div>
          <details>
            <summary>
              手动覆盖轮毂空气密度
              {hubDensityText && " · " + hubDensityText + " kg/m³"}
            </summary>
            <label>
              轮毂空气密度（kg/m³）
              <input
                type="number"
                step="any"
                min="0.001"
                max="2.999"
                aria-invalid={hubDensityInvalid ? "true" : undefined}
                id="hub-density"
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
          </details>
        </section>
        <section
          className="ww-extreme-settings"
          aria-labelledby="assessment-extreme-heading"
        >
          <h3 id="assessment-extreme-heading">
            最大风速计算<small>三种方法并行校核</small>
          </h3>
          <div className="ww-form-row ww-row-3">
            <div className="ww-field-block">
              <label
                className="ww-field-caption"
                htmlFor="assessment-basic-pressure"
              >
                风压法 · 基本风压
              </label>
              <div className="ww-inline-input-group">
                <span className="ww-unit-field">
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
                  <span aria-hidden="true">kN/m²</span>
                </span>{" "}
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
                  id="multiplier"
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
                  <div className="ww-auto-storm" aria-label="五日雷暴法状态">
                    1 h 自动计算 <small>自动</small>
                  </div>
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
        <footer>
          <div role="status" data-ready={canRun}>
            {canRun ? (
              "所有必填参数已就绪，可直接启动代表年分析"
            ) : (
              <>
                还差 {pending.length} 项必填{" "}
                {pending.map(([name, id]) => (
                  <button type="button" key={name} onClick={() => locate(id)}>
                    {name}
                  </button>
                ))}
              </>
            )}
          </div>
          <div className="ww-report-actions">
            {" "}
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
        </footer>{" "}
      </fieldset>
    </form>
  );
}
