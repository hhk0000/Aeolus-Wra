import { dateTimeInput } from "./autoSetup";
import type { GalleryTarget } from "./ResultsWorkspace";

import type { WorkspaceViewProps } from "./model";
import CalculationPanel from "./CalculationPanel";

export default function AnalysisSetup({
  state,
  onChange,
  onNotice,
  onOpenGallery,
}: WorkspaceViewProps & {
  onOpenGallery?: (target?: GalleryTarget) => void;
}) {
  const tower = state.towers.find((t) => t.id === state.activeTowerId)!;
  const mode = tower.qcMode ?? state.qcPeriod;
  function setQc(
    patch: Partial<Pick<typeof tower, "qcMode" | "qcStart" | "qcEnd">>,
  ) {
    onChange((prev) => ({
      ...prev,
      planSaved: false,
      towers: prev.towers.map((t) =>
        t.id === tower.id ? { ...t, ...patch } : t,
      ),
    }));
  }
  function changeAnalysis(
    key: "analysisStart" | "analysisEnd" | "hubHeight",
    value: string,
  ) {
    onChange((current) => ({
      ...current,
      towerOverrides: {
        ...current.towerOverrides,
        [tower.id]: { ...current.towerOverrides?.[tower.id], [key]: true },
      },
      towers: current.towers.map((t) =>
        t.id === tower.id ? { ...t, [key]: value } : t,
      ),
      planSaved: false,
    }));
  }
  return (
    <div className="ww-analysis-view">
      {state.activeTab === "period" ? (
        <>
          <section className="ww-panel ww-analysis-year">
            <small>
              {tower.analysisStart && tower.analysisEnd
                ? "请核实代表年和轮毂高度，最高风速层仅供参考。"
                : "请导入结果序列或补全代表年时段。"}
            </small>
            <div className="ww-fields ww-fields-three">
              <label>
                代表年起点
                <input
                  type="datetime-local"
                  value={dateTimeInput(tower.analysisStart)}
                  onChange={(e) =>
                    changeAnalysis("analysisStart", e.target.value)
                  }
                />
              </label>
              <label>
                代表年终点（不含）
                <input
                  type="datetime-local"
                  value={dateTimeInput(tower.analysisEnd)}
                  onChange={(e) =>
                    changeAnalysis("analysisEnd", e.target.value)
                  }
                />
              </label>
              <label>
                轮毂高度（m）
                <input
                  type="number"
                  min="1"
                  step="any"
                  placeholder="填写结果文件中的轮毂高度"
                  value={tower.hubHeight}
                  onChange={(e) => changeAnalysis("hubHeight", e.target.value)}
                />
              </label>
            </div>
            {tower.analysisStart &&
              tower.analysisEnd &&
              tower.analysisStart >= tower.analysisEnd && (
                <p className="ww-error" role="alert">
                  分析年终点必须晚于起点。
                </p>
              )}
            {state.scenario !== "virtual" &&
              state.files.some(
                (f) => f.towerId === tower.id && f.kind === "qc",
              ) && (
                <div className="eng-qc">
                  <strong>切变、湍流与空气密度</strong>
                  <div className="eng-line">
                    {(["all", "analysis", "custom"] as const).map((v, i) => (
                      <button
                        key={v}
                        className={"ww-button " + (mode === v ? "primary" : "")}
                        aria-pressed={mode === v}
                        onClick={() => setQc({ qcMode: v })}
                      >
                        {["全部有效时段", "与代表年相同", "自定义"][i]}
                      </button>
                    ))}
                  </div>
                  {mode === "custom" && (
                    <>
                      <div className="ww-fields ww-fields-two">
                        {(["qcStart", "qcEnd"] as const).map((k, i) => (
                          <label key={k}>
                            {i ? "质控终点（不含）" : "质控起点"}
                            <input
                              type="datetime-local"
                              value={tower[k] || ""}
                              onChange={(e) => setQc({ [k]: e.target.value })}
                            />
                          </label>
                        ))}
                      </div>
                      {(!tower.qcStart ||
                        !tower.qcEnd ||
                        tower.qcStart >= tower.qcEnd) && (
                        <small role="alert">请设置有效的质控起止时间。</small>
                      )}
                    </>
                  )}
                </div>
              )}
          </section>
        </>
      ) : (
        <>
          {" "}
          <CalculationPanel
            state={state}
            onChange={onChange}
            onNotice={onNotice}
            onOpenGallery={onOpenGallery}
          />
        </>
      )}
    </div>
  );
}
