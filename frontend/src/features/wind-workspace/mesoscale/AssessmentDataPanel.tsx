import CurvePanel from "./CurvePanel";
import type { MesoscaleModel } from "./useMesoscale";
import { ENERGY } from "./assessmentModel";
type Props = Pick<
  MesoscaleModel,
  | "busy"
  | "change"
  | "energySettings"
  | "openWindTab"
  | "removeDialog"
  | "removeSource"
  | "setTab"
  | "source"
  | "state"
  | "upload"
  | "uploadEnergyKMZ"
  | "removeKMZ"
  | "hubDensityPreview"
>;
export default function AssessmentDataPanel({
  busy,
  change,
  energySettings,
  openWindTab,
  removeDialog,
  removeSource,
  setTab,
  source,
  state,
  upload,
  uploadEnergyKMZ,
  removeKMZ,
  hubDensityPreview,
}: Props) {
  return (
    <div className="ww-assessment-upload-section">
      <CurvePanel
        state={state}
        change={change}
        site={hubDensityPreview}
        importFile={upload}
        importKMZ={uploadEnergyKMZ}
        loading={busy}
      />
      <div className="ww-upload-card-meta" style={{ display: "grid", gap: 8 }}>
        {source && (
          <button
            className="ww-button"
            type="button"
            disabled={busy}
            onClick={() => removeDialog.current?.showModal()}
          >
            中尺度 · {source.name} · {source.height} m ·{" "}
            {source.interval_minutes} min · {source.first.slice(0, 10)} 至{" "}
            {source.last.slice(0, 10)} · 移除
          </button>
        )}
        {state.thunderstormSource && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              justifyContent: "space-between",
            }}
          >
            <span style={{ overflowWrap: "anywhere" }}>
              雷暴 · {state.thunderstormSource.name}
            </span>
            <button
              type="button"
              disabled={busy}
              className="ww-button"
              onClick={() =>
                change({
                  thunderstormSource: undefined,
                  thunderstormYear: undefined,
                  runId: undefined,
                })
              }
            >
              移除
            </button>
          </div>
        )}
        {state.energyKMZ && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              justifyContent: "space-between",
            }}
          >
            <span style={{ overflowWrap: "anywhere" }}>
              机位分组 · {state.energyKMZ.name} ·{" "}
              {state.energyKMZ.points.length} 点
            </span>
            <button
              type="button"
              disabled={busy}
              className="ww-button"
              onClick={() => void removeKMZ()}
            >
              移除
            </button>
          </div>
        )}
        {state.energy && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              justifyContent: "space-between",
            }}
          >
            <span style={{ overflowWrap: "anywhere" }}>
              发电量表 · {state.energy.name} ·{" "}
              {state.energy.turbines?.length ?? "—"} 台
            </span>
            <button
              type="button"
              disabled={busy}
              className="ww-button"
              onClick={() =>
                change({
                  energy: undefined,
                  energyMatch: undefined,
                  energySettings: {
                    ...energySettings,
                    groups: undefined,
                    model_overrides: undefined,
                  },
                })
              }
            >
              移除
            </button>
          </div>
        )}
      </div>
      {source?.coverage_error && (
        <p role="alert" className="ww-error">
          {source.coverage_error}
        </p>
      )}
      {busy && (
        <p className="ww-inline-note" role="status">
          正在读取资料…
        </p>
      )}

      {(source?.year || state.energy) && (
        <div className="ww-report-actions">
          {source?.year && (
            <button
              className="ww-button primary"
              type="button"
              onClick={() => openWindTab("long-term")}
            >
              进入风资源分析
            </button>
          )}
          {state.energy && (
            <button
              className="ww-button"
              type="button"
              onClick={() => setTab(ENERGY)}
            >
              查看发电量分析
            </button>
          )}
        </div>
      )}

      {source && (
        <dialog
          ref={removeDialog}
          className="modal ww-concurrent-task-dialog"
          aria-labelledby="assessment-remove-title"
        >
          <h2 id="assessment-remove-title">删除测风数据</h2>
          <p>从当前工作区移除「{source.name}」，并清空当前分析结果。</p>
          <div className="project-delete-actions">
            <button
              type="button"
              className="ww-button"
              autoFocus
              onClick={() => removeDialog.current?.close()}
            >
              取消
            </button>
            <button
              type="button"
              className="ww-button project-delete-confirm"
              onClick={removeSource}
            >
              确认删除
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
