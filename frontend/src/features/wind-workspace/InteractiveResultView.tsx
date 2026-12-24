import { useSeries } from "./chartTheme";
import { Fragment, useEffect, useRef, useState } from "react";
import { readingDefault, useChartColors } from "../../app/chartReading";
import { CorrelationBoard } from "./CorrelationBoard";
import type { PointerEvent } from "react";
import { api, runTowerName } from "./api";
import type { Channel, Run, RunOutput } from "./api";
import { BaseResultView, DataTable } from "./BaseResultView";
import { useChartTextSize } from "./chartText";
import {
  EXCEL,
  frequencyAxisMaximum,
  frequencyTickStep,
  windAxisMaximum,
  alignedWindAxes,
} from "./chartTheme";
import { RoseChart } from "./RoseChart";
import { FrequencyAxisTicks, WindAxisTicks } from "./WindAxisTicks";
import { weibullMethods, type WeibullMethod } from "./weibullMethods";
import {
  buildFeasibilityKpis,
  buildFeasibilityMatrix,
  computeZeroBasedRange,
  downloadMatrixCsv,
  downloadPlotPng,
  downloadPlotSvg,
} from "./feasibilityChartUtils";

type Row = Record<string, unknown>;
type RoseMetric = "direction" | "energy" | "both";
type RoseSession = {
  run: Run;
  metric: RoseMetric;

  channel: string;
  measuredChannel: string;
  sectors: number;
  month: string;
};
const roseSessions = new Map<string, RoseSession>();
const measuredRuns = new Map<string, Run>();
const pendingMeasuredRuns = new Map<string, Promise<Run>>();

function rememberRose<T>(cache: Map<string, T>, key: string, value: T) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > 16) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}
function loadMeasuredRun(key: string, id: string, sectors: number) {
  const pending = pendingMeasuredRuns.get(key);
  if (pending) return pending;
  const request = api<Run>(`/runs/${id}/measured-direction`, { sectors })
    .then((result) => {
      rememberRose(measuredRuns, key, result);
      return result;
    })
    .finally(() => pendingMeasuredRuns.delete(key));
  pendingMeasuredRuns.set(key, request);
  return request;
}

const iecFields = ["IEC_A", "IEC_B", "IEC_C"];
const names: Record<string, string> = {
  mean_speed: "风速",
  power_density: "风功率密度",
  density: "空气密度",
  frequency: "风速频率",
  energy_frequency: "风能频率",
  fitted_frequency: "Weibull",
  mean: "平均TI",
  std: "TI标准差",
  characteristic: "特征TI",
  representative: "代表TI",
  IEC_A: "IEC A",
  IEC_B: "IEC B",
  IEC_C: "IEC C",
};

