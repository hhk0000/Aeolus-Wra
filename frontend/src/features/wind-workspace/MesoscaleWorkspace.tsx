import { useState } from "react";
import {
  tabs,
  titles,
  DATA,
  LONG_TERM,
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
    runOutdated,
    setError,
    setTab,
    source,
    state,
    tab,
  } = model;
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
      <div className="ww-workspace ww-assessment">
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
                          : ""
                      : index === LONG_TERM
                        ? source?.year
                          ? "done"
                          : ""
                        : combinedFactorNum === undefined
                          ? "warn"
                          : state.energy
                            ? "done"
                            : "";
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
            className="ww-panel"
          >
            {tab === DATA && <AssessmentDataPanel {...model} />}
            {tab === WIND && (
              <AssessmentWindPanel {...model} onNavigate={onNavigate} />
            )}
            {tab === LONG_TERM && <AssessmentLongTermPanel {...model} />}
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
