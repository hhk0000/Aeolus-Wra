import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { api } from "./api";
import { localInput } from "./autoSetup";
import { useChartTextSize } from "./chartText";
import { EXCEL, excelSvgProps } from "./chartTheme";
import {
  ConcurrentRoses,
  SourceLegend,
  type Legend,
  type Roses,
} from "./ConcurrentRoses";

type Quantity = "speed" | "direction";
type PlotMode = "full" | "monthly";
type Point = [number, number | null, number | null, number, number];
const EMPTY_POINTS: Point[] = [];
type Series = {
  paired: number;
  counts: [number, number];
  visible: number;
  points: Point[];
};
type Range = { start: number; end: number };
type Timeline = Range & {
  timezone: string;
  metrics: Partial<Record<Quantity, Series>>;
};
export type ConcurrentComparison = Timeline & {
  id: string;
  monthly_metrics: Timeline["metrics"];
  config: { paired_only: boolean; aggregation: "hourly" | "native" };
  monthly_roses?: Roses[];
  summary: Roses & {
    stages: string[];
    monthly_speed: (number | null)[][];
  };
};
function nearestPoint(points: Point[], time: number) {
  let left = 0;
  let right = points.length - 1;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (points[middle][0] < time) left = middle + 1;
    else right = middle;
  }
  return left > 0 && time - points[left - 1][0] <= points[left][0] - time
    ? left - 1
    : left;
}