export function Plot({
  rows,
  fields,
  legendFields = fields,
  onToggle,
  hideCaption = false,
  title,
  density = false,
  densityMinimum = readingDefault.densityMinimum,
  densityMaximum,
  densityBars = false,
  rose = "",
  energy = false,
  zoom = "1",
  outputId = "",
  fit,
  fitMethod,
  activeIndex = null,
  onHoverIndex,
  onClickIndex,
  compactLayout = false,
}: {
  rows: Row[];
  fields: string[];
  legendFields?: string[];
  onToggle?: (field: string) => void;
  hideCaption?: boolean;
  title: string;
  density?: boolean;
  densityMinimum?: number;
  densityMaximum?: number;
  densityBars?: boolean;
  rose?: string;
  energy?: boolean;
  zoom?: string;
  outputId?: string;
  fit?: Row;
  fitMethod?: string;
  activeIndex?: number | null;
  onHoverIndex?: (index: number | null) => void;
  onClickIndex?: (index: number) => void;
  compactLayout?: boolean;
}) {
  const { palette: colors, seriesColor, seriesKey } = useSeries();
  const { windDirection, windEnergyRose } = useChartColors();
  const textSize = useChartTextSize();
  const [hover, setHover] = useState("");
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const dualAxis =
    fields.includes("power_density") && fields.includes("mean_speed");
  const frequencyAxis = outputId === "frequency" || outputId === "weibull";
  const frequencyTop = frequencyAxis
    ? frequencyAxisMaximum(
        Math.max(
          0,
          ...rows.flatMap((row) =>
            fields.map((field) => Number(row[field]) || 0),
          ),
        ),
      )
    : 0;
  const axisSize = textSize(13);
  const compactFreq = compactLayout && frequencyAxis && !rose && !dualAxis;
  const aligned = compactLayout && dualAxis ? alignedWindAxes(rows) : undefined;
  const compactPlot = (compactLayout && !rose) || compactFreq || !!aligned;
  const speedSize = aligned ? 5 : rows.length > 16 ? 10 : 13;
  const powerSize = aligned ? 5 : rows.length > 16 ? 8 : 9;
  const extraHeight = compactFreq
    ? Math.max(0, (frequencyTop / frequencyTickStep) * 14 - 236)
    : Math.max(0, (frequencyTop / frequencyTickStep) * (axisSize + 5) - 185);
  const w = rose ? 900 : dualAxis ? 900 : compactFreq ? 920 : 800,
    h = rose
      ? 680
      : dualAxis
        ? aligned
          ? 324
          : 468
        : compactFreq
          ? 294 + extraHeight
          : 340 + extraHeight,
    L = dualAxis ? Math.max(64, 3.6 * axisSize + 14) : compactFreq ? 56 : 65,
    R = dualAxis
      ? w - Math.max(68, 3.8 * axisSize + 16)
      : compactFreq
        ? 900
        : 725,
    T = compactFreq
      ? 14
      : fitMethod
        ? Math.max(68, 4 * axisSize)
        : fit
          ? 54
          : dualAxis
            ? aligned
              ? axisSize + 17
              : 2 * axisSize + 22
            : 35,
    B = dualAxis
      ? aligned
        ? 274
        : 406
      : compactFreq
        ? 250 + extraHeight
        : 275 + extraHeight;
  const cx = rose ? 450 : 400,
    cy = rose ? 310 : 165;
  const base = 80,
    maxR = 200;
  const point = (a: number, r: number) => [
    cx + Math.sin((a * Math.PI) / 180) * r,
    cy - Math.cos((a * Math.PI) / 180) * r,
  ];
  const roseKey = energy ? "energy_frequency" : "frequency";
  const max =
    Math.max(0.001, ...rows.map((r) => Number(r[roseKey]) || 0)) * 1.1;
  const rp = (r: Row) =>
    point(Number(r.degrees), base + (Number(r[roseKey]) / max) * maxR);
  const limits = (f: string) => {
    if (aligned && (f === "mean_speed" || f === "power_density"))
      return [0, aligned[f]];
    if (frequencyAxis) return [0, frequencyTop];
    const shared = fields.includes("power_density") ? [f] : fields;
    const vals = rows
      .flatMap((r) =>
        shared.map((key) => (r[key] == null ? NaN : Number(r[key]))),
      )
      .filter(Number.isFinite);
    if (dualAxis) return [0, windAxisMaximum(f, Math.max(0, ...vals))];
    const isDensity = density || outputId === "density";
    const lo = isDensity ? densityMinimum : Math.min(0, ...vals);
    const hi = isDensity
      ? (densityMaximum ?? computeZeroBasedRange(vals, 4, 1.08).upper)
      : outputId === "turbulence" && compactLayout
        ? computeZeroBasedRange(vals, 4, 1.05).upper
        : computeZeroBasedRange(vals, 4, 1.08).upper;
    return [lo, hi];
  };
  const domains = new Map(fields.map((field) => [field, limits(field)]));
  const x = (i: number) => L + ((i + 0.5) / Math.max(1, rows.length)) * (R - L);
  const y = (v: number, f: string) => {
    const [lo, hi] = domains.get(f) ?? [0, 1];
    return B - ((v - lo) / (hi - lo || 1)) * (B - T);
  };
  const highlightedBin =
    outputId === "turbulence"
      ? rows.findIndex((row) => Number(row.bin) === 15)
      : -1;
  const isBar = (field: string) =>
    (densityBars && field === "density") ||
    ["frequency", "energy_frequency"].includes(field);
  const effectiveIndex =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < rows.length
      ? hoveredIndex
      : activeIndex !== null && activeIndex >= 0 && activeIndex < rows.length
        ? activeIndex
        : null;
  const updateHoverIndex = (next: number | null) => {
    setHoveredIndex((prev) => (prev === next ? prev : next));
    onHoverIndex?.(next);
  };
  const pointerToIndex = (event: PointerEvent<SVGRectElement>) => {
    if (!rows.length) return null;
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) return null;
    const box = svg.getBoundingClientRect();
    if (!box.width) return null;
    const svgX = ((event.clientX - box.left) / box.width) * w;
    const span = Math.max(1, R - L);
    return Math.min(
      rows.length - 1,
      Math.max(0, Math.round(((svgX - L) / span) * rows.length - 0.5)),
    );
  };
  const handlePlotPointerMove = (event: PointerEvent<SVGRectElement>) => {
    const idx = pointerToIndex(event);
    if (idx !== null) updateHoverIndex(idx);
  };
  const handlePlotClick = (event: PointerEvent<SVGRectElement>) => {
    if (!onClickIndex) return;
    const idx = pointerToIndex(event);
    if (idx !== null) onClickIndex(idx);
  };
  const formatKeyLabel = (r: Row) => {
    const rawKey = r.period ?? r.bin ?? r.label ?? "";
    const keyNum = Number(rawKey);
    if (outputId === "monthly" && Number.isInteger(keyNum))
      return `${keyNum}月`;
    if (
      (outputId === "diurnal" ||
        outputId === "hourly" ||
        outputId === "monthly-hourly") &&
      Number.isInteger(keyNum)
    )
      return `${keyNum}时`;
    if (
      (outputId === "frequency" ||
        outputId === "weibull" ||
        outputId === "turbulence") &&
      Number.isFinite(keyNum) &&
      String(rawKey).trim() !== ""
    )
      return `${rawKey} m/s`;
    return String(rawKey);
  };
  const formatFieldValue = (f: string, val: number) => {
    if (f === "mean_speed") return `${val.toFixed(2)} m/s`;
    if (f === "power_density") return `${val.toFixed(1)} W/m²`;
    if (
      f === "frequency" ||
      f === "energy_frequency" ||
      f === "fitted_frequency"
    )
      return `${val.toFixed(2)}%`;
    if (f === "density") return `${val.toFixed(3)} kg/m³`;
    return val.toFixed(3);
  };
  const activeRow = effectiveIndex !== null ? rows[effectiveIndex] : null;
  const activeRatio =
    effectiveIndex !== null && rows.length ? x(effectiveIndex) / w : 0;
  const activeBandW = Math.max(
    12,
    Math.min(44, ((R - L) / Math.max(1, rows.length)) * 0.82),
  );
  const formatHover = (r: Row, f: string) => {
    const keyLabel = formatKeyLabel(r);
    if (
      dualAxis &&
      r.mean_speed != null &&
      r.power_density != null &&
      Number.isFinite(Number(r.mean_speed)) &&
      Number.isFinite(Number(r.power_density))
    ) {
      return `${keyLabel}：风速 ${Number(r.mean_speed).toFixed(2)} m/s · 风功率密度 ${Number(r.power_density).toFixed(1)} W/m²`;
    }
    const val = Number(r[f]);
    if (f === "mean_speed") return `${keyLabel}：风速 ${val.toFixed(2)} m/s`;
    if (f === "power_density")
      return `${keyLabel}：风功率密度 ${val.toFixed(1)} W/m²`;
    if (
      f === "frequency" ||
      f === "energy_frequency" ||
      f === "fitted_frequency"
    ) {
      return `${keyLabel}：${names[f] ?? f} ${val.toFixed(2)}%`;
    }
    if (f === "density") return `${keyLabel}：空气密度 ${val.toFixed(3)} kg/m³`;
    return `${keyLabel}：${names[f] ?? f} ${val.toFixed(3)}`;
  };
  const renderLegendItems = () =>
    legendFields.map((f, j) => {
      const active = fields.includes(f);
      const box = isBar(f);
      const shape = dualAxis
        ? j === 0
          ? "diamond"
          : "square"
        : box
          ? "box"
          : "";
      const color = seriesColor(f, j);
      const label = (
        <>
          <i
            className={shape}
            style={
              box || dualAxis
                ? { backgroundColor: color }
                : { borderColor: color }
            }
          />
          {names[f] ?? f}
        </>
      );
      return onToggle ? (
        <button
          key={f}
          type="button"
          aria-pressed={active}
          disabled={active && fields.length === 1}
          onClick={() => onToggle(f)}
        >
          <span data-color-key={seriesKey(f, j)} style={{ color }}>
            {label}
          </span>
        </button>
      ) : (
        <span data-color-key={seriesKey(f, j)} key={f} style={{ color }}>
          {label}
        </span>
      );
    });
  return (
    <figure
      className={
        compactPlot
          ? "ww-interactive-plot ww-interactive-plot-compact"
          : "ww-interactive-plot"
      }
    >
      {compactPlot && (
        <div className="ww-plot-compact-head">
          {fields.length > 0 && (
            <div
              className="ww-plot-legend ww-plot-legend-inline ww-static-legend"
              aria-label="图例"
            >
              {renderLegendItems()}
            </div>
          )}
        </div>
      )}
      <div className="ww-plot-scroll">
        <div
          className={compactPlot ? "ww-plot-compact-canvas" : undefined}
          style={
            compactPlot
              ? ({
                  position: "relative",
                  "--ww-compact-aspect": String(w / h),
                } as React.CSSProperties)
              : {
                  position: "relative",
                  width: `calc(${Math.max(1, Number(zoom) || 1) * 100}% * var(--ww-plot-scale, 1))`,
                }
          }
        >
          <svg
            viewBox={`0 0 ${w} ${h}`}
            role="img"
            aria-label={title}
            fontFamily={EXCEL.font}
            fontWeight="400"
            fontSize={textSize(13)}
            style={{
              width: "100%",
              display: "block",
              background: "white",
            }}
          >
            <text
              data-hover-overlay="true"
              x={(L + R) / 2}
              y={dualAxis ? axisSize + 2 : 20}
              textAnchor="middle"
              fontSize={textSize(12)}
              fontWeight="600"
              fill={EXCEL.text}
            >
              {hover}
            </text>
            {!compactPlot &&
              fit &&
              typeof fit.k === "number" &&
              typeof fit.c === "number" && (
                <>
                  {fitMethod && (
                    <text
                      x={R}
                      y={textSize(12) + 5}
                      textAnchor="end"
                      fontSize={textSize(12)}
                      fill="#52665b"
                    >
                      {fitMethod}
                    </text>
                  )}
                  <text
                    x={R}
                    y={
                      fitMethod
                        ? textSize(12) + textSize(17) + 10
                        : textSize(17) + 5
                    }
                    textAnchor="end"
                    fontSize={textSize(17)}
                    fill={EXCEL.text}
                  >
                    k = {fit.k.toFixed(4)} · A = {fit.c.toFixed(4)} m/s
                  </text>
                </>
              )}
            {rose ? (
              <>
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const r = base + t * maxR;
                  const tick = [
                    cx + Math.sin(Math.PI / 4) * (r + 6),
                    cy - Math.cos(Math.PI / 4) * (r + 6),
                  ];
                  return (
                    <g key={t}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={r}
                        fill="none"
                        stroke="#dce5df"
                        strokeDasharray="3 3"
                      />
                      <text
                        x={tick[0]}
                        y={tick[1]}
                        fontSize={textSize(10)}
                        fill="#52665b"
                      >
                        {(max * t).toFixed(1)}%
                      </text>
                    </g>
                  );
                })}
                {rows.map((r, i) => {
                  const a = Number(r.degrees),
                    da = 180 / rows.length;
                  const r1 = base + (Number(r[roseKey]) / max) * maxR;
                  const p1 = point(a - da, r1),
                    p2 = point(a + da, r1),
                    p3 = point(a + da, base),
                    p4 = point(a - da, base),
                    label = point(a, base + maxR + 22);
                  return (
                    <g
                      key={i}
                      onMouseEnter={() =>
                        setHover(
                          `${r.label}: ${Number(r[roseKey]).toFixed(2)}%`,
                        )
                      }
                    >
                      <line
                        x1={cx}
                        y1={cy}
                        x2={label[0]}
                        y2={label[1]}
                        stroke="#edf0ee"
                      />
                      {rose === "filled" && (
                        <path
                          d={`M${p1} A${r1},${r1} 0 0 1 ${p2} L${p3} A${base},${base} 0 0 0 ${p4} Z`}
                          data-color-key={
                            energy ? "windEnergyRose" : "windDirection"
                          }
                          fill={energy ? windEnergyRose : windDirection}
                        />
                      )}
                      <text
                        x={label[0]}
                        y={label[1]}
                        textAnchor="middle"
                        fontSize="11"
                      >
                        {a}°
                      </text>
                    </g>
                  );
                })}
                {rose === "line" && (
                  <polygon
                    points={rows.map((r) => rp(r).join(",")).join(" ")}
                    fill="none"
                    data-color-key={energy ? "windEnergyRose" : "windDirection"}
                    stroke={energy ? windEnergyRose : windDirection}
                    strokeWidth="2"
                  />
                )}
                <circle
                  cx={cx}
                  cy={cy}
                  r={base}
                  fill="#f6f7f6"
                  stroke="#a5b5aa"
                />
              </>
            ) : (
              <>
                <rect
                  x={L}
                  y={T}
                  width={R - L}
                  height={B - T}
                  fill="none"
                  stroke="#404040"
                  strokeWidth="1.1"
                />
                {dualAxis &&
                  !aligned &&
                  rows.map((_, i) => (
                    <line
                      key={`v-${i}`}
                      x1={x(i)}
                      x2={x(i)}
                      y1={T}
                      y2={B}
                      stroke="#e5e7eb"
                      strokeWidth="0.8"
                    />
                  ))}
                {dualAxis ? (
                  <WindAxisTicks
                    divisions={aligned?.count}
                    left={L}
                    right={R}
                    maximum={(f) => domains.get(f)?.[1] ?? 0}
                    y={y}
                  />
                ) : frequencyAxis ? (
                  <FrequencyAxisTicks
                    left={L}
                    right={R}
                    maximum={frequencyTop}
                    y={(value) => y(value, fields[0])}
                  />
                ) : (
                  [0, 1, 2, 3, 4].map((i) => (
                    <g key={i}>
                      <line
                        x1={L}
                        x2={R}
                        y1={T + (i * (B - T)) / 4}
                        y2={T + (i * (B - T)) / 4}
                        stroke={EXCEL.grid}
                        strokeWidth="1"
                      />
                      {(dualAxis ? fields.slice(0, 2) : fields.slice(0, 1)).map(
                        (f, j) => {
                          const [lo, hi] = domains.get(f) ?? [0, 1];
                          return (
                            <text
                              key={f}
                              x={j ? R + 6 : L - 6}
                              y={T + (i * (B - T)) / 4}
                              textAnchor={j ? "start" : "end"}
                              data-color-key={seriesKey(f, j)}
                              fill={seriesColor(f, j)}
                              fontSize={textSize(13)}
                            >
                              {(hi - (i * (hi - lo)) / 4).toFixed(
                                density && hi - lo < 0.04 ? 3 : 2,
                              )}
                            </text>
                          );
                        },
                      )}
                    </g>
                  ))
                )}
                {fields.map((f, j) => (
                  <g key={f}>
                    {isBar(f) &&
                      rows.map((r, i) => {
                        if (
                          density &&
                          (r[f] == null || !Number.isFinite(Number(r[f])))
                        )
                          return null;
                        const barW =
                          ((R - L) / Math.max(1, rows.length)) *
                          (density ? 0.66 : 0.34);
                        return (
                          <rect
                            key={`bar-${i}`}
                            data-chart-motion="bar"
                            style={
                              {
                                "--ww-bar-index": i * 2 + j,
                              } as React.CSSProperties
                            }
                            x={
                              density
                                ? x(i) - barW / 2
                                : x(i) -
                                  barW +
                                  (f === "energy_frequency" ? barW : 0)
                            }
                            y={y(Number(r[f]), f)}
                            width={barW * (density ? 1 : 0.9)}
                            height={Math.max(0, B - y(Number(r[f]), f))}
                            data-color-key={seriesKey(f, j)}
                            fill={seriesColor(f, j)}
                          >
                            <title>
                              {Number(r[f]).toFixed(density ? 4 : 3) +
                                (density ? " kg/m³" : "%")}
                            </title>
                          </rect>
                        );
                      })}
                    {!isBar(f) && (
                      <>
                        <polyline
                          data-chart-motion="line"
                          points={rows
                            .map((r, i) =>
                              r[f] != null
                                ? `${x(i)},${y(Number(r[f]), f)}`
                                : "",
                            )
                            .filter(Boolean)
                            .join(" ")}
                          fill="none"
                          data-color-key={seriesKey(f, j)}
                          stroke={seriesColor(f, j)}
                          strokeWidth={
                            aligned
                              ? 2
                              : dualAxis
                                ? rows.length > 16
                                  ? 2.2
                                  : 2.6
                                : EXCEL.lineWidth
                          }
                          strokeDasharray={
                            f === "power_density" ? "6 4" : undefined
                          }
                        />
                        {rows.map(
                          (r, i) =>
                            r[f] != null &&
                            (dualAxis ? (
                              <g
                                key={i}
                                data-chart-motion="marker"
                                style={
                                  {
                                    "--ww-point-index": i,
                                  } as React.CSSProperties
                                }
                                onMouseEnter={() => setHover(formatHover(r, f))}
                              >
                                {j === 0 ? (
                                  <rect
                                    x={x(i) - speedSize / 2}
                                    y={y(Number(r[f]), f) - speedSize / 2}
                                    width={speedSize}
                                    height={speedSize}
                                    transform={`rotate(45 ${x(i)} ${y(Number(r[f]), f)})`}
                                    data-color-key={seriesKey(f, j)}
                                    fill={seriesColor(f, j)}
                                  />
                                ) : (
                                  <rect
                                    x={x(i) - powerSize / 2}
                                    y={y(Number(r[f]), f) - powerSize / 2}
                                    width={powerSize}
                                    height={powerSize}
                                    data-color-key={seriesKey(f, j)}
                                    fill={seriesColor(f, j)}
                                  />
                                )}
                                <title>{formatHover(r, f)}</title>
                              </g>
                            ) : (
                              <circle
                                key={i}
                                data-chart-motion="marker"
                                style={
                                  {
                                    "--ww-point-index": i,
                                  } as React.CSSProperties
                                }
                                cx={x(i)}
                                cy={y(Number(r[f]), f)}
                                r={EXCEL.marker}
                                data-color-key={seriesKey(f, j)}
                                fill={seriesColor(f, j)}
                                onMouseEnter={() => setHover(formatHover(r, f))}
                              >
                                <title>{formatHover(r, f)}</title>
                              </circle>
                            )),
                        )}
                      </>
                    )}
                  </g>
                ))}
                {highlightedBin >= 0 &&
                  fields.map((field, index) => {
                    const value = rows[highlightedBin][field];
                    if (
                      iecFields.includes(field) ||
                      value == null ||
                      !Number.isFinite(Number(value))
                    )
                      return null;
                    const color = seriesColor(field, index);
                    const pointLabel = `15 m/s · ${names[field] ?? field}=${Number(value).toFixed(4)}`;
                    return (
                      <circle
                        key={field}
                        cx={x(highlightedBin)}
                        cy={y(Number(value), field)}
                        r="6"
                        data-color-key={seriesKey(field, index)}
                        fill={color}
                        stroke="white"
                        strokeWidth="2"
                        aria-label={pointLabel}
                        onMouseEnter={() => setHover(pointLabel)}
                      >
                        <title>{pointLabel}</title>
                      </circle>
                    );
                  })}
                {rows.map(
                  (r, i) =>
                    i % Math.max(1, Math.ceil(rows.length / 24)) === 0 && (
                      <text
                        key={i}
                        x={x(i)}
                        y={B + 22}
                        textAnchor="middle"
                        fontSize={textSize(13)}
                        fill={i === highlightedBin ? "#235e9a" : EXCEL.text}
                      >
                        {String(r.period ?? r.bin ?? r.label ?? "")}
                        {outputId === "monthly" ? "月" : ""}
                      </text>
                    ),
                )}
              </>
            )}
            {!rose && (
              <>
                <text
                  x={(L + R) / 2}
                  y={dualAxis ? B + 46 : h - 4}
                  textAnchor="middle"
                  fontSize={textSize(13)}
                  fontWeight="600"
                  fill="#1f2937"
                >
                  {outputId === "monthly" || outputId === "density"
                    ? "月份"
                    : outputId === "hourly" || outputId === "monthly-hourly"
                      ? "时段 (h)"
                      : outputId === "frequency"
                        ? "风速区间 (m/s)"
                        : outputId === "turbulence"
                          ? "风速 (m/s)"
                          : outputId === "weibull"
                            ? "风速 (m/s)"
                            : ""}
                </text>
                {dualAxis ? (
                  <>
                    <text
                      x={L}
                      y={T - 11}
                      textAnchor="start"
                      fontSize={axisSize}
                      fontWeight="600"
                      data-color-key={seriesKey(fields[0], 0)}
                      fill={seriesColor(fields[0], 0)}
                    >
                      风速 (m/s)
                    </text>
                    <text
                      x={R}
                      y={T - 11}
                      textAnchor="end"
                      fontSize={axisSize}
                      fontWeight="600"
                      data-color-key={"windPower"}
                      fill={colors[1]}
                    >
                      风功率密度 (W/m²)
                    </text>
                  </>
                ) : (
                  <text
                    transform={`translate(16 ${(T + B) / 2}) rotate(-90)`}
                    textAnchor="middle"
                    fontSize={textSize(13)}
                    fontWeight="600"
                    data-color-key={
                      fields.length ? seriesKey(fields[0], 0) : undefined
                    }
                    fill={
                      fields.length ? seriesColor(fields[0], 0) : EXCEL.text
                    }
                  >
                    {frequencyAxis
                      ? "风速频率 (%)"
                      : outputId === "turbulence"
                        ? "湍流强度"
                        : fields[0] === "mean_speed"
                          ? "风速 (m/s)"
                          : fields[0] === "power_density"
                            ? "风功率密度 (W/m²)"
                            : (names[fields[0]] ?? "")}
                  </text>
                )}
                {effectiveIndex !== null && activeRow && (
                  <g
                    className="ww-chart-hover"
                    data-hover-overlay="true"
                    pointerEvents="none"
                  >
                    <rect
                      x={x(effectiveIndex) - activeBandW / 2}
                      y={T}
                      width={activeBandW}
                      height={Math.max(0, B - T)}
                      fill="var(--ui-sage-soft)"
                      opacity="0.52"
                    />
                    <line
                      x1={x(effectiveIndex)}
                      y1={T}
                      x2={x(effectiveIndex)}
                      y2={B}
                      stroke="var(--ui-sage)"
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                      opacity="0.85"
                    />
                    {fields.map((f, j) => {
                      const raw = activeRow[f];
                      if (raw == null || !Number.isFinite(Number(raw)))
                        return null;
                      const cyVal = y(Number(raw), f);
                      const color = seriesColor(f, j);
                      return (
                        <g key={f}>
                          <circle
                            className="ww-chart-hover-point"
                            cx={x(effectiveIndex)}
                            cy={cyVal}
                            r="9"
                            data-color-key={seriesKey(f, j)}
                            fill={color}
                            opacity="0.2"
                          />
                          <circle
                            cx={x(effectiveIndex)}
                            cy={cyVal}
                            r="5.5"
                            data-color-key={seriesKey(f, j)}
                            fill={color}
                            stroke="#ffffff"
                            strokeWidth="2.5"
                          />
                        </g>
                      );
                    })}
                  </g>
                )}
                {rows.length > 0 && (
                  <rect
                    data-hover-overlay="true"
                    className="ww-plot-hover-surface"
                    x={L}
                    y={T}
                    width={Math.max(0, R - L)}
                    height={Math.max(0, B - T)}
                    fill="transparent"
                    style={onClickIndex ? { cursor: "pointer" } : undefined}
                    onPointerMove={handlePlotPointerMove}
                    onPointerDown={onClickIndex ? handlePlotClick : undefined}
                    onPointerLeave={() => {
                      updateHoverIndex(null);
                      setHover("");
                    }}
                  />
                )}
              </>
            )}
          </svg>
          {!rose && activeRow && effectiveIndex !== null && (
            <div
              className="ww-plot-tooltip"
              style={{
                top: fields.some(
                  (f) =>
                    activeRow[f] != null &&
                    y(Number(activeRow[f]), f) < (T + B) / 2,
                )
                  ? compactPlot
                    ? "36%"
                    : "48%"
                  : compactPlot
                    ? "12%"
                    : "22%",
                left: `${(activeRatio * 100).toFixed(2)}%`,
                transform:
                  activeRatio > 0.5
                    ? "translateX(calc(-100% - 14px))"
                    : "translateX(14px)",
              }}
              role="status"
              aria-live="polite"
            >
              <strong className="ww-plot-tooltip-title">
                {formatKeyLabel(activeRow)}
              </strong>
              {fields.map((f, j) => {
                const raw = activeRow[f];
                if (raw == null || !Number.isFinite(Number(raw))) return null;
                return (
                  <div className="ww-plot-tooltip-row" key={f}>
                    <span className="ww-plot-tooltip-label">
                      <i
                        className="ww-plot-tooltip-dot"
                        style={{ backgroundColor: seriesColor(f, j) }}
                      />
                      {names[f] ?? f}
                    </span>
                    <strong>{formatFieldValue(f, Number(raw))}</strong>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {!compactPlot && fields.length > 0 && (
          <div
            className={`ww-plot-legend${dualAxis ? " is-dual" : ""}`}
            aria-label="图例"
          >
            {renderLegendItems()}
          </div>
        )}
      </div>
      {!hideCaption && !compactPlot && (
        <figcaption className="ww-paper-caption">{title}</figcaption>
      )}
    </figure>
  );
}

export function InteractiveResultView({
  changeTabs,
  run: original,
  output: initial,
  outputId,
  towerName,
  qcCompletenessOnly = false,
  densityStart = readingDefault.densityMinimum,
  exportMode = false,
  roseStyle = "line",
  completenessChannels = [],
  windowControl,
}: {
  changeTabs?: React.ReactNode;
  run: Run;
  output: RunOutput;
  outputId: string;
  towerName?: string;
  qcCompletenessOnly?: boolean;
  densityStart?: number;
  exportMode?: boolean;
  roseStyle?: "line" | "filled";
  completenessChannels?: Channel[];
  windowControl?: React.ReactNode;
}) {
  const turbulence = outputId === "turbulence";
  const localRose = ["annual-rose", "monthly-rose"].includes(outputId);
  const roseKey = localRose && !exportMode ? original.id + "/" + outputId : "";
  const remembered = roseSessions.get(roseKey);
  const [directions, setDirections] = useState<
    { id: string; name: string; height: number }[]
  >([]);
  const [layers, setLayers] = useState<{ id: string; height: number }[]>([]);
  useEffect(() => {
    if (outputId !== "shear" || exportMode) return;
    let active = true;
    const id = original.config.qc_id;
    if (typeof id === "string")
      void api<{
        channels: {
          id: string;
          height: number;
          quantity: string;
          statistic: string;
        }[];
      }>(`/datasets/${id}`)
        .then((d) => {
          if (active)
            setLayers(
              d.channels.filter(
                (c) => c.quantity === "speed" && c.statistic === "mean",
              ),
            );
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [original, outputId, exportMode]);
  const [run, setRun] = useState(remembered?.run ?? original),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const all = exportMode && outputId !== "monthly-rose";
  const [channel, setChannel] = useState(remembered?.channel ?? "");
  const [seriesVisibility, setSeriesVisibility] = useState<
      Record<string, boolean>
    >({}),
    [month, setMonth] = useState(remembered?.month ?? "all");
  const [visibleIec, setVisibleIec] = useState(iecFields);
  const [tiMode, setTiMode] = useState<"rep" | "all">("rep");
  const [densityType, setDensityType] = useState("line");
  const [hoverState, setHoverState] = useState<{
    key: string;
    index: number | null;
  }>({ key: "", index: null });
  const [pinnedState, setPinnedState] = useState<{
    key: string;
    index: number | null;
  }>({ key: "", index: null });
  const [exportOpen, setExportOpen] = useState(false);
  const plotWrapRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [minimumSamples, setMinimumSamples] = useState(
    String(run.config.turbulence_minimum_samples ?? 20),
  );
  const [method, setMethod] = useState(
      String(run.config.weibull_method ?? "mle"),
    ),
    [sectors, setSectors] = useState(
      remembered?.sectors ?? Number(run.config.sectors ?? 16),
    );
  const measurementSnapshot = original.kind === "measured-direction";
  const [roseMetric, setRoseMetric] = useState<RoseMetric>(
    remembered?.metric ??
      (!exportMode && outputId === "annual-rose"
        ? "both"
        : !exportMode || measurementSnapshot
          ? "direction"
          : "energy"),
  );
  const compareRose = localRose && roseMetric === "both";
  const measured = localRose && roseMetric !== "energy";
  useEffect(() => {
    const id = original.config.result_id;
    if (!localRose || measured || exportMode || typeof id !== "string") return;
    let active = true;
    api<{
      channels: {
        id: string;
        name: string;
        height: number;
        quantity: string;
        statistic: string;
      }[];
    }>(`/datasets/${id}`)
      .then((d) => {
        if (active)
          setDirections(
            d.channels.filter(
              (c) => c.quantity === "direction" && c.statistic === "mean",
            ),
          );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [original, localRose, measured, exportMode]);
  const [measuredResponse, setMeasuredResponse] = useState<{
    sectors: number;
    run?: Run;
    error?: string;
  }>();
  const [measuredChannel, setMeasuredChannel] = useState(
    remembered?.measuredChannel ?? "",
  );
  const [retry, setRetry] = useState(0);
  const measuredKey = original.id + "/" + sectors;
  useEffect(() => {
    if (roseKey)
      rememberRose(roseSessions, roseKey, {
        run,
        metric: roseMetric,
        channel,
        measuredChannel,
        sectors,

        month,
      });
  }, [roseKey, run, roseMetric, channel, measuredChannel, sectors, month]);
  useEffect(() => {
    if (
      !measured ||
      measurementSnapshot ||
      exportMode ||
      measuredRuns.has(measuredKey)
    )
      return;
    let active = true;
    loadMeasuredRun(measuredKey, original.id, sectors)
      .then((result) => {
        if (active) setMeasuredResponse({ sectors, run: result });
      })
      .catch((cause: Error) => {
        if (active) setMeasuredResponse({ sectors, error: cause.message });
      });
    return () => {
      active = false;
    };
  }, [
    measured,
    measurementSnapshot,
    exportMode,
    original.id,
    sectors,
    measuredKey,
    retry,
  ]);
  const originalShear = Array.isArray(original.config.shear_channels)
    ? (original.config.shear_channels as string[])
    : [];
  const originalProfile = (initial.summary?.profile ?? []) as {
    height: number;
  }[];
  const [low, setLow] = useState(() =>
      originalProfile.length === 2 ? String(originalProfile[0].height) : "",
    ),
    [high, setHigh] = useState(() =>
      originalProfile.length === 2 ? String(originalProfile[1].height) : "",
    );
  const [shearMode, setShearMode] = useState(
    originalProfile.length === 2 ? "pair" : "profile",
  );
  const chartRun =
    measured && !measurementSnapshot
      ? (measuredRuns.get(measuredKey) ??
        (measuredResponse?.sectors === sectors
          ? measuredResponse.run
          : undefined))
      : run;
  const output =
    (exportMode ? initial : chartRun?.outputs[outputId]) ??
    (measured
      ? {
          title: "实测风向频率",
          method: "measured-direction-frequency",
          status: "unavailable" as const,
          reason:
            measuredResponse?.sectors === sectors
              ? measuredResponse.error
              : "正在统计实测风向…",
        }
      : initial);
  const rows = output.rows ?? [];
  const channels = [
    ...new Set(rows.map((r) => String(r.channel ?? "")).filter(Boolean)),
  ];
  const heights = new Map(
    channels.map((c) => [c, rows.find((r) => r.channel === c)?.height]),
  );
  function heightLabel(c: string) {
    const h = heights.get(c);
    if (h == null || h === "") return c;
    return channels.some((other) => other !== c && heights.get(other) === h)
      ? h + " m · " + c
      : h + " m";
  }
  channels.sort(
    (a, b) => Number(heights.get(b) ?? 0) - Number(heights.get(a) ?? 0),
  );
  const preferred = rows.reduce<Row>(
    (best, row) =>
      Number(row.height ?? 0) > Number(best.height ?? 0) ? row : best,
    rows[0] ?? {},
  ).channel;
  const channelChoice = measured ? measuredChannel : channel;
  const selected =
    (channels.includes(channelChoice) ? channelChoice : "") ||
    (typeof preferred === "string" ? preferred : channels[0]) ||
    "";
  const isCompactFeasibility =
    !exportMode &&
    [
      "monthly",
      "hourly",
      "frequency",
      "weibull",
      "density",
      "turbulence",
    ].includes(outputId);
  const syncKey = `${chartRun?.id ?? original.id}:${outputId}:${selected}:${method}`;
  const hoverIndex = hoverState.key === syncKey ? hoverState.index : null;
  const pinnedIndex = pinnedState.key === syncKey ? pinnedState.index : null;
  const setHoverIndex = (
    next: number | null | ((prev: number | null) => number | null),
  ) =>
    setHoverState((prev) => {
      const current = prev.key === syncKey ? prev.index : null;
      const value = typeof next === "function" ? next(current) : next;
      return { key: syncKey, index: value };
    });
  const setPinnedIndex = (
    next: number | null | ((prev: number | null) => number | null),
  ) =>
    setPinnedState((prev) => {
      const current = prev.key === syncKey ? prev.index : null;
      const value = typeof next === "function" ? next(current) : next;
      return { key: syncKey, index: value };
    });
  const channelsKey = channels.join("\0");

  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [exportOpen]);

  useEffect(() => {
    if (!isCompactFeasibility) return;
    const channelList = channelsKey ? channelsKey.split("\0") : [];
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag && ["INPUT", "SELECT", "TEXTAREA"].includes(tag)) return;
      if (event.key === "Escape") {
        setExportOpen(false);
        setPinnedState({ key: "", index: null });
        setHoverState({ key: "", index: null });
        return;
      }
      if (
        (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
        channelList.length > 1
      ) {
        const currentIndex = channelList.indexOf(selected);
        if (currentIndex < 0) return;
        const nextIndex =
          (currentIndex +
            (event.key === "ArrowRight" ? 1 : -1) +
            channelList.length) %
          channelList.length;
        setChannel(channelList[nextIndex]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isCompactFeasibility, channelsKey, selected]);
  const energyRows = run.outputs["annual-rose"]?.rows ?? [];
  const measuredHeight = rows.find((row) => row.channel === selected)?.height;
  const pairedEnergy = energyRows.reduce<Row | undefined>((best, row) => {
    if (!best) return row;
    const score = (item: Row) =>
      item.direction_height === measuredHeight ? 1 : 0;
    return score(row) > score(best) ||
      (score(row) === score(best) && Number(row.height) > Number(best.height))
      ? row
      : best;
  }, undefined);
  const peerRows =
    compareRose && pairedEnergy && Number(run.config.sectors ?? 16) === sectors
      ? energyRows.filter(
          (row) =>
            row.channel === pairedEnergy.channel &&
            row.direction_height === pairedEnergy.direction_height &&
            row.direction_channel === pairedEnergy.direction_channel,
        )
      : [];
  const energyTitle = pairedEnergy
    ? "风能 · WPD-" +
      pairedEnergy.height +
      "m / WD-" +
      pairedEnergy.direction_height +
      "m"
    : "风能";
  const maxRose = Math.max(
    0,
    ...rows
      .filter((row) => row.channel === selected)
      .map((row) => Number(row.frequency) || 0),
    ...peerRows.map((row) => Number(row.energy_frequency) || 0),
  );
  const isRose = outputId.includes("rose"),
    rawCompleteness = outputId === "raw-records",
    completeness = rawCompleteness || outputId === "completeness";
  const fields = turbulence
    ? isCompactFeasibility
      ? tiMode === "all"
        ? ["representative", "mean", "characteristic", ...iecFields]
        : ["representative", ...iecFields]
      : ["mean", "std", "characteristic", "representative", ...iecFields]
    : outputId === "density"
      ? ["density"]
      : ["frequency", "weibull"].includes(outputId)
        ? [
            "frequency",
            "energy_frequency",
            ...(outputId === "weibull" ? ["fitted_frequency"] : []),
          ]
        : ["mean_speed", "power_density"];
  const seriesKey = (c: string, f: string) =>
    JSON.stringify([turbulence ? "ti" : c, f]);
  const isVisible = (c: string, f: string) =>
    iecFields.includes(f)
      ? visibleIec.includes(f)
      : (seriesVisibility[seriesKey(c, f)] ??
        (!turbulence || !["mean", "std", "characteristic"].includes(f)));
  async function recalculate(changes: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const next = await api<Run>(
        outputId === "correlation" ? "/correlations" : "/analysis",
        { ...run.config, ...changes },
      );
      setRun(next);
    } catch (e) {
      setError((e as Error).message);
      if (outputId === "weibull")
        setMethod(String(run.config.weibull_method ?? "mle"));
      setMinimumSamples(String(run.config.turbulence_minimum_samples ?? 20));

      setSectors(Number(run.config.sectors ?? 16));
    } finally {
      setBusy(false);
    }
  }
  async function calculateShear(mode: string, a: string, b: string) {
    if (mode === "profile") {
      if (originalShear.length < 2) {
        setError("请先在风资源分析配置中选择用于回归的实测高度。");
        return;
      }
      await recalculate({ shear_channels: originalShear });
      return;
    }
    if (!a || !b) return;
    const ids = [a, b].map((z) => layers.filter((c) => c.height === Number(z)));
    if (Number(a) >= Number(b) || ids.some((v) => v.length !== 1)) {
      setError("请选择低层小于高层、且每层通道唯一的组合。");
      return;
    }
    await recalculate({ shear_channels: ids.map((v) => v[0].id) });
  }
  if (outputId === "turbulence-hourly" && output.status === "ready") {
    const hourly = rows.filter((r) => r.channel === selected);
    return (
      <section className="ww-panel">
        {channels.length > 1 && (
          <label>
            风速高度{" "}
            <select
              value={selected}
              onChange={(e) => setChannel(e.target.value)}
            >
              {channels.map((c) => (
                <option key={c} value={c}>
                  {heightLabel(c)}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="ww-inline-note">
          {heightLabel(selected)} · 每小时取有效 10
          分钟湍流强度的最大值。仅供核查，不参与 15 m/s 风速档统计。
        </p>
        <DataTable
          key={selected}
          rows={hourly}
          hiddenColumns={["height", "channel"]}
        />
      </section>
    );
  }
  const tiSummary = turbulence
    ? channels.map((c) => {
        const bin = rows.find((r) => r.channel === c && r.bin === 15);
        const overall = (output.summary?.channels as Row[] | undefined)?.find(
          (r) => r.channel === c,
        );
        return {
          高度: heightLabel(c),
          "全时段平均 TI": overall?.mean_ti ?? null,
          "15 m/s 平均 TI": bin?.mean ?? null,
          "15 m/s 代表 TI": bin?.representative ?? null,
          "15 m/s 样本数": bin?.count ?? 0,
          样本状态: !bin?.count
            ? "无样本"
            : bin.sufficient_samples === true
              ? "充足"
              : bin.sufficient_samples === false
                ? "不足"
                : "待核对",
        };
      })
    : [];
  if (completeness && output.status === "ready") {
    const data = rawCompleteness
      ? rows
      : rows.filter((r) => r.raw_records !== undefined);
    const towerId = runTowerName(run, towerName);
    const annualDays = Number(run.config.annual_days ?? 365);
    const tables = [
      {
        title: "实测数据完整率",
        valid: (r: Row) => (rawCompleteness ? r.valid_count : r.raw_valid),
        expected: (r: Row) => (rawCompleteness ? r.expected_count : r.expected),
      },
      {
        title: "实测有效数据完整率",
        valid: (r: Row) => r.qc_valid,
        expected: (r: Row) => r.raw_records,
      },
      {
        title: `完整年有效数据完整率（${annualDays}天基准）`,
        valid: (r: Row) => r.annual_valid,
        expected: (r: Row) => r.annual_expected,
      },
    ];
    return (
      <div>
        {(rawCompleteness
          ? tables.slice(0, 1)
          : qcCompletenessOnly
            ? tables.slice(1, 2)
            : tables
        ).map((t) => {
          const displayedRows = !exportMode
            ? data.filter((row) => {
                const channel = completenessChannels.find(
                  (candidate) => candidate.name === row.channel,
                );
                const name = String(row.channel ?? "");
                const quantity = channel?.quantity ?? row.quantity;
                const statistic = channel?.statistic ?? row.statistic;
                const relevant =
                  t !== tables[0]
                    ? typeof quantity === "string"
                      ? [
                          "speed",
                          "direction",
                          "temperature",
                          "humidity",
                          "pressure",
                        ].includes(quantity)
                      : /anem|vane|wind.?speed|wind.?dir|temperature|humidity|pressure|\b(?:ws|wd|rh)\d*|m\/s|kpa|hpa|\bpa\b|°c|风速|风向|气压|温度|湿度/i.test(
                          name,
                        )
                    : typeof quantity === "string"
                      ? [
                          "speed",
                          "wind_energy",
                          "power_density",
                          "pressure",
                          "temperature",
                        ].includes(quantity)
                      : /anem|wind.?speed|wind.?energy|power.?density|pressure|temperature|m\/s|kpa|hpa|\bpa\b|°c|风速|风能|气压|温度/i.test(
                          name,
                        );
                return (
                  relevant &&
                  (typeof statistic === "string"
                    ? statistic === "mean"
                    : !/(?:^|[\s_-])(?:sd|std(?:dev)?|stdev|min|max)(?:[\s_-]|$)/i.test(
                        name,
                      ))
                );
              })
            : data;
          const table = (
            <DataTable
              rows={displayedRows.map((r) => {
                const expected = t.expected(r);
                const valid = t.valid(r);
                return {
                  塔号: towerId,
                  通道: r.channel,
                  应测数据: expected,
                  实测数据: valid,
                  缺失数据:
                    typeof expected === "number" && typeof valid === "number"
                      ? Math.max(0, expected - valid)
                      : null,
                  完整率:
                    typeof expected === "number" &&
                    expected > 0 &&
                    typeof valid === "number"
                      ? `${((100 * valid) / expected).toFixed(2)}%`
                      : null,
                };
              })}
            />
          );
          if (exportMode)
            return (
              <section key={t.title}>
                <h3>{t.title}</h3>
                {table}
              </section>
            );
          const rates = displayedRows.flatMap((r) => {
            const valid = t.valid(r),
              expected = t.expected(r);
            return typeof valid === "number" &&
              typeof expected === "number" &&
              expected > 0
              ? [(100 * valid) / expected]
              : [];
          });
          const low = Math.min(...rates).toFixed(2),
            high = Math.max(...rates).toFixed(2);
          return (
            <details
              key={t.title}
              open={t !== tables[2]}
              className="ww-chart-data ww-coverage"
            >
              <summary>
                {t.title}{" "}
                <small>
                  {displayedRows.length} 个通道 ·{" "}
                  {rates.length
                    ? low === high
                      ? low + "%"
                      : low + "% – " + high + "%"
                    : "暂无有效分母"}
                </small>
              </summary>
              {table}
            </details>
          );
        })}
      </div>
    );
  }
  if (outputId === "correlation" && !exportMode && output.status === "ready")
    return (
      <div data-active-run={run.id} aria-busy={busy || !!error}>
        <CorrelationBoard
          rows={output.rows ?? []}
          sectors={sectors}
          busy={busy}
          change={(n) => {
            setSectors(n);
            void recalculate({ sectors: n });
          }}
        />
        {error && <p role="alert">{error}</p>}
      </div>
    );
  const custom = [
    "monthly",
    "hourly",
    "frequency",
    "weibull",
    "density",
    "turbulence",
    "annual-rose",
    "monthly-rose",
  ].includes(outputId);
  const hasChartSettings =
    (custom &&
      outputId !== "density" &&
      (channels.length > 1 ||
        isRose ||
        turbulence ||
        outputId === "weibull")) ||
    ["correlation", "shear"].includes(outputId);

  const activeSubset =
    isCompactFeasibility && output.status === "ready"
      ? rows.filter((r) => !selected || r.channel === selected)
      : [];
  const activeMatrix = isCompactFeasibility
    ? buildFeasibilityMatrix(outputId, activeSubset)
    : null;
  const activeHeightText =
    selected && channels.length > 0 ? heightLabel(selected) : "";
  const exportFileBase = [
    towerName || runTowerName(run) || "wind",
    output.title || outputId,
    activeHeightText.replace(/\s+/g, ""),
  ]
    .filter(Boolean)
    .join("_");

  function handleExport(format: "png" | "svg" | "csv") {
    setExportOpen(false);
    if (format === "csv") {
      if (activeMatrix) downloadMatrixCsv(activeMatrix, exportFileBase);
      return;
    }
    const svg = plotWrapRef.current?.querySelector("svg");
    if (!svg) return;
    if (format === "svg") downloadPlotSvg(svg, exportFileBase);
    else void downloadPlotPng(svg, exportFileBase);
  }

  return (
    <div
      data-active-run={chartRun?.id ?? run.id}
      aria-busy={busy || !!error || output.status !== "ready"}
      className={
        isCompactFeasibility
          ? `ww-feasibility-stage ww-no-auto-actions${busy ? " is-recomputing" : ""}`
          : undefined
      }
    >
      {isCompactFeasibility && busy && (
        <span className="ww-recomputing-pill" role="status">
          计算中…
        </span>
      )}
      {turbulence && exportMode && output.status === "ready" && (
        <section className="ww-panel">
          <h3>各高度湍流强度汇总</h3>
          <DataTable rows={tiSummary} continuous />
        </section>
      )}
      {isCompactFeasibility && output.status === "ready" ? (
        <div className="ww-feasibility-toolbar">
          <div className="ww-feasibility-toolbar-left">
            {changeTabs}
            {turbulence && (
              <>
                <div className="ar-tabs" role="group" aria-label="湍流显示模式">
                  <button
                    type="button"
                    aria-pressed={tiMode === "rep"}
                    onClick={() => setTiMode("rep")}
                  >
                    代表 TI（默认）
                  </button>
                  <button
                    type="button"
                    aria-pressed={tiMode === "all"}
                    onClick={() => setTiMode("all")}
                  >
                    含平均 / 特征 TI
                  </button>
                </div>
                <label className="ww-heading-select">
                  <span className="ww-param-name">样本阈值</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    className="ww-compact-num-input"
                    aria-label="样本阈值（条/风速档）"
                    value={minimumSamples}
                    disabled={busy}
                    onChange={(e) => setMinimumSamples(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                      if (e.key === "Escape") {
                        e.currentTarget.value = String(
                          run.config.turbulence_minimum_samples ?? 20,
                        );
                        setMinimumSamples(e.currentTarget.value);
                        e.currentTarget.blur();
                      }
                    }}
                    onBlur={(e) => {
                      const input = e.currentTarget;
                      const saved = Number(
                        run.config.turbulence_minimum_samples ?? 20,
                      );
                      if (!input.validity.valid) {
                        setMinimumSamples(String(saved));
                        return;
                      }
                      if (input.valueAsNumber !== saved)
                        void recalculate({
                          turbulence_minimum_samples: input.valueAsNumber,
                        });
                    }}
                  />
                </label>
              </>
            )}
            {outputId === "weibull" && (
              <label className="ww-heading-select">
                <span className="ww-param-name">拟合算法</span>
                <select
                  aria-label="拟合算法"
                  disabled={busy}
                  value={method}
                  onChange={(e) => {
                    const nextMethod = e.target.value;
                    setMethod(nextMethod);
                    void recalculate({ weibull_method: nextMethod });
                  }}
                >
                  {Object.entries(weibullMethods).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!changeTabs && outputId === "frequency" && activeHeightText && (
              <span className="ww-assessment-meta">
                分析高度 {activeHeightText}
              </span>
            )}
          </div>
          <div className="ww-feasibility-toolbar-right">
            {channels.length > 1 &&
              (channels.length <= 4 ? (
                <div
                  className="ww-height-segmented"
                  role="group"
                  aria-label="风速高度"
                >
                  {channels.map((c) => (
                    <button
                      key={c}
                      type="button"
                      title={c}
                      aria-pressed={selected === c}
                      onClick={() => setChannel(c)}
                    >
                      {heightLabel(c)}
                    </button>
                  ))}
                </div>
              ) : (
                <label className="ww-heading-select">
                  <span className="ww-param-name">风速高度</span>
                  <select
                    aria-label="风速高度"
                    value={selected}
                    onChange={(e) => setChannel(e.target.value)}
                  >
                    {channels.map((c) => (
                      <option key={c} value={c} title={c}>
                        {heightLabel(c)}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            <div className="ww-export-dropdown" ref={exportMenuRef}>
              <button
                type="button"
                className="ww-export-trigger ww-dl-icon"
                aria-label="下载图表或统计明细"
                title="下载图表或统计明细"
                aria-haspopup="menu"
                aria-expanded={exportOpen}
                onClick={() => setExportOpen((prev) => !prev)}
              >
                ↓
              </button>
              {exportOpen && (
                <div className="ww-export-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport("png")}
                  >
                    <span>下载高清图</span>
                    <span>PNG 2×</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport("svg")}
                  >
                    <span>下载矢量图</span>
                    <span>SVG</span>
                  </button>
                  {activeMatrix && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleExport("csv")}
                    >
                      <span>导出统计明细</span>
                      <span>CSV</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
      ) : (
        outputId !== "shear" &&
        ((custom && changeTabs) ||
          hasChartSettings ||
          busy ||
          error ||
          (measured &&
            !chartRun &&
            measuredResponse?.sectors === sectors &&
            measuredResponse.error)) && (
          <div className="ww-panel ww-chart-controls">
            {custom && changeTabs}
            {hasChartSettings && (
              <div className="ww-fields ww-fields-three">
                {localRose && (
                  <label>
                    <span className="ww-param-name">显示内容</span>
                    <select
                      value={roseMetric}
                      onChange={(event) => {
                        const metric = event.target.value as typeof roseMetric;
                        setRoseMetric(metric);

                        if (
                          metric !== "direction" &&
                          sectors !== Number(run.config.sectors ?? 16)
                        )
                          void recalculate({ sectors });
                      }}
                    >
                      {outputId === "annual-rose" && (
                        <option value="both">风向与风能对照</option>
                      )}
                      <option value="direction">实测风向</option>
                      <option value="energy">风能分布</option>
                    </select>
                  </label>
                )}
                {localRose && !measured && (
                  <label>
                    <span className="ww-param-name">风向高度</span>
                    <select
                      disabled={busy}
                      value={String(run.config.direction_channel ?? "")}
                      onChange={(e) =>
                        void recalculate({ direction_channel: e.target.value })
                      }
                    >
                      {directions.map((c) => (
                        <option key={c.id} value={c.id}>
                          WD-{c.height}m · {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {custom && !exportMode && channels.length > 1 && (
                  <label>
                    <span className="ww-param-name">
                      {measured ? "风向高度" : "风速高度"}
                    </span>
                    <select
                      value={selected}
                      onChange={(e) =>
                        (measured ? setMeasuredChannel : setChannel)(
                          e.target.value,
                        )
                      }
                    >
                      {channels.map((c) => (
                        <option key={c} value={c} title={c}>
                          {heightLabel(c)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {turbulence && !exportMode && (
                  <label className="ww-turbulence-threshold">
                    <span className="ww-param-name">样本阈值（条/风速档）</span>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={minimumSamples}
                      disabled={busy}
                      onChange={(e) => setMinimumSamples(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                        if (e.key === "Escape") {
                          e.currentTarget.value = String(
                            run.config.turbulence_minimum_samples ?? 20,
                          );
                          setMinimumSamples(e.currentTarget.value);
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={(e) => {
                        const input = e.currentTarget;
                        const saved = Number(
                          run.config.turbulence_minimum_samples ?? 20,
                        );
                        if (!input.validity.valid) {
                          setMinimumSamples(String(saved));
                          return;
                        }
                        if (input.valueAsNumber !== saved)
                          void recalculate({
                            turbulence_minimum_samples: input.valueAsNumber,
                          });
                      }}
                    />
                  </label>
                )}
                {outputId === "weibull" && (
                  <>
                    <label>
                      <span className="ww-param-name">拟合算法</span>
                      <select
                        disabled={busy}
                        value={method}
                        onChange={(e) => {
                          const nextMethod = e.target.value;
                          setMethod(nextMethod);
                          void recalculate({ weibull_method: nextMethod });
                        }}
                      >
                        {Object.entries(weibullMethods).map(
                          ([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                  </>
                )}
                {(outputId === "correlation" || (isRose && custom)) && (
                  <label>
                    <span className="ww-param-name">方位扇区</span>
                    <select
                      value={sectors}
                      disabled={busy}
                      onChange={(e) => {
                        setSectors(Number(e.target.value));
                        if (!measured || compareRose)
                          void recalculate({ sectors: Number(e.target.value) });
                      }}
                    >
                      {[1, 8, 12, 16, 36]
                        .filter((n) => !isRose || n > 1)
                        .map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                    </select>
                  </label>
                )}
                {isRose && (
                  <>
                    {outputId === "monthly-rose" && (
                      <label>
                        <span className="ww-param-name">月份</span>
                        <select
                          value={month}
                          onChange={(e) => setMonth(e.target.value)}
                        >
                          <option value="all">全年及各月</option>
                          {Array.from({ length: 12 }, (_, i) => (
                            <option key={i} value={i + 1}>
                              {i + 1}月
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </>
                )}
                {outputId === "shear" && (
                  <>
                    <label>
                      <span className="ww-param-name">计算方法</span>
                      <select
                        disabled={busy}
                        value={shearMode}
                        onChange={(event) => {
                          const mode = event.target.value;
                          setShearMode(mode);
                          if (mode === "profile" || (low && high)) {
                            void calculateShear(mode, low, high);
                            return;
                          }
                          const heights = layers
                            .filter(
                              (layer) =>
                                originalShear.includes(layer.id) &&
                                layers.filter(
                                  (other) => other.height === layer.height,
                                ).length === 1,
                            )
                            .map((layer) => layer.height)
                            .sort((a, b) => a - b);
                          if (heights.length > 1) {
                            const a = String(heights[0]);
                            const b = String(heights.at(-1));
                            setLow(a);
                            setHigh(b);
                            void calculateShear(mode, a, b);
                          } else setError("");
                        }}
                      >
                        <option value="profile">
                          幂律回归（使用配置高度）
                        </option>
                        <option value="pair">两高度幂律（指定高度对）</option>
                      </select>
                    </label>
                    {shearMode === "pair" && (
                      <>
                        <label>
                          低层（m）
                          <select
                            disabled={busy}
                            value={low}
                            onChange={(e) => {
                              setLow(e.target.value);
                              void calculateShear("pair", e.target.value, high);
                            }}
                          >
                            <option value="">请选择高度</option>
                            {[
                              ...new Set(layers.map((layer) => layer.height)),
                            ].map((height) => (
                              <option key={height} value={height}>
                                {height} m
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          高层（m）
                          <select
                            disabled={busy}
                            value={high}
                            onChange={(e) => {
                              setHigh(e.target.value);
                              void calculateShear("pair", low, e.target.value);
                            }}
                          >
                            <option value="">请选择高度</option>
                            {[
                              ...new Set(layers.map((layer) => layer.height)),
                            ].map((height) => (
                              <option key={height} value={height}>
                                {height} m
                              </option>
                            ))}
                          </select>
                        </label>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
            {measured &&
              !chartRun &&
              measuredResponse?.sectors === sectors &&
              measuredResponse.error && (
                <div className="ww-chart-actions">
                  <p role="alert">{measuredResponse.error}</p>
                  <button
                    className="ww-button"
                    type="button"
                    onClick={() => {
                      setMeasuredResponse(undefined);
                      setRetry((previous) => previous + 1);
                    }}
                  >
                    重新载入风向
                  </button>
                </div>
              )}
            {busy && <p role="status">正在计算，完成后更新图表…</p>}
            {error && <p role="alert">{error}</p>}
          </div>
        )
      )}
      {measured &&
      !chartRun &&
      !exportMode &&
      !(measuredResponse?.sectors === sectors && measuredResponse.error) ? (
        <div className="ww-simple-empty" role="status">
          正在统计实测风向…
        </div>
      ) : custom && output.status === "ready" ? (
        <>
          {(all ? (channels.length ? channels : [""]) : [selected]).map((c) => {
            let subset = rows.filter(
              (r) =>
                (!c || r.channel === c) &&
                (!isRose ||
                  outputId !== "monthly-rose" ||
                  month === "all" ||
                  Number(r.month) === Number(month)),
            );
            const height = subset[0]?.height ?? "";
            const roseLabel = measured
              ? `风向 · WD-${height}m`
              : `风能 · WPD-${height}m`;
            const showRoseYear = outputId === "monthly-rose" && month === "all";
            const yearRoseRows = showRoseYear
              ? (chartRun?.outputs["annual-rose"]?.rows?.filter(
                  (row) => row.channel === c,
                ) ?? [])
              : [];

            if (turbulence) {
              subset = subset.map((r) => {
                const v = Number(r.bin);
                return {
                  ...r,
                  IEC_A: v > 0 ? 0.16 * (0.75 + 5.6 / v) : null,
                  IEC_B: v > 0 ? 0.14 * (0.75 + 5.6 / v) : null,
                  IEC_C: v > 0 ? 0.12 * (0.75 + 5.6 / v) : null,
                };
              });
            }
            const densityValues = subset
              .map((r) => (r.density == null ? NaN : Number(r.density)))
              .filter((v) => Number.isFinite(v));
            const densityRange = exportMode
              ? {
                  lower: Math.min(densityStart, ...densityValues),
                  upper: Math.max(
                    Math.min(densityStart, ...densityValues) + 0.01,
                    Math.ceil(Math.max(...densityValues) * 20) / 20,
                  ),
                }
              : computeZeroBasedRange(densityValues, 4, 1.08);
            const meanOf = (key: string) => {
              const values = subset
                .map((r) => Number(r[key]))
                .filter(Number.isFinite);
              return values.length
                ? values.reduce((sum, v) => sum + v, 0) / values.length
                : undefined;
            };
            const densityFooter =
              outputId === "density" && densityValues.length
                ? {
                    period: "平均",
                    density:
                      densityValues.reduce((sum, v) => sum + v, 0) /
                      densityValues.length,
                    temperature_c: meanOf("temperature_c"),
                    pressure_pa: meanOf("pressure_pa"),
                  }
                : undefined;
            const table = (
              <DataTable
                rows={subset}
                footer={densityFooter}
                highlightBin={turbulence ? 15 : undefined}
              />
            );
            const fitChannel =
              outputId === "weibull"
                ? ((output.summary?.channels ?? []) as Row[]).find(
                    (v) => v.channel === c,
                  )
                : undefined;

            if (isCompactFeasibility) {
              const kpiItems = buildFeasibilityKpis(
                outputId,
                subset,
                fitChannel,
              );
              const matrix = buildFeasibilityMatrix(outputId, subset);
              const effectiveIndex = hoverIndex ?? pinnedIndex;
              const togglePin = (index: number) =>
                setPinnedIndex((prev) => (prev === index ? null : index));
              const pinnedLabel =
                pinnedIndex !== null &&
                matrix &&
                pinnedIndex >= 0 &&
                pinnedIndex < matrix.dataCount
                  ? outputId === "frequency" || outputId === "weibull"
                    ? `${matrix.columns[pinnedIndex].label} m/s`
                    : matrix.columns[pinnedIndex].label
                  : null;
              const fitMethodLabel =
                outputId === "weibull"
                  ? method === "mle"
                    ? "二参数最大似然法（MLE）"
                    : Object.hasOwn(weibullMethods, method)
                      ? weibullMethods[method as WeibullMethod]
                      : method
                  : undefined;

              return (
                <Fragment key={c}>
                  <section className="ww-panel ww-tier-chart">
                    <div className="ww-assessment-landscape is-compact-chart">
                      {kpiItems.length > 0 && (
                        <div
                          className="ww-assessment-kpis"
                          aria-label="核心统计指标"
                        >
                          {kpiItems.map((item) => (
                            <div key={item.label} className="ww-assessment-kpi">
                              <span>{item.label}</span>
                              <strong>
                                {item.badge ? (
                                  <span className="ww-grade-chip">
                                    {item.value}
                                  </span>
                                ) : (
                                  item.value
                                )}
                                {item.unit && <small>{item.unit}</small>}
                              </strong>
                            </div>
                          ))}
                        </div>
                      )}
                      <div
                        ref={plotWrapRef}
                        className="ww-feasibility-plot-card ww-assessment-landscape-plot is-compact"
                      >
                        <Plot
                          key={`${chartRun?.id ?? original.id}:${outputId}:${c}:${month}:${tiMode}`}
                          rows={subset}
                          fields={fields}
                          hideCaption
                          compactLayout
                          legendFields={fields}
                          title={
                            fields.includes("mean_speed")
                              ? `WS-${height}m / WPD-${height}m`
                              : output.title
                          }
                          outputId={outputId}
                          densityMinimum={densityRange.lower}
                          densityMaximum={densityRange.upper}
                          fit={fitChannel}
                          fitMethod={fitMethodLabel}
                          activeIndex={effectiveIndex}
                          onHoverIndex={setHoverIndex}
                          onClickIndex={togglePin}
                        />
                      </div>
                      {matrix && (
                        <div className="ww-assessment-matrix-card">
                          <div className="ww-side-table-head">
                            <strong>统计明细</strong>
                            <div className="ww-matrix-head-meta">
                              {pinnedLabel ? (
                                <>
                                  <span className="ww-pin-status" role="status">
                                    已锁定 <strong>{pinnedLabel}</strong>
                                  </span>
                                  <button
                                    type="button"
                                    className="ww-pin-clear"
                                    onClick={() => {
                                      setPinnedIndex(null);
                                      setHoverIndex(null);
                                    }}
                                  >
                                    取消锁定
                                  </button>
                                </>
                              ) : (
                                <span>悬停联动 · 点击锁定</span>
                              )}
                            </div>
                          </div>
                          <div className="ww-matrix-scroll">
                            <table className="ww-matrix-table">
                              <caption>{matrix.caption}</caption>
                              <thead>
                                <tr>
                                  <th
                                    scope="col"
                                    className="ww-matrix-sticky-col"
                                  >
                                    {matrix.cornerLabel}
                                  </th>
                                  {matrix.columns.map((col, idx) => {
                                    const isSummary = !!col.isSummary;
                                    const isLinked =
                                      !isSummary && hoverIndex === idx;
                                    const isPinned =
                                      !isSummary && pinnedIndex === idx;
                                    const colClass = isSummary
                                      ? "ww-matrix-total"
                                      : [
                                          "ww-matrix-interactive",
                                          col.isKey ? "ww-col-key" : "",
                                          isLinked ? "ww-col-linked" : "",
                                          isPinned && hoverIndex === null
                                            ? "ww-col-pinned"
                                            : "",
                                          isPinned &&
                                          hoverIndex !== null &&
                                          hoverIndex !== idx
                                            ? "ww-col-pinned-passive"
                                            : "",
                                        ]
                                          .filter(Boolean)
                                          .join(" ");
                                    return (
                                      <th
                                        key={`${col.label}-${idx}`}
                                        scope="col"
                                        className={colClass}
                                        onMouseEnter={
                                          isSummary
                                            ? undefined
                                            : () => setHoverIndex(idx)
                                        }
                                        onMouseLeave={
                                          isSummary
                                            ? undefined
                                            : () =>
                                                setHoverIndex((prev) =>
                                                  prev === idx ? null : prev,
                                                )
                                        }
                                        onClick={
                                          isSummary
                                            ? undefined
                                            : () => togglePin(idx)
                                        }
                                      >
                                        <span className="ww-matrix-th-inner">
                                          {col.label}
                                          {isPinned && (
                                            <i
                                              className="ww-pin-dot"
                                              aria-hidden="true"
                                            />
                                          )}
                                        </span>
                                      </th>
                                    );
                                  })}
                                </tr>
                              </thead>
                              <tbody>
                                {matrix.rows.map((row) => (
                                  <tr key={row.label}>
                                    <th
                                      scope="row"
                                      className="ww-matrix-sticky-col"
                                    >
                                      {row.label}
                                    </th>
                                    {row.values.map((val, idx) => {
                                      const isSummary =
                                        !!matrix.columns[idx]?.isSummary;
                                      const isLinked =
                                        !isSummary && hoverIndex === idx;
                                      const isPinned =
                                        !isSummary && pinnedIndex === idx;
                                      const colClass = isSummary
                                        ? "ww-matrix-total"
                                        : [
                                            "ww-matrix-interactive",
                                            isLinked ? "ww-col-linked" : "",
                                            isPinned && hoverIndex === null
                                              ? "ww-col-pinned"
                                              : "",
                                            isPinned &&
                                            hoverIndex !== null &&
                                            hoverIndex !== idx
                                              ? "ww-col-pinned-passive"
                                              : "",
                                          ]
                                            .filter(Boolean)
                                            .join(" ");
                                      return (
                                        <td
                                          key={idx}
                                          className={colClass}
                                          onMouseEnter={
                                            isSummary
                                              ? undefined
                                              : () => setHoverIndex(idx)
                                          }
                                          onMouseLeave={
                                            isSummary
                                              ? undefined
                                              : () =>
                                                  setHoverIndex((prev) =>
                                                    prev === idx ? null : prev,
                                                  )
                                          }
                                          onClick={
                                            isSummary
                                              ? undefined
                                              : () => togglePin(idx)
                                          }
                                        >
                                          {val}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  </section>
                </Fragment>
              );
            }

            return (
              <Fragment key={c}>
                {!exportMode &&
                  outputId === "density" &&
                  densityValues.length > 0 && (
                    <div className="ww-density-controls">
                      <label>
                        <span className="ww-param-name">图表类型</span>
                        <select
                          aria-label="空气密度图表类型"
                          value={densityType}
                          onChange={(event) =>
                            setDensityType(event.target.value)
                          }
                        >
                          <option value="line">折线图</option>
                          <option value="bar">柱状图</option>
                        </select>
                      </label>
                    </div>
                  )}
                <section className="ww-panel ww-tier-chart">
                  <h3 hidden={!exportMode && (!c || channels.length > 1)}>
                    {measured
                      ? String(subset[0]?.direction_name ?? output.title)
                      : !exportMode && c
                        ? heightLabel(c)
                        : c || output.title}
                  </h3>
                  <div
                    className={
                      all && !turbulence && !showRoseYear
                        ? "ww-chart-table-pair"
                        : undefined
                    }
                  >
                    <div>
                      {isRose ? (
                        <div
                          className={
                            compareRose ? "ww-rose-comparison" : "ww-rose-stack"
                          }
                        >
                          <RoseChart
                            key={`${chartRun?.id ?? original.id}:${outputId}:${month}:${roseMetric}`}
                            rows={showRoseYear ? yearRoseRows : subset}
                            title={
                              showRoseYear ? `全年${roseLabel}` : roseLabel
                            }
                            rose={roseStyle}
                            energy={!measured}
                            radialMax={compareRose ? maxRose : undefined}
                          />
                          {compareRose && (
                            <div>
                              {peerRows.length ? (
                                <RoseChart
                                  rows={peerRows}
                                  title={energyTitle}
                                  rose={roseStyle}
                                  energy
                                  radialMax={maxRose}
                                />
                              ) : (
                                <p>
                                  {busy
                                    ? "正在更新风能分布…"
                                    : "本次计算没有可用的风能分布。"}
                                </p>
                              )}
                            </div>
                          )}
                          {showRoseYear && (
                            <div className="ww-rose-month-grid">
                              {Array.from(
                                { length: 12 },
                                (_, index) => index + 1,
                              ).map((m) => (
                                <RoseChart
                                  compact
                                  key={m}
                                  rows={subset.filter(
                                    (row) => Number(row.month) === m,
                                  )}
                                  title={`${m}月 · ${roseLabel}`}
                                  rose={roseStyle}
                                  energy={!measured}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <Plot
                            key={`${chartRun?.id ?? original.id}:${outputId}:${c}:${month}`}
                            rows={subset}
                            fields={
                              exportMode && turbulence
                                ? ["mean", "representative", ...iecFields]
                                : fields.filter((f) => isVisible(c, f))
                            }
                            hideCaption={!exportMode}
                            legendFields={exportMode ? undefined : fields}
                            onToggle={
                              exportMode || fields.length < 2
                                ? undefined
                                : (f) => {
                                    if (iecFields.includes(f))
                                      setVisibleIec((prev) =>
                                        prev.includes(f)
                                          ? prev.filter((x) => x !== f)
                                          : [...prev, f],
                                      );
                                    else
                                      setSeriesVisibility((prev) => ({
                                        ...prev,
                                        [seriesKey(c, f)]: !isVisible(c, f),
                                      }));
                                  }
                            }
                            title={
                              fields.includes("mean_speed")
                                ? `WS-${height}m / WPD-${height}m`
                                : output.title
                            }
                            outputId={outputId}
                            density={outputId === "density"}
                            densityMinimum={densityRange.lower}
                            densityMaximum={densityRange.upper}
                            densityBars={densityType === "bar"}
                            fit={fitChannel}
                          />
                        </>
                      )}
                    </div>
                    {exportMode ? (
                      turbulence ? null : (
                        <div>{table}</div>
                      )
                    ) : (
                      <details className="ww-chart-data">
                        <summary>
                          {turbulence ? "分风速档统计" : "统计表"} ·{" "}
                          {subset.length} 条
                        </summary>
                        {table}
                      </details>
                    )}
                  </div>
                </section>
              </Fragment>
            );
          })}
          {turbulence &&
            !exportMode &&
            run.outputs["turbulence-hourly"]?.status === "ready" && (
              <HourlyReview
                channel={selected}
                height={heightLabel(selected)}
                rows={run.outputs["turbulence-hourly"].rows ?? []}
              />
            )}
        </>
      ) : (
        <BaseResultView
          changeTabs={changeTabs}
          run={chartRun ?? run}
          output={output}
          outputId={outputId}
          exportMode={exportMode}
          roseStyle={roseStyle}
          windowControl={windowControl}
          shearControls={
            outputId === "shear" && !exportMode ? (
              <>
                <label className="ww-heading-select">
                  <span className="ww-param-name">计算方法</span>
                  <select
                    aria-label="风切变计算方法"
                    disabled={busy}
                    value={shearMode}
                    onChange={(event) => {
                      const mode = event.target.value;
                      setShearMode(mode);
                      if (mode === "profile" || (low && high)) {
                        void calculateShear(mode, low, high);
                        return;
                      }
                      const heights = layers
                        .filter(
                          (layer) =>
                            originalShear.includes(layer.id) &&
                            layers.filter(
                              (other) => other.height === layer.height,
                            ).length === 1,
                        )
                        .map((layer) => layer.height)
                        .sort((a, b) => a - b);
                      if (heights.length > 1) {
                        const a = String(heights[0]);
                        const b = String(heights.at(-1));
                        setLow(a);
                        setHigh(b);
                        void calculateShear(mode, a, b);
                      } else setError("");
                    }}
                  >
                    <option value="profile">幂律回归（使用配置高度）</option>
                    <option value="pair">两高度幂律（指定高度对）</option>
                  </select>
                </label>
                {shearMode === "pair" && (
                  <>
                    <label className="ww-heading-select">
                      <span className="ww-param-name">低层</span>
                      <select
                        disabled={busy}
                        value={low}
                        onChange={(e) => {
                          setLow(e.target.value);
                          void calculateShear("pair", e.target.value, high);
                        }}
                      >
                        <option value="">请选择</option>
                        {[...new Set(layers.map((layer) => layer.height))].map(
                          (height) => (
                            <option key={height} value={height}>
                              {height} m
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <label className="ww-heading-select">
                      <span className="ww-param-name">高层</span>
                      <select
                        disabled={busy}
                        value={high}
                        onChange={(e) => {
                          setHigh(e.target.value);
                          void calculateShear("pair", low, e.target.value);
                        }}
                      >
                        <option value="">请选择</option>
                        {[...new Set(layers.map((layer) => layer.height))].map(
                          (height) => (
                            <option key={height} value={height}>
                              {height} m
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                  </>
                )}
              </>
            ) : undefined
          }
        />
      )}
    </div>
  );
}

function HourlyReview({
  channel,
  height,
  rows,
}: {
  channel: string;
  height: string;
  rows: Row[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="ww-panel ww-chart-data"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>逐小时最大湍流 · {height} · 仅供核查</summary>
      {open && (
        <>
          <p className="ww-inline-note">
            每小时取有效 10 分钟湍流强度的最大值，不参与 15 m/s 风速档统计。
          </p>
          <DataTable
            key={channel}
            rows={rows.filter((row) => row.channel === channel)}
            hiddenColumns={["channel", "height"]}
          />
        </>
      )}
    </details>
  );
}
