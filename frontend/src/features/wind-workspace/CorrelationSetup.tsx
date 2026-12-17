import { useState } from "react";
import { api, means, type Run } from "./api";
import { localInput } from "./autoSetup";
import {
  sourceLabel,
  correlationErrors,
  heightPairs,
  type CorrelationDraft,
  type SpeedPair,
  type WorkspaceViewProps,
} from "./model";
import type { GalleryTarget } from "./ResultsWorkspace";

export default function CorrelationSetup({
  state,
  onChange,
  onNotice,
  onOpenGallery,
}: WorkspaceViewProps & { onOpenGallery?: (target?: GalleryTarget) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const d = state.correlation;
  const all = state.files.filter((f) => f.dataset);
  const speed = all.filter((f) => means(f.dataset).length);
  const targets = speed
    .filter((f) => f.towerId === state.activeTowerId && f.kind !== "reference")
    .sort((a, b) => Number(b.kind === "qc") - Number(a.kind === "qc"));
  const dirs = all.filter((f) => means(f.dataset, "direction").length);
  const left = targets.find((f) => f.id === d.leftFileId) ?? targets[0];
  const same = d.mode === "same-tower";
  const others = speed.filter((f) =>
    d.mode === "reference"
      ? f.kind === "reference"
      : f.kind !== "reference" && f.towerId !== left?.towerId,
  );
  const right = same
    ? left
    : (others.find((f) => f.id === d.rightFileId) ?? others[0]);
  const ys = means(left?.dataset).sort((a, b) => b.height - a.height);
  const xs = means(right?.dataset).sort((a, b) => b.height - a.height);
  const zone =
    state.towers.find((t) => t.id === left?.towerId)?.timezone ||
    left?.dataset?.options.timezone ||
    "UTC";
  const startAt = Math.max(
    ...[left, right].map((f) => Date.parse(f?.dataset?.start ?? "")),
  );
  const endAt = Math.min(
    ...[left, right].map((f) => Date.parse(f?.dataset?.end_exclusive ?? "")),
  );
  const overlap = startAt < endAt;
  const date = (n: number) =>
    overlap ? localInput(new Date(n).toISOString(), zone) : "";
  const matching =
    d.leftFileId === left?.id && (same || d.rightFileId === right?.id);
  const start = matching && d.start ? d.start : date(startAt);
  const end = matching && d.end ? d.end : date(endAt);
  const file =
    dirs.find((f) => f.id === left?.id) ??
    (same ? undefined : dirs.find((f) => f.towerId === left?.towerId));
  const direction = means(file?.dataset, "direction").sort(
    (a, b) => b.height - a.height,
  )[0];
  const base = {
    directionFile: file?.id ?? "",
    direction: direction?.id ?? "",
  };
  const common = ys.find((y) => xs.some((x) => x.height === y.height));
  const y = same ? ys[0] : (common ?? ys[0]);
  const x = same
    ? xs.find((c) => c.height !== y?.height)
    : (xs.find((c) => c.height === y?.height) ?? xs[0]);
  const initial = { y: y?.id ?? "", x: x?.id ?? "", ...base };
  const legacy =
    matching && !d.selectedPairs
      ? heightPairs(d).map(([a, b]) => ({
          y:
            ys.find(
              (c) =>
                c.height === a &&
                (!d.targetChannels[a] || c.id === d.targetChannels[a]),
            )?.id ?? "",
          x:
            xs.find(
              (c) =>
                c.height === b &&
                (!(same ? d.targetChannels : d.referenceChannels)[b] ||
                  c.id === (same ? d.targetChannels : d.referenceChannels)[b]),
            )?.id ?? "",
          directionFile: d.directionFileId,
          direction:
            means(
              dirs.find((f) => f.id === d.directionFileId)?.dataset,
              "direction",
            ).find((c) => c.height === Number(d.directionHeight))?.id ?? "",
        }))
      : [];
  const savedRows =
    matching && d.selectedPairs?.length
      ? d.selectedPairs
      : legacy.length
        ? legacy
        : [initial];
  const rows = same
    ? savedRows.map((r) =>
        r.directionFile === left?.id &&
        means(left?.dataset, "direction").some((c) => c.id === r.direction)
          ? r
          : { ...r, ...base },
      )
    : savedRows;
  const sectors =
    (same && !direction) || !dirs.length || (!matching && !direction)
      ? 1
      : d.sectors;
  const draft = {
    ...d,
    leftFileId: left?.id ?? "",
    rightFileId: same ? "" : (right?.id ?? ""),
    start,
    end,
    sectors,
    selectedPairs: rows,
  };
  function change(p: Partial<CorrelationDraft>, reset = false) {
    setError("");
    onChange((prev) => ({
      ...prev,
      correlation: {
        ...draft,
        ...(reset
          ? {
              selectedPairs: undefined,
              leftHeights: "",
              rightHeights: "",
              start: "",
              end: "",
              directionFileId: "",
              directionHeight: "",
              targetChannels: {},
              referenceChannels: {},
            }
          : {}),
        ...p,
      },
    }));
  }
  function edit(i: number, p: Partial<SpeedPair>) {
    change({
      selectedPairs: rows.map((r, j) => (i === j ? { ...r, ...p } : r)),
    });
  }
  async function save() {
    setError("");
    setBusy(true);
    let completed = 0;
    try {
      if (!left?.dataset || !right?.dataset || !overlap)
        throw Error("请选择测期重叠的风速文件。");
      const seen = new Set<string>();
      const plans = rows.map((r, i) => {
        const a = ys.find((c) => c.id === r.y),
          b = xs.find((c) => c.id === r.x);
        const dir =
          sectors > 1 ? dirs.find((f) => f.id === r.directionFile) : undefined;
        const dc = means(dir?.dataset, "direction").find(
          (c) => c.id === r.direction,
        );
        if (!a || !b || (same && a.id === b.id) || (sectors > 1 && !dc))
          throw Error("第 " + (i + 1) + " 组请核对风速和风向通道。");
        const key = JSON.stringify([a.id, b.id, dir?.id, dc?.id]);
        if (seen.has(key))
          throw Error("第 " + (i + 1) + " 组重复，请删除或更改通道。");
        seen.add(key);
        const config = {
          ...draft,
          selectedPairs: [r],
          leftHeights: same ? a.height + "," + b.height : String(a.height),
          rightHeights: same ? "" : String(b.height),
          targetChannels: {
            [a.height]: a.id,
            ...(same ? { [b.height]: b.id } : {}),
          },
          referenceChannels: { [b.height]: b.id },
          directionFileId: dir?.id ?? "",
          directionHeight: String(dc?.height ?? ""),
          directionChannelId: dc?.id,
        };
        const problem = correlationErrors({ ...state, correlation: config })[0];
        if (problem) throw Error("第 " + (i + 1) + " 组：" + problem.message);
        return { a, b, dc, dir, config };
      });
      for (const { a, b, dc, dir, config } of plans) {
        const run = await api<Run>("/correlations", {
          target_id: left.dataset.id,
          reference_id: right.dataset.id,
          target_channel: a.id,
          reference_channel: b.id,
          direction_id: dir?.dataset?.id,
          direction_channel: dc?.id,
          start,
          end,
          timezone: zone,
          sectors,
          aggregation: d.aggregation,
          through_origin: d.regression === "through-origin",
        });
        const job = {
          ...config,
          id: crypto.randomUUID(),
          pairs: [[a.height, b.height] as [number, number]],
          sourceLabels: (same ? [left] : [left, right]).map((f) =>
            sourceLabel(f, state),
          ),
          runs: [run],
          title:
            "Y " +
            a.height +
            "m " +
            a.arm +
            " / X " +
            b.height +
            "m " +
            b.arm +
            (dc
              ? " · 风向 " + dc.height + "m " + dc.name + " · " + dir?.file.name
              : " · 全风向"),
        };
        onChange((prev) => ({
          ...prev,
          correlationJobs: [...prev.correlationJobs, job],
        }));
        completed++;
      }
      onNotice("完成 " + completed + " 组相关性分析。");
    } catch (e) {
      setError(
        (completed ? "已保存 " + completed + " 组。" : "") +
          (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }
  const matrix = new Map<
    string,
    { id: string; r: number; pairIndex: number }
  >();
  if (same && sectors === 1)
    for (const job of state.correlationJobs) {
      if (
        job.leftFileId !== left?.id ||
        job.mode !== "same-tower" ||
        job.sectors !== 1 ||
        job.start !== start ||
        job.end !== end ||
        job.aggregation !== d.aggregation ||
        job.regression !== d.regression
      )
        continue;
      job.runs?.forEach((run, pairIndex) => {
        const r = run.outputs.correlation?.rows?.[0]?.r;
        if (
          typeof r !== "number" ||
          run.config.target_id !== left?.dataset?.id ||
          run.config.reference_id !== left?.dataset?.id
        )
          return;
        matrix.set(
          JSON.stringify([
            run.config.target_channel,
            run.config.reference_channel,
          ]),
          { r, id: job.id, pairIndex },
        );
      });
    }
  const channelOptions = (cs: typeof ys) =>
    cs.map((c) => (
      <option key={c.id} value={c.id}>
        {c.height} m · {c.name} {c.arm}
      </option>
    ));
  const fileOptions = (fs: typeof all) =>
    fs.map((f) => (
      <option key={f.id} value={f.id}>
        {sourceLabel(f, state)}
      </option>
    ));
  return (
    <div className="eng-corr">
      <fieldset disabled={busy}>
        <div className="eng-line">
          {(
            [
              ["same-tower", "塔内"],
              ["cross-tower", "塔间"],
              ["reference", "测风塔与中尺度"],
            ] as const
          )
            .filter(
              ([m]) =>
                m === d.mode ||
                m === "same-tower" ||
                (m === "cross-tower"
                  ? state.towers.length > 1
                  : state.files.some(
                      (f) => f.kind === "reference" && f.dataset,
                    )),
            )
            .map(([m, label]) => (
              <button
                className={"ww-button " + (d.mode === m ? "primary" : "")}
                aria-pressed={d.mode === m}
                key={m}
                onClick={() => {
                  if (m !== d.mode) change({ mode: m, rightFileId: "" }, true);
                }}
              >
                {label}
              </button>
            ))}
        </div>
        <section className="ww-panel">
          <div className="eng-pair">
            <label>
              {same ? "测风文件" : "目标文件 Y"}
              <select
                value={left?.id ?? ""}
                onChange={(e) => change({ leftFileId: e.target.value }, true)}
              >
                {fileOptions(targets)}
              </select>
            </label>
            {!same && (
              <label>
                参考文件 X
                <select
                  value={right?.id ?? ""}
                  onChange={(e) =>
                    change({ rightFileId: e.target.value }, true)
                  }
                >
                  {fileOptions(others)}
                </select>
              </label>
            )}
            <label>
              风向分组
              <select
                disabled={same && !direction}
                value={sectors}
                onChange={(e) => change({ sectors: Number(e.target.value) })}
              >
                {[1, 8, 12, 16, 36].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "全风向" : n + " 扇区"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!overlap ? (
            <p role="status">
              {!left || !right
                ? "请先导入并解析对应的风速资料。"
                : "所选文件没有重叠时段。"}
            </p>
          ) : (
            <>
              {rows.map((r, i) => (
                <div className="eng-pair eng-row" key={i}>
                  <label>
                    目标风速 Y
                    <select
                      value={r.y}
                      onChange={(e) => edit(i, { y: e.target.value })}
                    >
                      <option value="">选择测层</option>
                      {channelOptions(ys)}
                    </select>
                  </label>
                  <label>
                    参考风速 X
                    <select
                      value={r.x}
                      onChange={(e) => edit(i, { x: e.target.value })}
                    >
                      <option value="">选择测层</option>
                      {channelOptions(xs)}
                    </select>
                  </label>
                  {sectors > 1 && (
                    <>
                      {!same && (
                        <label>
                          分区风向来源
                          <select
                            value={r.directionFile}
                            onChange={(e) => {
                              const id = e.target.value;
                              edit(i, {
                                directionFile: id,
                                direction:
                                  means(
                                    dirs.find((f) => f.id === id)?.dataset,
                                    "direction",
                                  )[0]?.id ?? "",
                              });
                            }}
                          >
                            <option value="">选择文件</option>
                            {fileOptions(dirs)}
                          </select>
                        </label>
                      )}{" "}
                      <label>
                        风向高度
                        <select
                          value={r.direction}
                          onChange={(e) =>
                            edit(i, { direction: e.target.value })
                          }
                        >
                          <option value="">选择测层</option>
                          {means(
                            dirs.find((f) => f.id === r.directionFile)?.dataset,
                            "direction",
                          ).map((c, _idx, arr) => (
                            <option key={c.id} value={c.id} title={c.name}>
                              {c.height} m
                              {arr.some(
                                (other) =>
                                  other.id !== c.id &&
                                  other.height === c.height,
                              )
                                ? " · " + c.name
                                : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  {rows.length > 1 && (
                    <button
                      className="ww-text-button"
                      onClick={() =>
                        change({
                          selectedPairs: rows.filter((_, j) => i !== j),
                        })
                      }
                    >
                      移除
                    </button>
                  )}
                </div>
              ))}
              <div className="eng-line">
                <button
                  className="ww-text-button"
                  onClick={() =>
                    change({
                      selectedPairs: [
                        ...rows,
                        { ...rows[rows.length - 1], x: "" },
                      ],
                    })
                  }
                >
                  ＋ 添加配对
                </button>
                {same && ys.length > 1 && (
                  <button
                    className="ww-text-button"
                    onClick={() =>
                      change({
                        selectedPairs: ys.flatMap((a, i) =>
                          ys
                            .slice(i + 1)
                            .filter((b) => a.height !== b.height)
                            .map((b) => ({ ...rows[0], y: a.id, x: b.id })),
                        ),
                      })
                    }
                  >
                    各高度两两配对
                  </button>
                )}
              </div>
              <details>
                <summary>
                  {start.replace("T", " ")} 至 {end.replace("T", " ")} ·{" "}
                  {d.aggregation === "hourly" ? "完整小时" : "原始步长"} ·
                  调整时段和回归
                </summary>
                <div className="eng-pair">
                  <label>
                    开始
                    <input
                      type="datetime-local"
                      value={start}
                      onChange={(e) => change({ start: e.target.value })}
                    />
                  </label>
                  <label>
                    结束（不含）
                    <input
                      type="datetime-local"
                      value={end}
                      onChange={(e) => change({ end: e.target.value })}
                    />
                  </label>
                  <label>
                    对齐
                    <select
                      value={d.aggregation}
                      onChange={(e) =>
                        change({
                          aggregation: e.target
                            .value as CorrelationDraft["aggregation"],
                        })
                      }
                    >
                      <option value="native">原始步长</option>
                      <option value="hourly">完整小时</option>
                    </select>
                  </label>
                  <label>
                    线性回归
                    <select
                      value={d.regression}
                      onChange={(e) =>
                        change({
                          regression: e.target
                            .value as CorrelationDraft["regression"],
                        })
                      }
                    >
                      <option value="with-intercept">含截距</option>
                      <option value="through-origin">过原点</option>
                    </select>
                  </label>
                </div>
                <button
                  className="ww-text-button"
                  onClick={() =>
                    change({ start: date(startAt), end: date(endAt) })
                  }
                >
                  恢复共同测期
                </button>
              </details>
            </>
          )}
        </section>
      </fieldset>
      {matrix.size > 0 && (
        <section className="ww-panel">
          <strong>全风向相关系数 r</strong>
          <div className="eng-table">
            <table>
              <thead>
                <tr>
                  <th>Y / X</th>
                  {ys.map((c) => (
                    <th key={c.id} title={c.name}>
                      {c.height} m {c.arm}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ys.map((y) => (
                  <tr key={y.id}>
                    <th title={y.name}>
                      {y.height} m {y.arm}
                    </th>
                    {ys.map((x) => {
                      const cell = matrix.get(JSON.stringify([y.id, x.id]));
                      return (
                        <td key={x.id}>
                          {cell ? (
                            <button
                              className="ww-text-button"
                              onClick={() =>
                                onOpenGallery?.({
                                  filter: "correlation",
                                  activeId: cell.id,
                                  pairIndex: cell.pairIndex,
                                })
                              }
                            >
                              {cell.r.toFixed(3)}
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {error && (
        <p role="alert" className="ww-error">
          {error}
        </p>
      )}
      {state.correlationJobs.length > 0 &&
        (() => {
          const latestJob = state.correlationJobs.at(-1)!;
          const firstRun = latestJob.runs?.[0]?.outputs?.["correlation"];
          const rows = (firstRun?.rows ?? []) as Record<string, unknown>[];
          const bestRow =
            [...rows]
              .filter((r) => typeof r.r === "number")
              .sort((a, b) => Number(b.count ?? 0) - Number(a.count ?? 0))[0] ??
            rows[0];
          const pairedCount = firstRun?.summary?.paired_count;
          return (
            <div
              className="ww-inline-feedback"
              role="region"
              aria-label="已生成相关性分析速览"
            >
              <div className="ww-inline-feedback-head">
                <div>
                  <strong>
                    已完成 {state.correlationJobs.length} 项相关性分析任务
                  </strong>
                  <span>
                    最近任务：
                    {latestJob.title || latestJob.sourceLabels.join(" ↔ ")}{" "}
                  </span>
                </div>
                {onOpenGallery && (
                  <button
                    type="button"
                    className="ww-text-button"
                    onClick={() =>
                      onOpenGallery({
                        filter: "correlation",
                        activeId: latestJob.id,
                        pairIndex: 0,
                      })
                    }
                  >
                    打开相关性图表 →
                  </button>
                )}
              </div>
              <div className="ww-inline-metrics">
                <div>
                  <span>同期有效配对样本</span>
                  <strong>
                    {typeof pairedCount === "number"
                      ? `${pairedCount.toLocaleString()} 条`
                      : "—"}
                  </strong>
                </div>
                <div>
                  <span>
                    代表扇区相关系数 r
                    {bestRow?.label ? ` (${String(bestRow.label)})` : ""}
                  </span>
                  <strong>
                    {typeof bestRow?.r === "number"
                      ? bestRow.r.toFixed(4)
                      : "—"}
                  </strong>
                </div>
                <div>
                  <span>决定系数 R²</span>
                  <strong>
                    {typeof bestRow?.r_squared === "number"
                      ? bestRow.r_squared.toFixed(4)
                      : "—"}
                  </strong>
                </div>
                <div>
                  <span>回归斜率 / 扇区数</span>
                  <strong>
                    {typeof bestRow?.slope === "number"
                      ? `k=${bestRow.slope.toFixed(3)} · ${latestJob.sectors}扇区`
                      : `${latestJob.sectors} 扇区`}
                  </strong>
                </div>
              </div>
            </div>
          );
        })()}
      <div className="ww-save-bar">
        <p>
          {overlap ? rows.length : 0} 组配对 ·{" "}
          {sectors === 1 ? "全风向" : sectors + " 扇区"}
        </p>
        <div className="ww-save-actions">
          {onOpenGallery && (
            <button
              type="button"
              className="ww-button"
              disabled={!state.correlationJobs.length}
              onClick={() =>
                onOpenGallery({
                  filter: "correlation",
                  activeId: state.correlationJobs.at(-1)?.id,
                  pairIndex: 0,
                })
              }
            >
              查看相关性图表 →
            </button>
          )}
          <button
            className="primary"
            disabled={busy || !overlap}
            onClick={() => void save()}
          >
            {busy ? "正在对齐与拟合…" : "执行相关性分析 →"}
          </button>
        </div>
      </div>
    </div>
  );
}
