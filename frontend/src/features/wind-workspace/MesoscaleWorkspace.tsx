import { useState } from "react";
import {
  assessmentChartGroups,
  tabs,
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

const statusLabels = {
  done: "已完成",
  warn: "资料或参数待补充",
  idle: "尚未开始",
  ready: "参数已就绪，待运行分析",
  outdated: "结果已过期，需重新分析",
};

function StatusDot({ status }: { status: keyof typeof statusLabels }) {
  const label = statusLabels[status];
  return (
    <i
      className={`ww-step-dot ww-step-dot-${status}`}
      role="img"
      aria-label={label}
      title={label}
    />
  );
}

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
  } = model;
  const dataStatus = !source ? "idle" : source.year ? "done" : "warn";
  const representativeStatus = !source?.year
    ? "idle"
    : runOutdated
      ? "outdated"
      : state.runId
        ? "done"
        : canRun
          ? "ready"
          : "warn";
  const energyStatus = !state.energy
    ? "idle"
    : combinedFactorNum === undefined
      ? "warn"
      : "done";
  const [windExpanded, setWindExpanded] = useState(true);
  const [chosen, setChosen] = useState<string>(assessmentChartGroups[0].id);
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
      <div className="ww-workspace ww-assessment ww-assessment-config ww-page-enter">
        <div className="ww-workspace-board">
          <div className="ww-workspace-toolbar">
            <div
              className="ww-primary-tabs"
              role="tablist"
              aria-label="资源评估配置"
            >
              {tabs.map((title, index) => {
                if (index === WIND) {
                  const isWindActive = tab === WIND;
                  return (
                    <div key={title} className="ww-assessment-tree-group">
                      <button
                        type="button"
                        role="tab"
                        id={"assessment-tab-" + index}
                        aria-controls="assessment-panel"
                        aria-selected={isWindActive}
                        aria-expanded={windExpanded}
                        title={
                          statusLabels[
                            source?.year ? representativeStatus : dataStatus
                          ]
                        }
                        className={
                          isWindActive && !windExpanded ? "active" : ""
                        }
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
                          {index + 1}. {title}
                        </span>
                        <i
                          className="ww-assessment-tree-caret"
                          aria-hidden="true"
                        />
                        <StatusDot
                          status={
                            source?.year ? representativeStatus : dataStatus
                          }
                        />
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
                                title={
                                  statusLabels[
                                    subId === "long-term"
                                      ? dataStatus
                                      : representativeStatus
                                  ]
                                }
                                className={`ww-assessment-tree-item ${subActive ? "active" : ""}`}
                                onClick={() => openWindTab(subId)}
                              >
                                <span>{label}</span>
                                <StatusDot
                                  status={
                                    subId === "long-term"
                                      ? dataStatus
                                      : representativeStatus
                                  }
                                />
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
                    title={
                      statusLabels[index === DATA ? dataStatus : energyStatus]
                    }
                    className={tab === index ? "active" : ""}
                    onClick={() => {
                      setTab(index);
                      setError("");
                    }}
                  >
                    <span className="ww-assessment-tree-label">
                      {index + 1}. {title}
                    </span>
                    <StatusDot
                      status={index === DATA ? dataStatus : energyStatus}
                    />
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
