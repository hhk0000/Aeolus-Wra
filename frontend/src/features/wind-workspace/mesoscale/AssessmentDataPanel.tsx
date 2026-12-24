import "./materials.css";
import { MaterialRow, Glyph } from "./MaterialRow";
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
        before={
          <>
            <MaterialRow
              icon="wind"
              title="中尺度"
              name={source?.name}
              meta={
                source
                  ? [
                      source.height + " m",
                      source.interval_minutes + " min",
                      source.first.slice(0, 10) +
                        " 至 " +
                        source.last.slice(0, 10),
                    ].join("  ·  ")
                  : "风速与风向时间序列 · TXT"
              }
              status={source?.coverage_error ? "需检查" : undefined}
              disabled={busy}
              remove={
                source ? () => removeDialog.current?.showModal() : undefined
              }
            />
            {state.thunderstormSource && (
              <MaterialRow
                icon="wind"
                title="雷暴资料"
                name={state.thunderstormSource.name}
                meta={state.thunderstormSource.height + " m · 1 h"}
                disabled={busy}
                remove={() =>
                  change({
                    thunderstormSource: undefined,
                    thunderstormYear: undefined,
                    runId: undefined,
                  })
                }
              />
            )}
            <MaterialRow
              icon="map"
              title="机位分组"
              name={state.energyKMZ?.name}
              meta={
                state.energyKMZ
                  ? state.energyKMZ.points.length + " 个点位 · KMZ / KML"
                  : "正选与备选机位 · KMZ / KML"
              }
              disabled={busy}
              remove={state.energyKMZ ? () => void removeKMZ() : undefined}
            />
          </>
        }
        after={
          <MaterialRow
            icon="energy"
            title="发电量表"
            name={state.energy?.name}
            meta={
              state.energy
                ? [
                    (state.energy.turbines?.length ?? "—") + " 台机位",
                    state.energy.models?.length
                      ? state.energy.models.length + " 种机型"
                      : "",
                    state.energy.coordinate_zone
                      ? "CGCS2000 第 " + state.energy.coordinate_zone + " 带"
                      : "",
                  ]
                    .filter(Boolean)
                    .join("  ·  ")
                : "逐台发电量 · XLSX / CSV / TSV"
            }
            disabled={busy}
            remove={
              state.energy
                ? () =>
                    change({
                      energy: undefined,
                      energyMatch: undefined,
                      energySettings: {
                        ...energySettings,
                        groups: undefined,
                        model_overrides: undefined,
                      },
                    })
                : undefined
            }
          />
        }
      />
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
        <div className="mat-actions">
          {source?.year && (
            <button
              className="ww-button primary"
              type="button"
              onClick={() => openWindTab("long-term")}
            >
              进入风资源分析 <Glyph name="arrow" />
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
