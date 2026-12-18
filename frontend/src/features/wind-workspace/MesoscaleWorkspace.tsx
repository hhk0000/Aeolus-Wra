import { useState } from "react";
import {
  tabs,
  titles,
  windSubTabs,
  DATA,
  WIND,
  ENERGY,
} from "./mesoscale/assessmentModel";
import { useMesoscale, type MesoscaleProps } from "./mesoscale/useMesoscale";
import AssessmentDataPanel from "./mesoscale/AssessmentDataPanel";
import AssessmentWindPanel from "./mesoscale/AssessmentWindPanel";
import AssessmentLongTermPanel from "./mesoscale/AssessmentLongTermPanel";
import AssessmentEnergyPanel from "./mesoscale/AssessmentEnergyPanel";
import AssessmentChartPreview from "./mesoscale/AssessmentChartPreview";
import AssessmentReportPanel from "./mesoscale/AssessmentReportPanel";

export default function MesoscaleWorkspace({
  project,
  region,
  workspaceId,
  projectId,
  isArchived,
  page,
  onNavigate,
  onProjectChanged,
  onArchiveProject,
  viewHistory = false,
}: MesoscaleProps) {
  const model = useMesoscale({
    project,
    region,
    workspaceId,
    projectId,
    page,
    onNavigate,
    onProjectChanged,
    viewHistory,
  });
  const {
    canRun,
    combinedFactorNum,
    error,
    openWindTab,
    runOutdated,
    setError,
    setTab,
    source,
    state,
    tab,
    windSubTab,
    windowYears,
  } = model;
  const [windExpanded, setWindExpanded] = useState(true);
  const [chosen, setChosen] = useState(titles[0]);
  const [hoveredPoint, setHoveredPoint] = useState<{
    key: string;
    index: number | null;
  }>({ key: "", index: null });
  const [pinnedPoint, setPinnedPoint] = useState<{
    key: string;
    index: number | null;
  }>({ key: "", index: null });
  const errorNotice = error && (
    <p className="ww-error" role="alert">
      {error}
    </p>
  );

  if (page === 1)
    return (
      <div className="ww-workspace ww-assessment ww-page-enter">
        <div className="ww-workspace-board">
          <div className="ww-workspace-toolbar">
            <div
              className="ww-primary-tabs"
              role="tablist"
              aria-label="资源评估配置"
            >
              {tabs.map((title, index) => {
                const dotState =
                  index === DATA
                    ? source?.year
                      ? "done"
                      : "warn"
                    : index === WIND
                      ? state.runId && !runOutdated
                        ? "done"
                        : source?.year && !canRun
                          ? "warn"
                          : source?.year
                            ? "done"
                            : ""
                      : combinedFactorNum === undefined
                        ? "warn"
                        : state.energy
                          ? "done"
                          : "";
                if (index === WIND) {
                  const isWindActive = tab === WIND;
                  const repDot =
                    state.runId && !runOutdated
                      ? "done"
                      : source?.year && !canRun
                        ? "warn"
                        : "";
                  return (
                    <div key={title} className="ww-assessment-tree-group">
                      <button
                        type="button"
                        role="tab"
                        id={"assessment-tab-" + index}
                        aria-controls="assessment-panel"
                        aria-selected={isWindActive}
                        aria-expanded={windExpanded}
                        className={isWindActive ? "active" : ""}
                        onClick={() => {
                          if (isWindActive) {
                            setWindExpanded((open) => !open);
                          } else {
                            setWindExpanded(true);
                            setTab(WIND);
                          }
                          setError("");
                        }}
                      >
                        <span className="ww-assessment-tree-label">
                          <i
                            className="ww-assessment-tree-caret"
                            aria-hidden="true"
                          >
                            ▸
                          </i>
                          {index + 1}. {title}
                        </span>
                        {dotState && (
                          <i
                            className={`ww-step-dot ww-step-dot-${dotState}`}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                      <div
                        className="ww-assessment-tree-collapse"
                        data-expanded={windExpanded}
                        inert={!windExpanded}
                      >
                        <div
                          className="ww-assessment-tree-children"
                          role="group"
                          aria-label="风资源分析子目录"
                        >
                          {windSubTabs.map(([subId, label]) => {
                            const subActive =
                              isWindActive && windSubTab === subId;
                            return (
                              <button
                                key={subId}
                                type="button"
                                role="tab"
                                id={`assessment-wind-subtab-${subId}`}
                                aria-controls={`assessment-wind-subpanel-${subId}`}
                                aria-selected={subActive}
                                className={`ww-assessment-tree-item ${subActive ? "active" : ""}`}
                                onClick={() => openWindTab(subId)}
                              >
                                <span>{label}</span>
                                {subId === "long-term" && source?.year ? (
                                  <small className="ww-assessment-tree-meta">
                                    {windowYears} 年
                                  </small>
                                ) : subId === "representative" && repDot ? (
                                  <i
                                    className={`ww-step-dot ww-step-dot-${repDot}`}
                                    aria-hidden="true"
                                  />
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                }
                return (
                  <button
                    key={title}
                    type="button"
                    role="tab"
                    id={"assessment-tab-" + index}
                    aria-controls="assessment-panel"
                    aria-selected={tab === index}
                    className={tab === index ? "active" : ""}
                    onClick={() => {
                      setTab(index);
                      setError("");
                    }}
                  >
                    <span>
                      {index + 1}. {title}
                    </span>
                    {dotState && (
                      <i
                        className={`ww-step-dot ww-step-dot-${dotState}`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          <section
            id="assessment-panel"
            role="tabpanel"
            aria-labelledby={"assessment-tab-" + tab}
            className={`ww-panel${tab === WIND ? "" : " ww-panel-enter"}`}
            key={tab}
          >
            {tab === DATA && <AssessmentDataPanel {...model} />}
            {tab === WIND && (
              <>
                <div className="ww-assessment-section-header">
                  <span>2. 风资源分析</span>
                  <h2>
                    {windSubTab === "long-term"
                      ? "2.1 长期分析"
                      : "2.2 代表年分析"}
                  </h2>
                </div>
                <div
                  id="assessment-wind-subpanel-long-term"
                  role="tabpanel"
                  aria-labelledby="assessment-wind-subtab-long-term"
                  className={
                    windSubTab === "long-term" ? "ww-panel-enter" : undefined
                  }
                  hidden={windSubTab !== "long-term"}
                >
                  <AssessmentLongTermPanel {...model} />
                </div>
                <div
                  id="assessment-wind-subpanel-representative"
                  role="tabpanel"
                  aria-labelledby="assessment-wind-subtab-representative"
                  className={
                    windSubTab === "representative"
                      ? "ww-panel-enter"
                      : undefined
                  }
                  hidden={windSubTab !== "representative"}
                >
                  <AssessmentWindPanel {...model} onNavigate={onNavigate} />
                </div>
              </>
            )}
            {tab === ENERGY && <AssessmentEnergyPanel {...model} />}
            {errorNotice}
          </section>
        </div>
      </div>
    );

  if (page === 2)
    return (
      <AssessmentChartPreview
        {...model}
        {...{
          chosen,
          hoveredPoint,
          onNavigate,
          pinnedPoint,
          setChosen,
          setHoveredPoint,
          setPinnedPoint,
          viewHistory,
        }}
      />
    );
  return (
    <AssessmentReportPanel
      {...model}
      {...{ isArchived, onArchiveProject, onNavigate }}
    >
      {errorNotice}
    </AssessmentReportPanel>
  );
}
