import {
  applySourceDefaults,
  nextAnniversary,
  useErrorFocus,
} from "./autoSetup";
import { referenceKey } from "./engineeringFlow";
import { useEffect, useEffectEvent, useState } from "react";
import { filesForTower, longTermErrors } from "./model";
import type { WorkspaceViewProps } from "./model";
import type { GalleryTarget } from "./ResultsWorkspace";
import { api, means } from "./api";
import type { Run } from "./api";
import { ChannelOptions } from "./CalculationPanel";

export default function LongTermSetup({
  state,
  onChange,
  onNotice,
  onOpenGallery,
}: WorkspaceViewProps & {
  onOpenGallery?: (target?: GalleryTarget) => void;
}) {
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [apiError, setApiError] = useState("");
  const tower = state.towers.find((t) => t.id === state.activeTowerId)!;
  const references = filesForTower(state, "reference");
  const reference = references.find(
    (f) => f.id === state.longTerm.fileId,
  )?.dataset;
  const heights = [...new Set(means(reference).map((c) => c.height))];
  const directions = means(reference, "direction");
  const settings = {
    ...state.longTerm,
    windows:
      !state.longTerm.windowEdited &&
      /^30[,，]\s*20[,，]\s*10$/.test(state.longTerm.windows)
        ? "20"
        : state.longTerm.windows,
    height: heights.length === 1 ? String(heights[0]) : state.longTerm.height,
    directionChannel:
      directions.length === 1
        ? directions[0].id
        : directions.some((c) => c.id === state.longTerm.directionChannel)
          ? state.longTerm.directionChannel
          : "",
    directionPeriod: "baseline" as const,
  };
  function update(p: Partial<typeof settings>) {
    onChange((prev) => ({
      ...prev,
      planSaved: false,
      longTerm: { ...settings, ...p },
    }));
  }
  const years = [
    ...new Set(
      settings.windows
        .split(/[,，\s]+/)
        .filter(Boolean)
        .map(Number),
    ),
  ];
  const errors = longTermErrors({ ...state, longTerm: settings });
  if (years.length > 6) errors.push("最多选择 6 个长期窗口。");
  const errorsRef = useErrorFocus<HTMLUListElement>(
    showErrors && errors.length ? errors.join("；") : "",
  );
  const apiErrorRef = useErrorFocus<HTMLParagraphElement>(apiError);
  const span =
    new Date(tower.analysisEnd).getTime() -
    new Date(tower.analysisStart).getTime();
  const referenceEnd =
    tower.analysisStart && span >= 365 * 86400000
      ? nextAnniversary(tower.analysisStart)
      : tower.analysisEnd;
  const expectedKey = referenceKey({ ...state, longTerm: settings });
  const fresh =
    state.referenceKeys?.[tower.id] === expectedKey &&
    state.longTermRuns[tower.id];
  async function run() {
    setShowErrors(true);
    if (errors.length) return;
    setApiError("");
    setBusy(true);
    try {
      const result = filesForTower(state, "result").find(
        (f) => f.id === state.analysis.resultFileId,
      )?.dataset;
      if (!reference || !result)
        throw new Error("请先导入中尺度与结果数据，文件将自动关联。");
      const channels = means(reference).filter(
        (c) => c.height === Number(settings.height),
      );
      if (channels.length !== 1)
        throw new Error("参考高度的风速通道未唯一匹配，请核对映射。");
      const response = await api<Run>("/long-term", {
        tower_name: tower.name,
        reference_id: reference.id,
        result_id: result.id,
        speed_channel: channels[0].id,
        direction_channel: settings.directionChannel || undefined,
        start: tower.analysisStart,
        end: referenceEnd,
        timezone: tower.timezone || state.longTerm.timezone || undefined,
        windows: years,
        direction_period: settings.directionPeriod,
      });
      onChange((current) => ({
        ...current,
        longTerm:
          current.longTerm === state.longTerm ? settings : current.longTerm,
        referenceKeys: { ...current.referenceKeys, [tower.id]: expectedKey },
        longTermRuns: { ...current.longTermRuns, [tower.id]: response },
        planSaved: true,
      }));
      onNotice(
        "周年序列、同期黄柱与中尺度均值已计算；不足完整年数的均值线已停止绘制。",
      );
    } catch (e) {
      setApiError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const auto = useEffectEvent(() => {
    if (
      !fresh &&
      !busy &&
      !errors.length &&
      reference &&
      state.analysis.resultFileId
    )
      void run();
  });
  useEffect(() => {
    const id = window.setTimeout(() => auto(), 0);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div>
      <section className="ww-panel">
        <div className="ww-fields ww-fields-two">
          {" "}
          <label className="ww-wide">
            中尺度文件
            <select
              value={state.longTerm.fileId}
              onChange={(e) =>
                onChange((current) => {
                  const file = current.files.find(
                    (f) => f.id === e.target.value,
                  );
                  return file ? applySourceDefaults(current, file) : current;
                })
              }
            >
              <option value="">选择已添加的中尺度数据</option>
              {references.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.file.name}
                </option>
              ))}
            </select>
          </label>
          {heights.length > 1 && (
            <label>
              中尺度风速高度
              <select
                value={settings.height}
                onChange={(e) => update({ height: e.target.value })}
              >
                {heights.map((h) => (
                  <option key={h} value={h}>
                    {h} m
                  </option>
                ))}
              </select>
            </label>
          )}
          {directions.length > 1 && (
            <label>
              参考风向通道
              <select
                value={settings.directionChannel}
                onChange={(e) => update({ directionChannel: e.target.value })}
              >
                <ChannelOptions channels={directions} />
              </select>
            </label>
          )}
          <label>
            长期统计窗口（年）
            <input
              value={settings.windows}
              placeholder="例如 20 或 20, 10"
              onChange={(e) =>
                update({ windows: e.target.value, windowEdited: true })
              }
            />
          </label>
          <div>
            <small>同期参考时段（终点不含）</small>
            <p>
              {tower.analysisStart?.replace("T", " ") || "待确认"} 至{" "}
              {referenceEnd?.replace("T", " ") || "待确认"}
            </p>
          </div>
        </div>
        <small>
          {directions.length
            ? "累计风向与长期均值使用相同窗口。"
            : "未识别到风向，仅统计风速。"}{" "}
          多个年数用逗号分隔。
        </small>
      </section>
      {showErrors && errors.length > 0 && (
        <ul
          className="ww-error-list"
          role="alert"
          ref={errorsRef}
          tabIndex={-1}
        >
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
      {apiError && (
        <p className="ww-error" role="alert" ref={apiErrorRef} tabIndex={-1}>
          {apiError}
        </p>
      )}
      {!busy && !showErrors && errors.length > 0 && (
        <p role="status">{errors[0]}</p>
      )}
      {state.longTermRuns[tower.id] && !fresh && !busy && (
        <small>长期配置已变化，需要重新计算。</small>
      )}
      {fresh &&
        (() => {
          const latest = state.longTermRuns[tower.id];
          const annual = latest.outputs["reference-years"];
          const rows = (annual?.rows ?? []) as Record<string, unknown>[];
          const concurrentRow = rows.find((r) => r.concurrent === true);
          const concurrentSpeed =
            typeof concurrentRow?.mean_speed === "number"
              ? concurrentRow.mean_speed
              : undefined;
          const windowMeans = (
            Array.isArray(annual?.summary?.means) ? annual.summary?.means : []
          ) as { years: number; mean_speed: number | null }[];
          const baselineWindow = windowMeans.find(
            (m) => typeof m.mean_speed === "number" && m.mean_speed > 0,
          );
          const deviation =
            concurrentSpeed !== undefined &&
            concurrentRow?.complete === true &&
            typeof baselineWindow?.mean_speed === "number"
              ? ((concurrentSpeed - baselineWindow.mean_speed) /
                  baselineWindow.mean_speed) *
                100
              : undefined;
          const windYearClass =
            deviation === undefined
              ? "—"
              : Math.abs(deviation) <= 2
                ? `平风年 (${deviation >= 0 ? "+" : ""}${deviation.toFixed(2)}%)`
                : deviation > 2
                  ? `大风年 (+${deviation.toFixed(2)}%)`
                  : `小风年 (${deviation.toFixed(2)}%)`;
          const roseReady =
            latest.outputs["reference-rose"]?.status === "ready";
          return (
            <div
              className="ww-inline-feedback"
              role="region"
              aria-label="长期参考计算成果速览"
            >
              <div className="ww-inline-feedback-head">
                <div>
                  <strong>长期参考与同期风况成果已就绪</strong>
                  <span>
                    最近运行：{new Date(latest.created_at).toLocaleString()} ·
                    运行标识 {latest.id.slice(0, 10)}
                  </span>
                </div>
                {onOpenGallery && (
                  <button
                    type="button"
                    className="ww-text-button"
                    onClick={() =>
                      onOpenGallery({
                        filter: "reference",
                        activeId: "reference-years",
                      })
                    }
                  >
                    打开长期年际图 →
                  </button>
                )}
              </div>
              <div className="ww-inline-metrics">
                <div>
                  <span>测风同期中尺度风速</span>
                  <strong>
                    {concurrentSpeed !== undefined
                      ? `${concurrentSpeed.toFixed(2)} m/s`
                      : "—"}
                  </strong>
                </div>
                <div>
                  <span>
                    长期基准均值
                    {baselineWindow ? ` (${baselineWindow.years}年)` : ""}
                  </span>
                  <strong>
                    {typeof baselineWindow?.mean_speed === "number"
                      ? `${baselineWindow.mean_speed.toFixed(2)} m/s`
                      : "—"}
                  </strong>
                </div>
                <div>
                  <span>测风年风年判定</span>
                  <strong>{windYearClass}</strong>
                </div>
                <div>
                  <span>已统计周年序列</span>
                  <strong>{rows.length} 个分析年</strong>
                </div>
              </div>
              <div
                className="eng-months"
                aria-label="完整周年平均风速（米每秒）"
              >
                {rows.map((r, i) => {
                  const value =
                    r.complete && typeof r.mean_speed === "number"
                      ? r.mean_speed
                      : undefined;
                  return (
                    <div key={i} title={String(r.period)}>
                      <span>{value?.toFixed(2) ?? "—"}</span>
                      <i
                        style={{
                          height: value
                            ? (100 * value) /
                              Math.max(
                                1,
                                ...rows.map((x) => Number(x.mean_speed) || 0),
                              )
                            : 0,
                        }}
                      />
                      <small>{String(r.period).slice(0, 4)}</small>
                    </div>
                  );
                })}
              </div>
              <small>按周年起始年标注，缺测周年不绘柱。</small>
              {roseReady && onOpenGallery && (
                <button
                  className="ww-text-button"
                  onClick={() =>
                    onOpenGallery({
                      filter: "reference",
                      activeId: "reference-rose",
                    })
                  }
                >
                  查看累计风向 ↗
                </button>
              )}
            </div>
          );
        })()}
      <div className="ww-save-bar">
        <p>配置同时用于长期年际柱图、均值线和累计风向图。</p>
        <div className="ww-save-actions">
          {onOpenGallery && (
            <button
              type="button"
              className="ww-button"
              disabled={!fresh}
              onClick={() =>
                onOpenGallery({
                  filter: "reference",
                  activeId: "reference-years",
                })
              }
            >
              查看长期参考图表 →
            </button>
          )}
          <button
            className="primary"
            disabled={busy}
            onClick={() => void run()}
          >
            {busy ? (
              <span className="ww-busy-label">正在统计周年与长期窗口…</span>
            ) : (
              "执行长期参考分析 →"
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
