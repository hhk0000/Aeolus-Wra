import type { MesoscaleModel } from "./useMesoscale";
import { ENERGY, LONG_TERM } from "./assessmentModel";
type Props = Pick<
  MesoscaleModel,
  | "busy"
  | "change"
  | "energySettings"
  | "removeDialog"
  | "removeSource"
  | "setTab"
  | "source"
  | "state"
  | "upload"
  | "uploadEnergyKMZ"
>;
export default function AssessmentDataPanel({
  busy,
  change,
  energySettings,
  removeDialog,
  removeSource,
  setTab,
  source,
  state,
  upload,
  uploadEnergyKMZ,
}: Props) {
  return (
    <div className="ww-assessment-upload-section">
      <div className="ww-assessment-upload-grid">
        <div
          className={`ww-dropzone ${source ? "is-loaded" : ""}`}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];
            void upload(file, "source");
          }}
        >
          <label className="ww-dropzone-trigger">
            <input
              type="file"
              accept=".txt"
              disabled={busy}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                void upload(file, "source");
              }}
            />
            {source ? (
              <div className="ww-upload-card-meta">
                <div>
                  <strong>{source.name}</strong>
                  <div className="ww-file-tags">
                    <span className="ww-file-tag">{source.height} m</span>
                    <span className="ww-file-tag">
                      {source.interval_minutes === 10 ? "10 min" : "1 h"}
                    </span>
                    <span className="ww-file-tag">
                      {source.first.slice(0, 10)} 至 {source.last.slice(0, 10)}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="ww-dropzone-empty">
                <span className="ww-dropzone-badge">测风数据</span>
                <strong>拖拽或点击上传中尺度 TXT</strong>
              </div>
            )}
          </label>
          {source && (
            <div className="ww-dropzone-actions">
              <span className="ww-dropzone-hint">点击上方区域可替换文件</span>
              <button
                type="button"
                className="ww-button project-delete-confirm"
                disabled={busy}
                onClick={() => removeDialog.current?.showModal()}
              >
                删除
              </button>
            </div>
          )}
          {source?.coverage_error && (
            <p className="ww-error" role="alert">
              {source.coverage_error}
            </p>
          )}
        </div>
        <div
          className={`ww-dropzone ${state.energy ? "is-loaded" : ""}`}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];
            void upload(file, "energy");
          }}
        >
          <label className="ww-dropzone-trigger">
            <input
              type="file"
              accept=".xlsx,.csv,.tsv,.txt"
              disabled={busy}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                void upload(file, "energy");
              }}
            />
            {state.energy ? (
              <div className="ww-upload-card-meta">
                <div>
                  <strong>{state.energy.name}</strong>
                  <div className="ww-file-tags">
                    {state.energy.source && (
                      <span className="ww-file-tag">
                        {state.energy.source === "wt"
                          ? "WT"
                          : state.energy.source === "greenwich"
                            ? "格林威治"
                            : "兼容表"}
                      </span>
                    )}
                    {state.energy.turbines && (
                      <span className="ww-file-tag">
                        {state.energy.turbines.length} 台机位
                      </span>
                    )}
                    {state.energy.coordinate_system === "CGCS2000_3deg" &&
                      state.energy.coordinate_zone != null && (
                        <span className="ww-file-tag">
                          CGCS2000 第 {state.energy.coordinate_zone} 带
                        </span>
                      )}
                    {!state.energy.turbines && (
                      <span className="ww-file-tag">正在同步坐标…</span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="ww-dropzone-empty">
                <span className="ww-dropzone-badge">发电量计算表（选填）</span>
                <strong>拖拽或点击上传 XLSX / CSV / TSV</strong>
                <small>支持 WT、格林威治及兼容格式逐台发电量表</small>
              </div>
            )}
          </label>
          {state.energy && (
            <div className="ww-dropzone-actions">
              <span className="ww-dropzone-hint">点击上方区域可替换文件</span>
              <button
                type="button"
                className="ww-button"
                disabled={busy}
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
        <div
          className={`ww-dropzone ${state.energyKMZ ? "is-loaded" : ""}`}
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            const file = event.dataTransfer.files?.[0];
            void uploadEnergyKMZ(file);
          }}
        >
          <label className="ww-dropzone-trigger">
            <input
              type="file"
              accept=".kmz,.kml"
              disabled={busy}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                void uploadEnergyKMZ(file);
              }}
            />
            {state.energyKMZ ? (
              <div className="ww-upload-card-meta">
                <div>
                  <strong>{state.energyKMZ.name}</strong>
                  <div className="ww-file-tags">
                    {state.energyMatch ? (
                      <>
                        <span className="ww-file-tag">
                          正选{" "}
                          {
                            Object.values(state.energyMatch.statuses).filter(
                              (s) => s === "primary",
                            ).length
                          }{" "}
                          · 备选{" "}
                          {
                            Object.values(state.energyMatch.statuses).filter(
                              (s) => s === "backup",
                            ).length
                          }
                        </span>
                        {(state.energyMatch.unmatched_ids.length > 0 ||
                          state.energyMatch.missing_points.length > 0) && (
                          <span className="ww-file-tag is-warn">
                            待核对{" "}
                            {state.energyMatch.unmatched_ids.length +
                              state.energyMatch.missing_points.length}{" "}
                            项
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="ww-file-tag">
                        已读取 {state.energyKMZ.points.length} 个点位 ·
                        补传发电量表后自动匹配
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="ww-dropzone-empty">
                <span className="ww-dropzone-badge">机位正备选（选填）</span>
                <strong>拖拽或点击上传 KMZ / KML</strong>
                <small>自动识别正选、备选分组并与发电量表匹配</small>
              </div>
            )}
          </label>
          {state.energyKMZ && (
            <div className="ww-dropzone-actions">
              <span className="ww-dropzone-hint">点击上方区域可替换文件</span>
              <button
                type="button"
                className="ww-button"
                disabled={busy}
                onClick={() =>
                  change({
                    energyKMZ: undefined,
                    energyMatch: undefined,
                    energySettings: {
                      ...energySettings,
                      groups: undefined,
                    },
                  })
                }
              >
                移除
              </button>
            </div>
          )}
        </div>
      </div>

      {busy && (
        <p className="ww-inline-note" role="status">
          正在读取资料…
        </p>
      )}

      {(source?.year || state.energy || state.energyKMZ) && (
        <div className="ww-report-actions">
          {source?.year && (
            <button
              className="ww-button primary"
              type="button"
              onClick={() => setTab(LONG_TERM)}
            >
              进入长期分析
            </button>
          )}
          {(state.energy || state.energyKMZ) && (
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
