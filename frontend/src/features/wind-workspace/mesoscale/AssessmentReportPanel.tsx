import { useState } from "react";
import { ExportPalette } from "../../../app/ChartPalette";
import type { MesoscaleModel } from "./useMesoscale";
import type { ReactNode } from "react";
type Props = Pick<
  MesoscaleModel,
  | "analysisEnd"
  | "analysisStart"
  | "analysisYear"
  | "busy"
  | "combinedFactorNum"
  | "combinedFactorText"
  | "download"
  | "hubDensityPreview"
  | "hubHeight"
  | "isArchived"
  | "onArchiveProject"
  | "onNavigate"
  | "openWindTab"
  | "rollingWindow"
  | "runOutdated"
  | "runVersion"
  | "savedNotice"
  | "source"
  | "state"
  | "template"
  | "templateUrl"
  | "yearLabel"
> & { children?: ReactNode };
export default function AssessmentReportPanel({
  analysisEnd,
  analysisStart,
  analysisYear,
  busy,
  combinedFactorNum,
  combinedFactorText,
  download,
  hubDensityPreview,
  hubHeight,
  isArchived,
  onArchiveProject,
  onNavigate,
  openWindTab,
  rollingWindow,
  runOutdated,
  runVersion,
  savedNotice,
  source,
  state,
  template,
  templateUrl,
  yearLabel,
  children,
}: Props) {
  const [classic, setClassic] = useState(false);
  return (
    <section className="ww-panel ww-assessment ww-assessment-export-card ww-page-enter">
      <div className="ww-assessment-export-header">
        <div>
          <h2>风资源评估报告</h2>
          {template && (
            <p className="ww-inline-note">
              内置模板：{template.title} · v{template.version}
            </p>
          )}
        </div>
        {templateUrl && (
          <a className="ww-button" href={templateUrl + "/source"}>
            下载内置模板
          </a>
        )}
      </div>

      {source?.year && (
        <div className="ww-assessment-export-meta">
          <div>
            <span>测风数据</span>
            <strong>{source.name}</strong>
          </div>
          <div>
            <span>分析期</span>
            <strong>
              {rollingWindow && analysisYear !== undefined
                ? yearLabel(analysisYear)
                : analysisStart === analysisEnd
                  ? `${analysisStart} 年`
                  : `${analysisStart}–${analysisEnd} 年`}
            </strong>
          </div>
          <div>
            <span>轮毂高度 / 空气密度</span>
            <strong>
              {hubHeight ?? source.height} m ·{" "}
              {hubDensityPreview !== undefined
                ? `${hubDensityPreview.toFixed(3)} kg/m³`
                : "—"}
            </strong>
          </div>
          <div>
            <span>综合折减系数</span>
            <strong>{combinedFactorText}%</strong>
          </div>
        </div>
      )}

      {runOutdated ? (
        <div className="ww-recalc-banner" role="status">
          当前成果由旧版计算生成（v{runVersion ?? 0}
          ），请返回「风资源分析」重新计算后再导出。
        </div>
      ) : !state.runId && state.hasAnalyzed ? (
        <div className="ww-recalc-banner" role="status">
          分析配置已修改，当前成果已失效，请重新运行风资源分析后再生成报告。
        </div>
      ) : !state.runId ? (
        <p className="ww-inline-note">
          请先在「风资源分析」完成配置并运行分析。
        </p>
      ) : null}
      {combinedFactorNum === undefined && (
        <p className="ww-inline-note ww-inline-warn" role="status">
          请在「发电量分析」检查折减系数后再导出。
        </p>
      )}
      <ExportPalette classic={classic} change={setClassic} />
      <div className="ww-report-actions">
        <button
          className="ww-button primary"
          type="button"
          disabled={
            !templateUrl ||
            !state.runId ||
            runOutdated ||
            busy ||
            combinedFactorNum === undefined
          }
          onClick={() => void download(classic)}
        >
          {busy ? (
            <span className="ww-busy-label">正在生成报告…</span>
          ) : (
            "生成 Word 评估报告"
          )}
        </button>
        {savedNotice && (
          <span className="ww-inline-note" role="status">
            {savedNotice}
          </span>
        )}
        {savedNotice && !isArchived && onArchiveProject && (
          <button
            className="ww-button"
            type="button"
            onClick={onArchiveProject}
          >
            归档项目
          </button>
        )}
        <button
          className={
            runOutdated || (!state.runId && state.hasAnalyzed)
              ? "ww-button primary"
              : "ww-button"
          }
          type="button"
          onClick={() => {
            openWindTab("representative");
            onNavigate(1);
          }}
        >
          {runOutdated || (!state.runId && state.hasAnalyzed)
            ? "返回重新分析"
            : "调整分析配置"}
        </button>
      </div>
      {children}
    </section>
  );
}