function ConcurrentChart({
  metric,
  view,
  legend,
  hidden,
  onToggle,
  onZoom,
  monthly,
}: {
  metric: Quantity;
  view: Timeline;
  legend: Legend;
  hidden: number | null;
  onToggle: (side: number) => void;
  onZoom: (range: Range) => void;
  monthly: boolean;
}) {
  const label = metric === "speed" ? "风速" : "风向";
  const series = view.metrics[metric];
  const textSize = useChartTextSize();
  const [drag, setDrag] = useState<[number, number]>();
  const [cursorIndex, setCursorIndex] = useState<number>();
  const dragStart = useRef<number | null>(null);
  const points = series?.points ?? EMPTY_POINTS;
  const cursor = cursorIndex === undefined ? undefined : points[cursorIndex];
  const unit = metric === "speed" ? "m/s" : "°";
  const cursorTime = cursor
    ? localInput(new Date(cursor[0] * 1000).toISOString(), view.timezone)
    : "";
  const cursorDate = monthly
    ? cursorTime.slice(0, 7)
    : cursorTime.replace("T", " ");
  const cursorValues = cursor ? [cursor[1], cursor[2]] : [];
  const max =
    metric === "direction"
      ? 360
      : Math.ceil(
          Math.max(
            1,
            ...points.flatMap((point) => [point[1] ?? 0, point[2] ?? 0]),
          ),
        );
  const axisSize = textSize(16);
  const tickCount = axisSize > 24 ? 2 : 4;
  const monthlyTicks = Math.min(tickCount, points.length);
  const tickTimes = monthly
    ? Array.from(
        { length: monthlyTicks },
        (_, index) =>
          points[
            Math.round(
              (index * (points.length - 1)) / Math.max(1, monthlyTicks - 1),
            )
          ][0],
      )
    : Array.from(
        { length: tickCount },
        (_, index) =>
          view.start + (index * (view.end - view.start)) / (tickCount - 1),
      );
  const left = Math.max(70, axisSize * 2.4),
    right = 862,
    top = axisSize + 13,
    bottom = top + 215;
  const x = useCallback(
    (time: number) =>
      left + ((right - left) * (time - view.start)) / (view.end - view.start),
    [left, right, view.start, view.end],
  );
  const y = useCallback(
    (value: number) =>
      bottom - ((bottom - top) * Math.max(0, Math.min(max, value))) / max,
    [bottom, top, max],
  );
  const paths = useMemo(
    () =>
      ([0, 1] as const).map((side) => {
        let lastSegment: number | undefined;
        return points
          .map((point) => {
            const value = point[side === 0 ? 1 : 2];
            if (value === null) return "";
            const segment = point[side === 0 ? 3 : 4];
            const coordinates =
              x(point[0]).toFixed(2) + " " + y(value).toFixed(2);
            const command =
              lastSegment === segment
                ? "L" + coordinates
                : "M" + coordinates + "h0.01";
            lastSegment = segment;
            return command;
          })
          .join(" ");
      }),
    [points, x, y],
  );
  const fraction = (event: PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
  };
  function finishDrag(event: PointerEvent<SVGRectElement>) {
    const start = dragStart.current;
    dragStart.current = null;
    setDrag(undefined);
    if (start === null) return;
    const end = fraction(event);
    if (Math.abs(end - start) < 0.02) return;
    const span = view.end - view.start;
    onZoom({
      start: view.start + Math.min(start, end) * span,
      end: view.start + Math.max(start, end) * span,
    });
  }
  return (
    <section className="ww-concurrent-timeline">
      <h3>{label}同期</h3>
      {series && (
        <p>
          A 有效 {series.counts[0]} · B 有效 {series.counts[1]} · 同期{" "}
          {series.paired} {monthly ? "个月" : "条"}
          {!monthly &&
            series.visible > points.length &&
            ` · 绘图抽样 ${points.length} 点`}
        </p>
      )}
      {points.length > 0 ? (
        <>
          <div
            className="ww-concurrent-readout"
            aria-label={label + "光标数值"}
          >
            {cursor ? (
              <>
                <strong>{cursorDate}</strong>
                {cursorValues.map((value, side) =>
                  side === hidden ? null : (
                    <span key={side} style={{ color: legend[side].color }}>
                      {legend[side].name}{" "}
                      {value === null ? "—" : `${value.toFixed(2)} ${unit}`}
                    </span>
                  ),
                )}
              </>
            ) : (
              <span>移动鼠标查看数值，键盘可用方向键逐点查看。</span>
            )}
          </div>
          <SourceLegend items={legend} hidden={hidden} onToggle={onToggle} />
          <div
            className="ww-plot-scroll"
            tabIndex={0}
            role="slider"
            aria-label={label + "读数光标"}
            aria-valuemin={1}
            aria-valuemax={points.length}
            aria-valuenow={(cursorIndex ?? 0) + 1}
            aria-valuetext={
              cursor
                ? [
                    cursorDate,
                    ...cursorValues.flatMap((value, side) =>
                      side === hidden
                        ? []
                        : legend[side].name +
                          " " +
                          (value === null
                            ? "缺测"
                            : value.toFixed(2) + " " + unit),
                    ),
                  ].join("，")
                : undefined
            }
            onKeyDown={(event) => {
              const key = event.key;
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(
                  key,
                )
              )
                return;
              if (key !== "Escape") event.preventDefault();
              setCursorIndex((current) => {
                if (key === "Escape") return undefined;
                if (key === "Home") return 0;
                if (key === "End") return points.length - 1;
                const offset = key === "ArrowRight" ? 1 : -1;
                return Math.min(
                  points.length - 1,
                  Math.max(0, (current ?? 0) + offset),
                );
              });
            }}
          >
            <svg
              viewBox={`0 0 900 ${bottom + 2 * axisSize + 24}`}
              role="img"
              aria-label={label + "同期，数据 A 与 B 叠加"}
              {...excelSvgProps()}
            >
              <rect
                x={left}
                y={top}
                width={right - left}
                height={bottom - top}
                fill="none"
                stroke={EXCEL.axis}
              />
              <text x={left} y={axisSize} fontSize={axisSize}>
                {metric === "speed" ? "风速 m/s" : "风向 °"}
              </text>
              {[0, 1, 2, 3, 4].map((tick) => {
                const value = (tick * max) / 4;
                return (
                  <g key={tick}>
                    <line
                      x1={left}
                      x2={right}
                      y1={y(value)}
                      y2={y(value)}
                      stroke={EXCEL.grid}
                    />
                    <text
                      x={left - 8}
                      y={y(value) + 5}
                      textAnchor="end"
                      fontSize={axisSize}
                    >
                      {Number(value.toFixed(1))}
                    </text>
                  </g>
                );
              })}
              {([1, 0] as const).map((side) => {
                if (side === hidden) return null;
                return (
                  <g key={side}>
                    <path
                      data-side={side}
                      d={paths[side]}
                      fill="none"
                      stroke={legend[side].color}
                      strokeWidth={side === 0 ? 1.6 : 2}
                      strokeLinecap="round"
                      opacity="0.87"
                    />
                    {monthly &&
                      points.map((point) => {
                        const value = point[side === 0 ? 1 : 2];
                        return value === null ? null : (
                          <circle
                            key={point[0]}
                            data-month-point={side}
                            cx={x(point[0])}
                            cy={y(value)}
                            r="3.5"
                            fill={legend[side].color}
                          />
                        );
                      })}
                  </g>
                );
              })}
              {tickTimes.map((time, index) => {
                const date = localInput(
                  new Date(time * 1000).toISOString(),
                  view.timezone,
                );
                return (
                  <text
                    key={time}
                    x={x(time)}
                    y={bottom + axisSize + 5}
                    textAnchor={
                      index === 0
                        ? "start"
                        : index === tickTimes.length - 1
                          ? "end"
                          : "middle"
                    }
                    fontSize={axisSize}
                  >
                    {monthly
                      ? date.slice(0, 7)
                      : view.end - view.start > 90 * 86400
                        ? date.slice(0, 10)
                        : date.slice(5).replace("T", " ")}
                  </text>
                );
              })}
              {cursor && !drag && (
                <g className="ww-concurrent-cursor" pointerEvents="none">
                  <line
                    x1={x(cursor[0])}
                    x2={x(cursor[0])}
                    y1={top}
                    y2={bottom}
                    stroke="#4d6759"
                    strokeWidth="1.5"
                    strokeDasharray="5 4"
                  />
                  {cursorValues.map((value, side) =>
                    side === hidden || value === null ? null : (
                      <circle
                        key={side}
                        cx={x(cursor[0])}
                        cy={y(value)}
                        r="5"
                        fill={legend[side].color}
                        stroke="white"
                        strokeWidth="1.5"
                      />
                    ),
                  )}
                </g>
              )}
              {drag && (
                <rect
                  x={left + (right - left) * Math.min(...drag)}
                  y={top}
                  width={(right - left) * Math.abs(drag[0] - drag[1])}
                  height={bottom - top}
                  fill="#2a8058"
                  opacity="0.2"
                  pointerEvents="none"
                />
              )}
              <rect
                x={left}
                y={top}
                width={right - left}
                height={bottom - top}
                className="ww-concurrent-zoom-target"
                fill="transparent"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  const start = fraction(event);
                  dragStart.current = start;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  setDrag([start, start]);
                }}
                onPointerMove={(event) => {
                  const start = dragStart.current;
                  const position = fraction(event);
                  if (start !== null) setDrag([start, position]);
                  else
                    setCursorIndex(
                      nearestPoint(
                        points,
                        view.start + position * (view.end - view.start),
                      ),
                    );
                }}
                onPointerLeave={() => {
                  if (dragStart.current === null) setCursorIndex(undefined);
                }}
                onPointerUp={finishDrag}
                onPointerCancel={() => {
                  dragStart.current = null;
                  setDrag(undefined);
                }}
                onLostPointerCapture={() => {
                  dragStart.current = null;
                  setDrag(undefined);
                }}
              />
            </svg>
          </div>
        </>
      ) : (
        <p>
          {series
            ? "所选时间内没有符合条件的记录。"
            : "未选择" + label + "通道。"}
        </p>
      )}
    </section>
  );
}

