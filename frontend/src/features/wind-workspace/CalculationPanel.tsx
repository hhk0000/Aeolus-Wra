import { analysisKey } from "./engineeringFlow";
import { useState, useRef, useEffect, useEffectEvent } from "react";
import { applySourceDefaults, useErrorFocus } from "./autoSetup";
import { api, means } from "./api";
import type { Channel, Run } from "./api";
import type { GalleryTarget } from "./ResultsWorkspace";
import type { SourceKind, WorkspaceViewProps } from "./model";
import { OUTPUTS, filesForTower } from "./model";

export function ChannelOptions({ channels }: { channels: Channel[] }) {
  return (
    <>
      <option value="">请选择通道</option>
      {channels.map((c) => (
        <option value={c.id} key={c.id}>
          {c.height}m · {c.name} {c.arm ? `· ${c.arm}` : ""}
        </option>
      ))}
    </>
  );
}

export default function CalculationPanel({
  state,
  onChange,
  onNotice,
  onOpenGallery,
}: WorkspaceViewProps & {
  onOpenGallery?: (target?: GalleryTarget) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const errorRef = useErrorFocus<HTMLParagraphElement>(error);
  const tower = state.towers.find((t) => t.id === state.activeTowerId)!;
  const config = state.analysis;
  const selected = (kind: SourceKind, id: string) =>
    (
      filesForTower(state, kind).find((f) => f.id === id && f.dataset) ??
      filesForTower(state, kind)
        .filter((f) => f.dataset)
        .at(-1)
    )?.dataset;
  const raw =
      state.scenario === "virtual"
        ? undefined
        : selected("raw", config.rawFileId),
    qc =
      state.scenario === "virtual"
        ? undefined
        : selected("qc", config.qcFileId),
    result = selected("result", config.resultFileId);
  function change<K extends keyof typeof config>(
    key: K,
    value: (typeof config)[K],
  ) {
    onChange((current) => ({
      ...current,
      analysis: { ...current.analysis, [key]: value },
      planSaved: false,
    }));
  }
  const drawer = useRef<HTMLDialogElement>(null);
  const key = analysisKey(state);
  const currentKey = state.analysisKeys?.[tower.id];
  const stale = !!state.analysisRuns[tower.id] && currentKey !== key;
  const auto = useEffectEvent(() => {
    if (
      (raw || qc || result) &&
      !busy &&
      (!state.analysisRuns[tower.id] || stale)
    )
      void run();
  });
  useEffect(() => {
    const id = window.setTimeout(() => auto(), 0);
    return () => window.clearTimeout(id);
  }, []);
  async function run() {
    setError("");
    setBusy(true);
    try {
      if (!raw && !qc && !result)
        throw new Error("请先拖入测风数据，导入完成后即可分析。");
      const mode = qc ? (tower.qcMode ?? state.qcPeriod) : "all";
      if (
        mode === "custom" &&
        (!tower.qcStart || !tower.qcEnd || tower.qcStart >= tower.qcEnd)
      )
        throw Error("请在代表年分析中设置有效的质控时段。");
      if (
        mode === "analysis" &&
        (!tower.analysisStart ||
          !tower.analysisEnd ||
          tower.analysisStart >= tower.analysisEnd)
      )
        throw Error("请先确认代表年起止时间。");
      const response = await api<Run>("/analysis", {
        tower_name: tower.name,
        raw_id: raw?.id,
        qc_id: qc?.id,
        result_id: result?.id,
        start: tower.analysisStart || undefined,
        end: tower.analysisEnd || undefined,
        observed_start: tower.observedStart || undefined,
        observed_end: tower.observedEnd || undefined,
        qc_period: mode,
        qc_start: mode === "custom" ? tower.qcStart : undefined,
        qc_end: mode === "custom" ? tower.qcEnd : undefined,
        density_method: config.densityMethod,
        temperature_channel: config.temperatureChannel || undefined,
        pressure_channel: config.pressureChannel || undefined,
        altitude_m:
          config.altitude === "" ? undefined : Number(config.altitude),
        manual_density:
          config.manualDensity === ""
            ? undefined
            : Number(config.manualDensity),
        shear_channels: config.shearChannels,
        direction_channel: config.directionChannel || undefined,
        sectors: config.sectors,
        calm_threshold: Number(config.calmThreshold),
      });
      onChange((current) => ({
        ...current,
        analysisRuns: { ...current.analysisRuns, [tower.id]: response },
        analysisKeys: { ...current.analysisKeys, [tower.id]: key },
        planSaved: true,
      }));
      const count = Object.values(response.outputs).filter(
        (o) => o.status === "ready",
      ).length;
      onNotice(
        `已生成 ${count} 组真实计算结果；缺少条件的项目已说明原因，可在图表中心查看。`,
      );
    } catch (e) {
      const message = (e as Error).message;
      setError(
        tower.qcMode === "custom" && message.includes("qc_period")
          ? "当前服务尚未支持自定义质控时段，请重启本地平台后重试。"
          : message,
      );
    } finally {
      setBusy(false);
    }
  }
  const latest = stale ? undefined : state.analysisRuns[tower.id];
  const readyOutputs = latest
    ? OUTPUTS.filter((o) => latest.outputs[o.id]?.status === "ready")
    : [];
  const monthlyChannels = (
    Array.isArray(latest?.outputs["monthly"]?.summary?.channels)
      ? latest.outputs["monthly"].summary?.channels
      : []
  ) as Record<string, unknown>[];
  const matching = monthlyChannels.filter(
    (c) => Number(c.height) === Number(tower.hubHeight),
  );
  const topChannel = matching.length === 1 ? matching[0] : undefined;
  const speeds = means(qc);
  const completeness = (latest?.outputs.completeness?.rows ?? []).filter(
    (row) =>
      speeds.some((c) => c.name === row.channel) &&
      typeof row.standard_completeness_percent === "number",
  );
  const densityVal = latest?.outputs["density"]?.summary?.density;
  const shearVal = latest?.outputs["shear"]?.summary?.alpha;
  return (
    <section className="ww-panel ww-calculation-panel">
      <div className="eng-line">
        <strong>
          {tower.name} · {[raw, qc, result].filter(Boolean).length} 类计算资料
        </strong>
        <button
          className="ww-button"
          disabled={busy}
          onClick={() => drawer.current?.showModal()}
        >
          {state.scenario === "virtual" && !config.manualDensity
            ? "补充空气密度"
            : "修改识别值"}
        </button>
      </div>
      <dialog ref={drawer} className="eng-drawer">
        <div className="eng-line">
          <strong>计算参数</strong>
          <button className="ww-button" onClick={() => drawer.current?.close()}>
            关闭
          </button>
        </div>{" "}
        <div className="ww-fields ww-fields-three">
          {(
            [
              ["raw", "rawFileId", "原始数据"],
              ["qc", "qcFileId", "质控数据"],
              ["result", "resultFileId", "结果数据"],
            ] as const
          )
            .filter(
              ([kind]) =>
                filesForTower(state, kind).filter((f) => f.dataset).length > 1,
            )
            .map(([kind, key, label]) => (
              <label key={kind}>
                {label}
                <select
                  value={config[key]}
                  onChange={(e) => {
                    const id = e.target.value;
                    onChange((current) => {
                      const candidates = current.files.filter(
                        (f) =>
                          f.kind === kind &&
                          f.towerId === current.activeTowerId &&
                          f.dataset,
                      );
                      const file = id
                        ? current.files.find(
                            (f) => f.id === id && f.kind === kind,
                          )
                        : candidates.at(-1);
                      if (!file?.dataset)
                        return {
                          ...current,
                          analysis: { ...current.analysis, [key]: id },
                          planSaved: false,
                        };
                      return applySourceDefaults(current, file);
                    });
                  }}
                >
                  <option value="">自动使用已导入文件</option>
                  {filesForTower(state, kind)
                    .filter((f) => f.dataset)
                    .map((f) => (
                      <option value={f.id} key={f.id}>
                        {f.file.name} · {f.dataset!.row_count.toLocaleString()}
                        条
                      </option>
                    ))}
                </select>
              </label>
            ))}
        </div>
        <details className="eng-settings" open={!qc}>
          <summary>
            空气密度 ·{" "}
            {!qc || config.densityMethod === "manual"
              ? "固定密度"
              : config.densityMethod === "altitude"
                ? "气温与海拔"
                : "实测温压"}
          </summary>{" "}
          <div className="ww-fields ww-fields-three">
            {qc && (
              <label>
                空气密度方法
                <select
                  value={config.densityMethod}
                  onChange={(e) => change("densityMethod", e.target.value)}
                >
                  <option value="measured">国标B2 · 实测温压均值</option>
                  <option value="altitude">国标B3 · 气温与海拔估算</option>
                  <option value="manual">人工确认固定密度（附来源）</option>
                </select>
              </label>
            )}
            {qc && config.densityMethod !== "manual" ? (
              <>
                <label>
                  质控气温通道
                  <select
                    value={config.temperatureChannel}
                    onChange={(e) =>
                      change("temperatureChannel", e.target.value)
                    }
                  >
                    <ChannelOptions channels={means(qc, "temperature")} />
                  </select>
                </label>
                {config.densityMethod === "measured" ? (
                  <label>
                    质控气压通道
                    <select
                      value={config.pressureChannel}
                      onChange={(e) =>
                        change("pressureChannel", e.target.value)
                      }
                    >
                      <ChannelOptions channels={means(qc, "pressure")} />
                    </select>
                  </label>
                ) : (
                  <label>
                    气温仪处海拔（m）
                    <input
                      type="number"
                      step="any"
                      value={config.altitude}
                      onChange={(e) => change("altitude", e.target.value)}
                      placeholder="塔基海拔 + 安装高度"
                    />
                  </label>
                )}
              </>
            ) : (
              <label>
                固定密度（kg/m³）
                <input
                  type="number"
                  min="0.1"
                  max="2"
                  step="any"
                  value={config.manualDensity}
                  onChange={(e) => {
                    const manualDensity = e.target.value;
                    onChange((prev) => ({
                      ...prev,
                      planSaved: false,
                      analysis: {
                        ...prev.analysis,
                        manualDensity,
                        densityMethod:
                          !qc && !manualDensity ? "measured" : "manual",
                      },
                    }));
                  }}
                  placeholder="请填写有来源的密度"
                />
              </label>
            )}
          </div>
        </details>
        {qc && (
          <details className="eng-settings">
            <summary>风切变 · 已选 {config.shearChannels.length} 层</summary>{" "}
            <fieldset className="ww-channel-checks">
              <legend>用于综合切变的实测质控风速层（至少两层、同支臂）</legend>
              {means(qc).map((c) => (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    checked={config.shearChannels.includes(c.id)}
                    onChange={(e) =>
                      change(
                        "shearChannels",
                        e.target.checked
                          ? [...config.shearChannels, c.id]
                          : config.shearChannels.filter((id) => id !== c.id),
                      )
                    }
                  />
                  <span>
                    {c.height}m · {c.name}
                    <small>{c.arm || "支臂未确认，请返回通道映射填写"}</small>
                  </span>
                </label>
              ))}
              {!means(qc).length && <p>选择质控文件后确认切变层。</p>}
            </fieldset>
          </details>
        )}
        <details className="eng-settings">
          <summary>风向与玫瑰图 · {config.sectors} 方位</summary>
          <div className="ww-fields ww-fields-three">
            {" "}
            <label>
              结果数据风向通道
              <select
                value={config.directionChannel}
                onChange={(e) => change("directionChannel", e.target.value)}
              >
                <ChannelOptions channels={means(result, "direction")} />
              </select>
            </label>
            <label>
              玫瑰图方位数
              <select
                value={config.sectors}
                onChange={(e) => change("sectors", Number(e.target.value))}
              >
                {[8, 12, 16, 36].map((n) => (
                  <option value={n} key={n}>
                    {n}
                    {n === 16 ? " · 国标16方位" : " · 自选图示"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              静风阈值（m/s）
              <select
                value={config.calmThreshold}
                onChange={(e) => change("calmThreshold", e.target.value)}
              >
                <option value="0.5">小于0.5单列静风（实现约定）</option>
                <option value="0">不单列，所有配对记录入扇区</option>
              </select>
            </label>
          </div>
        </details>
        <button
          className="ww-button primary"
          onClick={() => {
            drawer.current?.close();
            void run();
          }}
        >
          应用并计算
        </button>
      </dialog>
      {busy ? (
        <p role="status">正在统计当前塔数据…</p>
      ) : stale ? (
        <p role="status">计算条件已变化，请重新计算。</p>
      ) : !latest && !error ? (
        <p>导入测风资料后可计算。</p>
      ) : null}
      {error && (
        <p className="ww-error" role="alert" ref={errorRef} tabIndex={-1}>
          {error}
        </p>
      )}
      {latest && (
        <div
          className="ww-inline-feedback"
          role="region"
          aria-label="当前测风塔计算成果速览"
        >
          <div className="ww-inline-feedback-head">
            <div>
              <strong>基础统计</strong>
              <span>
                最近运行：{new Date(latest.created_at).toLocaleString()} ·{" "}
                {readyOutputs.length} 组成果可用
              </span>
            </div>
            {onOpenGallery && (
              <button
                type="button"
                className="ww-text-button"
                onClick={() =>
                  onOpenGallery({
                    filter: "all",
                    activeId:
                      readyOutputs.find((o) => o.kind === "result")?.id ??
                      readyOutputs[0]?.id,
                  })
                }
              >
                打开图表中心 →
              </button>
            )}
          </div>
          <div className="ww-inline-metrics">
            <div>
              <span>
                代表高度平均风速
                {topChannel?.height ? ` (${String(topChannel.height)}m)` : ""}
              </span>
              <strong>
                {typeof topChannel?.mean_speed === "number"
                  ? `${topChannel.mean_speed.toFixed(2)} m/s`
                  : "—"}
              </strong>
            </div>
            <div>
              <span>
                风功率密度
                {topChannel?.height ? ` (${String(topChannel.height)}m)` : ""}
              </span>
              <strong>
                {typeof topChannel?.power_density === "number"
                  ? `${topChannel.power_density.toFixed(1)} W/m²`
                  : "—"}
              </strong>
            </div>
            <div>
              <span>计算空气密度</span>
              <strong>
                {typeof densityVal === "number"
                  ? `${densityVal.toFixed(3)} kg/m³`
                  : "—"}
              </strong>
            </div>
            {qc && (
              <div>
                <span>综合风切变指数 α</span>
                <strong>
                  {typeof shearVal === "number" ? shearVal.toFixed(4) : "—"}
                </strong>
              </div>
            )}
          </div>
          {completeness.length > 0 && (
            <details>
              <summary>
                风速有效数据完整率 ·{" "}
                {Math.min(
                  ...completeness.map((r) =>
                    Number(r.standard_completeness_percent),
                  ),
                ).toFixed(2)}
                % –{" "}
                {Math.max(
                  ...completeness.map((r) =>
                    Number(r.standard_completeness_percent),
                  ),
                ).toFixed(2)}
                %
              </summary>
              {completeness.map((r, i) => (
                <div key={i} className="eng-line">
                  <span>{String(r.channel)}</span>
                  <strong>
                    {Number(r.standard_completeness_percent).toFixed(2)}%
                  </strong>
                </div>
              ))}
            </details>
          )}
          {Array.isArray(latest.outputs.turbulence?.summary?.channels) && (
            <div className="eng-table">
              <table>
                <thead>
                  <tr>
                    <th>实测风速通道</th>
                    <th>有效样本</th>
                    <th>平均湍流强度</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    latest.outputs.turbulence.summary.channels as Record<
                      string,
                      unknown
                    >[]
                  ).map((r, i) => (
                    <tr key={i}>
                      <td>{String(r.channel)}</td>
                      <td>{String(r.count ?? "—")}</td>
                      <td>
                        {typeof r.mean_ti === "number"
                          ? r.mean_ti.toFixed(3)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {Object.values(latest.outputs)
            .filter((o) => o.status === "unavailable")
            .map((o) => (
              <p key={o.title}>
                {o.title} · {o.reason || "待补资料"}
              </p>
            ))}
        </div>
      )}
      <div className="eng-line">
        <small>
          {latest
            ? "详细图表可在图表中心查阅。"
            : "计算仅使用当前塔已解析的文件。"}
        </small>
        <button
          className="ww-button"
          disabled={busy || (!raw && !qc && !result)}
          onClick={() => void run()}
        >
          {busy ? "正在计算…" : latest ? "重新计算" : "开始计算"}
        </button>
      </div>
    </section>
  );
}
