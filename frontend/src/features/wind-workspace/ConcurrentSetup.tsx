import { useState } from "react";
import type { FormEvent } from "react";
import { api } from "./api";
import {
  channels,
  concurrentSources,
  quantities,
  type Choice,
} from "./concurrentSources";
import { localInput } from "./autoSetup";
import { ConcurrentCharts } from "./ConcurrentCharts";
import type { ConcurrentComparison } from "./ConcurrentCharts";
import { sourceLabel } from "./model";
import type { WorkspaceViewProps } from "./model";

const captions = { speed: "风速", direction: "风向" };

export default function ConcurrentSetup({
  state,
  onChange,
  onNotice,
  onViewResult,
}: WorkspaceViewProps & { onViewResult: (id: string) => void }) {
  const [a, setA] = useState<Choice>({});
  const [b, setB] = useState<Choice>({});
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [paired, setPaired] = useState(true);
  const [alignment, setAlignment] = useState("");
  const [result, setResult] = useState<ConcurrentComparison>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const resultId = result?.id ?? state.concurrentJobs?.at(-1)?.id;
  const viewResult = (
    <button
      type="button"
      className="ww-button"
      disabled={!resultId}
      onClick={() => {
        if (resultId) onViewResult(resultId);
      }}
    >
      {result ? "查看本次同期结果" : "查看最近同期结果"} →
    </button>
  );
  const {
    first,
    second,
    left: fileA,
    right: fileB,
    chosen,
    compare,
  } = concurrentSources(state, a, b);
  const common = quantities.filter((q) => chosen[q].a && chosen[q].b);
  const changed = () => {
    setResult(undefined);
    setError("");
  };
  function resetDates() {
    setStart("");
    setEnd("");
    changed();
  }
  const datasetA = fileA?.dataset;
  const datasetB = fileB?.dataset;
  const timezone = datasetA?.options.timezone ?? "Asia/Shanghai";
  const sameStep =
    datasetA?.options.interval_minutes === datasetB?.options.interval_minutes;
  const aggregation = sameStep ? alignment || "native" : "hourly";
  const timestamps =
    datasetA && datasetB
      ? {
          start: (paired ? Math.max : Math.min)(
            Date.parse(datasetA.start),
            Date.parse(datasetB.start),
          ),
          end: (paired ? Math.min : Math.max)(
            Date.parse(datasetA.end_exclusive),
            Date.parse(datasetB.end_exclusive),
          ),
        }
      : undefined;
  const validPeriod =
    timestamps &&
    Number.isFinite(timestamps.start) &&
    Number.isFinite(timestamps.end) &&
    timestamps.start < timestamps.end;
  const dateValue = (key: "start" | "end") =>
    validPeriod && timestamps
      ? localInput(new Date(timestamps[key]).toISOString(), timezone)
      : "";
  const validSelection =
    validPeriod && (start || dateValue("start")) < (end || dateValue("end"));
  const channelConfig = (dataset_id: string, side: "a" | "b") => ({
    dataset_id,
    speed_channel: common.includes("speed") ? chosen.speed[side] : null,
    direction_channel: common.includes("direction")
      ? chosen.direction[side]
      : null,
  });
  async function calculate(event: FormEvent) {
    event.preventDefault();
    if (
      !fileA ||
      !fileB ||
      !datasetA ||
      !datasetB ||
      !common.length ||
      !validSelection
    )
      return;
    setBusy(true);
    setError("");
    try {
      const requestedStart = start || dateValue("start");
      const requestedEnd = end || dateValue("end");
      const target = channelConfig(datasetA.id, "a");
      const reference = channelConfig(datasetB.id, "b");
      const comparison = await api<ConcurrentComparison>("/concurrent", {
        a: target,
        b: reference,
        start: requestedStart,
        end: requestedEnd,
        aggregation,
        timezone,
        paired_only: paired,
      });
      const sources = (
        [
          [fileA, datasetA, target],
          [fileB, datasetB, reference],
        ] as const
      ).map(([file, dataset, config]) => ({
        label: sourceLabel(file, state),
        channels: [config.speed_channel, config.direction_channel]
          .map((id) => dataset.channels.find((channel) => channel.id === id))
          .flatMap((channel) =>
            channel
              ? [
                  `${captions[channel.quantity === "direction" ? "direction" : "speed"]} ${channel.height} m · ${channel.name}`,
                ]
              : [],
          ),
      }));
      onChange((current) => ({
        ...current,
        concurrentJobs: [
          ...(current.concurrentJobs ?? []),
          {
            id: comparison.id,
            start: requestedStart,
            end: requestedEnd,
            sources,
          },
        ],
      }));
      setResult(comparison);
      onNotice("同期分析已保存，可在图表中心的「同期对比」查看。");
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ww-concurrent-analysis">
      <section className="ww-panel">
        <h2>{compare ? "同期对比" : "同期对比分析"}</h2>
        {fileA && fileB ? (
          <form onChange={changed} onSubmit={(event) => void calculate(event)}>
            <fieldset disabled={busy} className="ww-report-controls">
              {!compare && (
                <p className="ww-inline-note">
                  A 选当前测点，B
                  可选共享参考资料、同一测点的其他文件或不同测层。
                </p>
              )}
              <div className="ww-concurrent-grid">
                {[
                  { side: "A", file: fileA, choice: a, set: setA },
                  { side: "B", file: fileB, choice: b, set: setB },
                ].map(({ side, file, choice, set }) => (
                  <fieldset className="ww-report-controls" key={side}>
                    <legend>数据 {side}</legend>
                    <label>
                      数据源 {side}
                      <select
                        value={file?.id ?? ""}
                        onChange={(event) => {
                          resetDates();
                          if (side === "A") setB({});
                          set({ fileId: event.target.value });
                        }}
                      >
                        {(side === "A" ? first : second).map((item) => (
                          <option key={item.id} value={item.id}>
                            {sourceLabel(item, state)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {quantities.map((quantity) => {
                      const options = channels(file?.dataset, quantity).filter(
                        (c) =>
                          side === "A" ||
                          datasetA?.id !== datasetB?.id ||
                          c.id !== chosen[quantity].a,
                      );
                      return (
                        <label key={quantity}>
                          {captions[quantity]}高度 {side}
                          <select
                            value={chosen[quantity][side === "A" ? "a" : "b"]}
                            onChange={(event) =>
                              set({
                                ...choice,
                                fileId: file.id,
                                [quantity]: event.target.value,
                              })
                            }
                          >
                            <option value="">
                              {options.length ? "不分析此要素" : "无可用通道"}
                            </option>
                            {options.map((channel) => (
                              <option key={channel.id} value={channel.id}>
                                {channel.height} m · {channel.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    })}
                  </fieldset>
                ))}
              </div>
              <div className="ww-fields ww-fields-three">
                <label>
                  开始时间
                  <input
                    type="datetime-local"
                    required
                    value={start || dateValue("start")}
                    onChange={(e) => setStart(e.target.value)}
                  />
                </label>
                <label>
                  结束时间（不含）
                  <input
                    type="datetime-local"
                    required
                    value={end || dateValue("end")}
                    onChange={(e) => setEnd(e.target.value)}
                  />
                </label>
                <label>
                  时间对齐
                  <select
                    value={aggregation}
                    onChange={(e) => setAlignment(e.target.value)}
                  >
                    <option value="native" disabled={!sameStep}>
                      按原始步长配对
                    </option>
                    <option value="hourly">按完整小时配对</option>
                  </select>
                </label>
              </div>
              {common.map((q) => {
                const x = channels(datasetA, q).find(
                  (c) => c.id === chosen[q].a,
                );
                const y = channels(datasetB, q).find(
                  (c) => c.id === chosen[q].b,
                );
                return x && y && x.height !== y.height ? (
                  <p key={q} className="ww-inline-note">
                    {captions[q]}对比高度不同（A {x.height} m、B {y.height}{" "}
                    m），按原测层比较。
                  </p>
                ) : null;
              })}
              <p className="ww-inline-note">
                时间按 {timezone} 显示。不同数据步长按完整小时对齐。
              </p>
              <p role="status">
                {!validPeriod
                  ? "两份资料没有重叠时段，请更换数据源。"
                  : !validSelection
                    ? "结束时间应晚于开始时间。"
                    : !common.length
                      ? "请选择两组可比较的风速或风向通道。同一文件需选择不同通道。"
                      : "对比要素 · " +
                        common.map((q) => captions[q]).join("、")}
              </p>
              <div className="ww-chart-actions">
                <label>
                  <input
                    type="checkbox"
                    checked={paired}
                    onChange={(e) => {
                      resetDates();
                      setPaired(e.target.checked);
                    }}
                  />
                  仅显示双方同时有数据的时刻
                </label>
                <button
                  type="submit"
                  disabled={!validSelection || !common.length}
                  className="ww-button primary"
                >
                  开始同期分析
                </button>
                {viewResult}
              </div>
            </fieldset>
          </form>
        ) : (
          <>
            <p>
              {compare
                ? "请先导入两个不同点位的资料。"
                : "请先导入测风数据，可对比长期参考、同塔不同文件或不同测层。"}
            </p>
            <button
              type="button"
              className="ww-button"
              onClick={() =>
                onChange((prev) => ({ ...prev, activeTab: "data" }))
              }
            >
              导入资料 →
            </button>
            {viewResult}
          </>
        )}
        {busy && <p role="status">正在对齐两个数据源…</p>}
        {error && (
          <p role="alert" className="ww-error">
            {error}
          </p>
        )}
      </section>
      {result && (
        <section className="ww-panel">
          <ConcurrentCharts key={result.id} result={result} />
        </section>
      )}
    </div>
  );
}