export function ConcurrentCharts({ result }: { result: ConcurrentComparison }) {
  const [mode, setMode] = useState<PlotMode>("full");
  const monthly = mode === "monthly";
  const [detail, setDetail] = useState<Timeline>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const range = detail ?? result;
  const view: Timeline = monthly
    ? {
        ...range,
        metrics: Object.fromEntries(
          Object.entries(result.monthly_metrics).map(([key, series]) => {
            const points = series.points.filter(
              (point) => point[0] >= range.start && point[0] < range.end,
            );
            return [
              key,
              {
                points,
                visible: points.length,
                counts: [
                  points.filter((point) => point[1] !== null).length,
                  points.filter((point) => point[2] !== null).length,
                ] as [number, number],
                paired: points.filter(
                  (point) => point[1] !== null && point[2] !== null,
                ).length,
              },
            ];
          }),
        ),
      }
    : range;
  const stages = result.summary.stages;
  const names = stages.map(
    (stage, index) =>
      `${stage === "reference" ? "中尺度" : "测风塔"}（${index === 0 ? "A" : "B"}）`,
  );
  const legend = names.map((name, index) => ({
    name,
    color: index === 0 ? "#2563AC" : "#C36116",
  }));
  const [hidden, setHidden] = useState<Record<string, number | null>>({});
  function visibility(chart: string) {
    return {
      hidden: hidden[chart] ?? null,
      onToggle: (side: number) =>
        setHidden((prev) => ({
          ...prev,
          [chart]: prev[chart] === side ? null : side,
        })),
    };
  }
  function reset() {
    request.current?.abort();
    setBusy(false);
    setError("");
    setDetail(undefined);
  }
  async function zoom(range: Range) {
    const window = {
      start: Math.max(result.start, range.start),
      end: Math.min(result.end, range.end),
    };
    if (window.end - window.start < 60) return;
    if (window.start === result.start && window.end === result.end) {
      reset();
      return;
    }
    if (monthly) {
      setDetail({ ...result, ...window });
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setBusy(true);
    try {
      const timeline = await api<Timeline>(
        `/concurrent/${result.id}/window`,
        window,
        controller.signal,
      );
      if (!controller.signal.aborted) setDetail(timeline);
    } catch (cause) {
      if (!controller.signal.aborted) setError((cause as Error).message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const windowLabel = (stamp: number) =>
    localInput(new Date(stamp * 1000).toISOString(), result.timezone).replace(
      "T",
      " ",
    );
  return (
    <div className="ww-concurrent-charts">
      {result.metrics.speed && (
        <section className="ww-concurrent-summary">
          <h3>月均风速对比（m/s）</h3>
          {result.metrics.speed && (
            <p className="ww-inline-note">
              {result.config.aggregation === "hourly" ? "完整小时" : "原始步长"}{" "}
              · 同期有效 {result.metrics.speed.paired.toLocaleString()} 对
              {result.config.paired_only
                ? " · 按共同样本统计"
                : " · 按各自有效样本统计"}
            </p>
          )}
          <p className="ww-inline-note">
            按选定时段的自然月汇总；全期平均按所选整段有效样本加权，多年时段合并统计。
          </p>
          <div
            className="ww-table-scroll"
            role="region"
            aria-label="月均风速结论表"
            tabIndex={0}
          >
            <table className="ww-result-table">
              <thead>
                <tr>
                  <th scope="col">数据</th>
                  {Array.from({ length: 12 }, (_, index) => (
                    <th scope="col" key={index}>
                      {index + 1} 月
                    </th>
                  ))}
                  <th scope="col">全期平均</th>
                </tr>
              </thead>
              <tbody>
                {result.summary.monthly_speed.map((row, index) => (
                  <tr key={index}>
                    <th scope="row">{names[index]}</th>
                    {row.map((value, month) => (
                      <td key={month}>
                        {value === null ? "—" : value.toFixed(2)}
                      </td>
                    ))}
                  </tr>
                ))}
                {result.config.paired_only && result.metrics.speed && (
                  <tr>
                    <th scope="row">差值（A − B）</th>
                    {result.summary.monthly_speed[0].map((a, i) => {
                      const b = result.summary.monthly_speed[1][i];
                      const delta =
                        a == null || b == null
                          ? null
                          : Number((a - b).toFixed(2));
                      return (
                        <td key={i}>
                          {delta == null
                            ? "—"
                            : (delta > 0 ? "+" : "") + delta.toFixed(2)}
                        </td>
                      );
                    })}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <div className="ww-concurrent-zoom">
        <div className="ww-chart-actions" aria-label="时间轴缩放" role="group">
          <label className="ww-concurrent-mode">
            绘制方式
            <select
              aria-label="绘制方式"
              value={mode}
              onChange={(event) => {
                reset();
                setMode(event.target.value as PlotMode);
              }}
            >
              <option value="full">全时段绘制</option>
              <option value="monthly">按月绘制</option>
            </select>
          </label>
          <button
            className="ww-button"
            type="button"
            disabled={
              !detail &&
              !busy &&
              !error &&
              !monthly &&
              Object.values(hidden).every((side) => side === null)
            }
            onClick={() => {
              reset();
              setHidden({});
              setMode("full");
            }}
          >
            恢复默认
          </button>
        </div>
        <p className="ww-inline-note">
          拖选任一图的时间段可同步放大两张曲线。{windowLabel(view.start)} →{" "}
          {windowLabel(view.end)}
        </p>
        {monthly && (
          <p className="ww-inline-note">
            每个自然月一个数据点。风速取平均值，风向取圆周平均，缩放保留原月均值。
          </p>
        )}
        {busy && <p role="status">正在载入该时段的曲线…</p>}
        {error && <p role="alert">{error}</p>}
      </div>
      <ConcurrentChart
        key={`speed-${mode}-${view.start}-${view.end}`}
        {...visibility("speed")}
        metric="speed"
        view={view}
        legend={legend}
        monthly={monthly}
        onZoom={(range) => void zoom(range)}
      />
      <ConcurrentChart
        key={`direction-${mode}-${view.start}-${view.end}`}
        {...visibility("direction")}
        metric="direction"
        view={view}
        legend={legend}
        monthly={monthly}
        onZoom={(range) => void zoom(range)}
      />
      {result.metrics.direction && (
        <ConcurrentRoses
          key={result.id}
          {...visibility("roses")}
          annual={result.summary}
          months={result.monthly_roses}
          legend={legend}
        />
      )}
    </div>
  );
}
