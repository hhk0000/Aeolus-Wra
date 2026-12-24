import { useChartColors } from "../../app/chartReading";
import { useState } from "react";
import type { PointerEvent } from "react";
import { useChartTextSize } from "./chartText";
import { EXCEL } from "./chartTheme";

type Row = Record<string, unknown>;

/**
 * Excel radar (wind-rose) chart: polygonal rings, 16 compass labels, percent
 * labels along the vertical axis, thin blue line, no markers or centre hole.
 */
export function RoseChart({
  rows,
  title,
  energy = false,
  rose = "line",
  zoom = "1",
  compact = false,
  miniature = false,
  comparison = false,
  radialMax,
  lineColor,
  colorKey,
  overlay,
  activeIndex = null,
  onHoverIndex,
}: {
  rows: Row[];
  title: string;
  energy?: boolean;
  rose?: string;
  zoom?: string;
  compact?: boolean;
  miniature?: boolean;
  comparison?: boolean;
  radialMax?: number;
  lineColor?: string;
  colorKey?: string;
  overlay?: {
    rows: Row[];
    color: string;
    colorKey?: "windEnergyRose" | "compareSeries";
  };
  activeIndex?: number | null;
  onHoverIndex?: (index: number | null) => void;
}) {
  const textSize = useChartTextSize();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const w = 900,
    h = comparison ? 850 : 680,
    cx = 450,
    cy = h / 2;
  const compassSize = textSize(
    miniature ? 54 : comparison ? 25 : compact ? 34 : 18,
  );
  const percentageSize = textSize(
    comparison ? (miniature ? 45 : 22) : compact ? (overlay ? 22 : 30) : 17,
  );
  const labelGap = Math.max(36, Math.ceil(compassSize * 0.85));
  const longestLabel = Math.max(
    1,
    ...rows.map((row) => String(row.label ?? row.degrees ?? "").length),
  );
  const framePadding = 16;
  const labelR = Math.min(
    comparison ? 395 : 316,
    cy - Math.ceil(compassSize * 0.7) - framePadding,
    cx -
      (comparison
        ? miniature
          ? compassSize
          : compassSize * longestLabel * 0.34
        : Math.ceil((longestLabel * compassSize) / 2)) -
      framePadding,
  );
  const maxR = labelR - labelGap;
  const key = energy ? "energy_frequency" : "frequency";
  const c = useChartColors();
  const lineKey = colorKey ?? (energy ? "windEnergyRose" : "windDirection");
  const color = lineColor ?? (energy ? c.windEnergyRose : c.windDirection);
  const rawMax = Math.max(
    0.001,
    ...[...rows, ...(overlay?.rows ?? [])].map((r) => Number(r[key]) || 0),
  );
  const max = Math.max(1, Math.ceil(Math.max(rawMax, radialMax ?? 0) / 5) * 5);
  const point = (a: number, r: number): [number, number] => [
    cx + Math.sin((a * Math.PI) / 180) * r,
    cy - Math.cos((a * Math.PI) / 180) * r,
  ];
  const angleOf = (r: Row) =>
    Number.isFinite(Number(r.degrees)) && r.degrees !== undefined
      ? Number(r.degrees)
      : (360 / Math.max(1, rows.length)) * (Number(r.sector ?? 0) + 0.5);
  if (!rows.length)
    return (
      <div className="ww-simple-empty">
        <p>暂无可绘制的方向数据</p>
      </div>
    );
  const effectiveIndex =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < rows.length
      ? hoveredIndex
      : activeIndex !== null && activeIndex >= 0 && activeIndex < rows.length
        ? activeIndex
        : null;
  const setHoverIdx = (next: number | null) => {
    setHoveredIndex((prev) => (prev === next ? prev : next));
    onHoverIndex?.(next);
  };
  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const svgX = ((event.clientX - box.left) / box.width) * w;
    const svgY = ((event.clientY - box.top) / box.height) * h;
    const dx = svgX - cx;
    const dy = svgY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 10 || dist > labelR + 28) {
      setHoverIdx(null);
      return;
    }
    const deg = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360;
    let best = 0;
    let bestDiff = 360;
    rows.forEach((row, index) => {
      const target = ((angleOf(row) % 360) + 360) % 360;
      const rawDiff = Math.abs(deg - target);
      const diff = Math.min(rawDiff, 360 - rawDiff);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = index;
      }
    });
    setHoverIdx(best);
  };
  const activeRow = effectiveIndex !== null ? rows[effectiveIndex] : null;
  const activeAngle = activeRow ? angleOf(activeRow) : 0;
  const activePoint = activeRow
    ? point(activeAngle, (Number(activeRow[key]) / max) * maxR)
    : null;
  const activeRayEnd = activeRow ? point(activeAngle, maxR) : null;
  const hoverText = activeRow
    ? `${String(activeRow.label ?? `${activeAngle}°`)}: ${Number(activeRow[key]).toFixed(2)}%`
    : "";
  const ringValues = [0.2, 0.4, 0.6, 0.8, 1].map((t) => max * t);
  const ringPoints = (value: number) =>
    rows
      .map((r) => point(angleOf(r), (value / max) * maxR).join(","))
      .join(" ");
  return (
    <figure className={`ww-rose-figure${compact ? " ww-rose-compact" : ""}`}>
      <figcaption>{title}</figcaption>
      <div className="ww-plot-scroll">
        <svg
          viewBox={`0 0 ${w} ${h}`}
          role="img"
          aria-label={title}
          fontFamily={EXCEL.font}
          fontWeight="700"
          paintOrder="stroke"
          stroke="white"
          strokeWidth={miniature ? 2 : 4}
          fontSize={percentageSize}
          className="ww-rose-sector"
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoverIdx(null)}
          style={{
            width: `calc(${Math.max(1, Number(zoom) || 1) * 100}% * var(--ww-plot-scale, 1))`,
            background: "white",
          }}
        >
          {ringValues.map((value) => (
            <g key={value}>
              <polygon
                points={ringPoints(value)}
                fill="none"
                stroke={EXCEL.grid}
                strokeWidth="1"
              />
              {(!miniature || value === max) && (
                <text
                  textAnchor={comparison ? "middle" : "start"}
                  x={
                    comparison
                      ? point(-11.25, (value / max) * (maxR - 10))[0]
                      : cx + 6
                  }
                  y={
                    comparison
                      ? point(-11.25, (value / max) * (maxR - 10))[1] + 5
                      : cy - (value / max) * maxR + (overlay ? 10 : 4)
                  }
                  fontSize={percentageSize}
                  fill={EXCEL.text}
                >
                  {value.toFixed(0)}%
                </text>
              )}
            </g>
          ))}
          {rows.map((r, i) => {
            const a = angleOf(r);
            const end = point(a, maxR);
            return (
              <line
                key={i}
                x1={cx}
                y1={cy}
                x2={end[0]}
                y2={end[1]}
                stroke={EXCEL.grid}
                strokeWidth="1"
              />
            );
          })}
          {rows.map((r, i) => {
            const a = angleOf(r);
            const label = point(a, labelR);
            const isHighlighted = effectiveIndex === i;
            if (
              miniature &&
              i %
                (rows.length === 16
                  ? 2
                  : rows.length === 36
                    ? 9
                    : rows.length === 12
                      ? 3
                      : 1)
            )
              return null;
            if (!miniature && compact && rows.length === 36 && i % 3)
              return null;
            return (
              <text
                key={i}
                x={label[0]}
                y={label[1] + Math.round(compassSize * 0.32)}
                textAnchor="middle"
                fontSize={compassSize}
                data-color-key={isHighlighted ? lineKey : undefined}
                fill={isHighlighted ? color : EXCEL.text}
              >
                {String(r.label ?? a)}
              </text>
            );
          })}
          <g
            data-chart-motion={compact ? undefined : "rose"}
            style={
              { "--ww-rose-origin": `${cx}px ${cy}px` } as React.CSSProperties
            }
          >
            <polygon
              points={rows
                .map((r) =>
                  point(angleOf(r), (Number(r[key]) / max) * maxR).join(","),
                )
                .join(" ")}
              fill={comparison || rose === "filled" ? color : "none"}
              fillOpacity={
                rose === "filled"
                  ? overlay
                    ? 0.18
                    : 0.25
                  : comparison
                    ? 0.16
                    : 0
              }
              data-color-key={lineKey}
              stroke={color}
              strokeWidth={comparison ? (miniature ? 7 : 3.5) : 2}
            />
            {!!overlay?.rows.length && (
              <polygon
                points={overlay.rows
                  .map((r) =>
                    point(angleOf(r), (Number(r[key]) / max) * maxR).join(","),
                  )
                  .join(" ")}
                fill={rose === "filled" ? overlay.color : "none"}
                fillOpacity={rose === "filled" ? 0.18 : 0}
                data-color-key={overlay.colorKey ?? "compareSeries"}
                strokeDasharray={overlay.colorKey ? "18 10" : undefined}
                stroke={overlay.color}
                strokeWidth={overlay.colorKey && miniature ? 8 : 4}
              />
            )}
            {rows.map((r, i) => {
              const a = angleOf(r);
              const p = point(a, (Number(r[key]) / max) * maxR);
              return (
                <circle
                  key={`marker-${i}`}
                  cx={p[0]}
                  cy={p[1]}
                  r={3}
                  data-color-key={lineKey}
                  fill={color}
                />
              );
            })}
          </g>
          {activePoint && activeRayEnd && (
            <g
              className="ww-chart-hover"
              data-hover-overlay="true"
              pointerEvents="none"
            >
              <line
                x1={cx}
                y1={cy}
                x2={activeRayEnd[0]}
                y2={activeRayEnd[1]}
                data-color-key={lineKey}
                stroke={color}
                strokeWidth="2"
                strokeDasharray="5 4"
                opacity="0.65"
              />
              <circle
                className="ww-chart-hover-point"
                cx={activePoint[0]}
                cy={activePoint[1]}
                r={compact ? 11 : 8}
                data-color-key={lineKey}
                fill={color}
                opacity="0.22"
              />
              <circle
                cx={activePoint[0]}
                cy={activePoint[1]}
                r={compact ? 6.5 : 5}
                data-color-key={lineKey}
                fill={color}
                stroke="#ffffff"
                strokeWidth="2.5"
              />
            </g>
          )}
          {rows.map((r, i) => {
            const a = angleOf(r);
            const p = point(a, (Number(r[key]) / max) * maxR);
            return (
              <circle
                key={i}
                cx={p[0]}
                cy={p[1]}
                r={10}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(i)}
              >
                <title>
                  {`${String(r.label)} · ${Number(r[key]).toFixed(2)}%`}
                </title>
              </circle>
            );
          })}
          {!comparison && hoverText && (
            <text
              data-hover-overlay="true"
              x={framePadding}
              y={32}
              fontSize={compact ? 24 : EXCEL.tickSize + 3}
              data-color-key={lineKey}
              fill={color}
            >
              {hoverText}
            </text>
          )}
          {!comparison && (
            <rect
              x="1"
              y="1"
              width={w - 2}
              height={h - 2}
              fill="none"
              stroke={EXCEL.axis}
              strokeWidth="2"
            />
          )}
        </svg>
      </div>
    </figure>
  );
}
