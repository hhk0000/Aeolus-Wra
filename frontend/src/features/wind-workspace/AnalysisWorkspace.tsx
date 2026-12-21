import { FeasibilityExtreme } from "./FeasibilityExtreme";
import { engineeringGroups, guidedSteps, projectPath } from "./engineeringFlow";
import { activateTower } from "./autoSetup";
import AnalysisSetup from "./AnalysisSetup";
import CorrelationSetup from "./CorrelationSetup";
import ConcurrentSetup from "./ConcurrentSetup";
import DataSources from "./DataSources";
import AlgorithmTools from "./AlgorithmTools";
import LongTermSetup from "./LongTermSetup";
import type { GalleryTarget } from "./ResultsWorkspace";
import EngineeringResults from "./EngineeringResults";

import type { WorkspaceTab, WorkspaceViewProps } from "./model";
import "./workspace.css";
import "./engineering.css";

interface Props extends WorkspaceViewProps {
  projectName: string;
  onReport: () => void;
  onOpenGallery: (target?: string | GalleryTarget) => void;
}

export default function AnalysisWorkspace(props: Props) {
  const { state, onChange, onOpenGallery } = props;
  const pathInfo = projectPath(state);
  const groups = engineeringGroups(state);
  const steps = groups.flatMap((g) => g.steps);
  const index = Math.max(
    0,
    steps.findIndex(
      (x) =>
        x.id ===
        (state.activeTab === "tools" || state.activeTab === "quality"
          ? "data"
          : state.activeTab === "review"
            ? "data"
            : state.activeTab === "delivery"
              ? "hub"
              : state.activeTab === "analysis"
                ? "period"
                : state.activeTab),
    ),
  );
  const current = steps[index];
  const path = guidedSteps(state);
  const order = steps.filter((s) => s.id === current.id || path.includes(s.id));
  const cursor = order.indexOf(current);
  const next = order[cursor + 1];
  const go = (id: WorkspaceTab) =>
    onChange((prev) => ({
      ...prev,
      activeTab: id === "analysis" ? "period" : id,
    }));
  const tower = state.towers.find((t) => t.id === state.activeTowerId)!;
  const run = state.analysisRuns[tower.id];
  const saved = state.feasibilityByTower?.[tower.id];
  return (
    <div className="ww-workspace ww-page-enter">
      <div className="ww-workspace-board eng-board">
        <div className="ww-workspace-toolbar">
          <nav className="ww-primary-tabs" aria-label="可研初设分析流程">
            {groups.map(({ title, steps: list }, i) => {
              const active = list.some((x) => x.id === current.id);
              return (
                <div key={title}>
                  <button
                    className={active ? "active" : ""}
                    aria-expanded={list.length > 1 ? active : undefined}
                    onClick={() => go(list[0].id)}
                  >
                    <span>0{i + 1}</span>
                    {title}
                  </button>
                  {active && list.length > 1 && (
                    <div className="eng-sub">
                      {list.map((x, j) => (
                        <button
                          key={x.id}
                          aria-current={
                            x.id === current.id ? "step" : undefined
                          }
                          onClick={() => go(x.id)}
                        >
                          {i + 1}.{j + 1} {x.title}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>
        <div className="eng-main">
          {current.id !== "data" &&
            current.id !== "concurrent" &&
            state.towers.length > 1 && (
              <div className="ww-active-tower">
                <label>
                  {pathInfo.virtual ? "当前虚拟点" : "当前测风塔"}
                  <select
                    aria-label="分析测风塔"
                    value={state.activeTowerId}
                    onChange={(e) =>
                      onChange((current) =>
                        activateTower(current, e.target.value),
                      )
                    }
                  >
                    {state.towers.map((tower) => (
                      <option key={tower.id} value={tower.id}>
                        {tower.name || "未命名测风塔"}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="ww-text-button"
                  onClick={() =>
                    onChange((current) => ({ ...current, activeTab: "data" }))
                  }
                >
                  管理数据资料 →
                </button>
              </div>
            )}
          <DataSources {...props} visible={current.id === "data"} />
          {current.id === "extreme" && (
            <>
              <FeasibilityExtreme
                key={JSON.stringify([tower.id, run?.id])}
                tower={tower.name}
                height={tower.hubHeight}
                density={run?.outputs.density?.summary?.density}
                saved={saved?.runId === run?.id ? saved : undefined}
                save={(record) =>
                  onChange((prev) => ({
                    ...prev,
                    feasibilityByTower: {
                      ...prev.feasibilityByTower,
                      [tower.id]: { ...record, runId: run?.id },
                    },
                  }))
                }
                open={() =>
                  onOpenGallery({
                    filter: "all",
                    activeId: "feasibility-extreme",
                  })
                }
              />
              <AlgorithmTools key={tower.id + current.id} {...props} />
            </>
          )}
          {current.id === "hub" && <EngineeringResults {...props} go={go} />}
          {current.id === "period" && (
            <AnalysisSetup key={tower.id + current.id} {...props} />
          )}
          {current.id === "correlation" && <CorrelationSetup {...props} />}
          {current.id === "concurrent" && (
            <ConcurrentSetup
              key={tower.id}
              {...props}
              onViewResult={onOpenGallery}
            />
          )}
          {current.id === "long-term" &&
            (state.useStation ? (
              <section className="ww-panel">
                <label>
                  气象站名称、资料时段与订正依据（人工复核）
                  <textarea
                    className="eng-station"
                    value={state.stationBasis ?? ""}
                    onChange={(e) => {
                      const stationBasis = e.target.value;
                      onChange((prev) => ({
                        ...prev,
                        stationBasis,
                        planSaved: false,
                      }));
                    }}
                  />
                </label>
                <small>记录外部订正依据，订正序列请作为结果数据导入。</small>
              </section>
            ) : (
              <LongTermSetup key={tower.id} {...props} />
            ))}

          <div className="eng-line">
            <button
              className="ww-button"
              disabled={!cursor}
              onClick={() => go(order[cursor - 1].id)}
            >
              上一步
            </button>
            {next ? (
              <button className="ww-button primary" onClick={() => go(next.id)}>
                下一步 · {next.title} →
              </button>
            ) : (
              <button className="ww-button primary" onClick={props.onReport}>
                进入报告大纲 →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
