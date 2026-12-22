import { useChartColors } from "../../../app/chartReading";
import { useState } from "react";

export type TypicalYearSeries = {
  year: number;
  label: string;
  values: (number | null)[];
  isTypical: boolean;
  isSelected: boolean;
  isMinVariance: boolean;
};

type Props = {
  monthLabels: string[];
  series: TypicalYearSeries[];
  longTermMonthly?: (number | null)[];
  windowYears: number;
};

const MEAN_KEY = "__long_term_mean__";

function niceTicks(minVal: number, maxVal: number, count = 5): number[] {
  const span = Math.max(maxVal - minVal, 0.4);
  const rawStep = span / (count - 1);
  const mag = 10 ** Math.floor(Math.log10(rawStep));
  const norm = rawStep / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const low = Math.max(0, Math.floor(minVal / step) * step);
  const high = Math.ceil(maxVal / step) * step;
  const ticks: number[] = [];
  for (let v = low; v <= high + step * 0.001; v += step) {
    ticks.push(Number(v.toFixed(4)));
  }
  return ticks.length >= 2 ? ticks : [0, 1];
}

export default function TypicalYearMonthlyChart({
  monthLabels,
  series,
  longTermMonthly,
  windowYears,
}: Props) {
  const colors = useChartColors();
  const seriesColors = [
    colors.windSpeed,
    colors.windDirection,
    colors.windEnergyRose,
    colors.windPower,
    colors.iecB,
    colors.iecC,
    colors.tiMean,
    colors.tiStd,
    colors.tiCharacteristic,
    colors.fitLine,
  ];
  const [showDefaultsOnly, setShowDefaultsOnly] = useState(false);
  const [visibility, setVisibility] = useState(
    () => new Map<string, boolean>(),
  );
  const [pointerIndex, setPointerIndex] = useState<number | null>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const hoverIndex = pointerIndex ?? focusIndex;

  const hasLongTerm = Boolean(
    longTermMonthly && longTermMonthly.some((v) => typeof v === "number"),
  );
  if (!series.length && !hasLongTerm) {
    return (
      <section
        className="ww-typical-monthly-chart"
        aria-label="平风年各月平均风速对比"
      >
        <h3>平风年各月平均风速对比</h3>
        <p className="ww-inline-note">当前统计时期没有可显示的月均风速。</p>
      </section>
    );
  }

  const minVarianceYear = series.find((item) => item.isMinVariance)?.year;
  const isVisible = (item: TypicalYearSeries) =>
    visibility.get(String(item.year)) ??
    (showDefaultsOnly ? item.year === minVarianceYear : item.isTypical);
  const toggleKey = (key: string, shown: boolean) => {
    setVisibility((prev) => new Map(prev).set(key, !shown));
  };
  const resetVisibility = () => {
    setShowDefaultsOnly(true);
    setVisibility(new Map());
  };
  const showLongTerm = hasLongTerm && (visibility.get(MEAN_KEY) ?? true);

  const visibleValues: number[] = [];
  series.forEach((item) => {
    if (isVisible(item)) {
      item.values.forEach((v) => {
        if (typeof v === "number" && Number.isFinite(v)) visibleValues.push(v);
      });
    }
  });
  if (showLongTerm && longTermMonthly) {
    longTermMonthly.forEach((v) => {
      if (typeof v === "number" && Number.isFinite(v)) visibleValues.push(v);
    });
  }

  const minVal = visibleValues.length ? Math.min(...visibleValues) : 0;
  const maxVal = visibleValues.length ? Math.max(...visibleValues) : 5;
  const ticks = niceTicks(Math.max(0, minVal - 0.3), maxVal + 0.3, 5);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];

  const width = 760;
  const height = 280;
  const pad = { top: 18, right: 24, bottom: 38, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const monthCount = Math.max(monthLabels.length, 1);

  const xOf = (idx: number) =>
    monthCount === 1
      ? pad.left + plotW / 2
      : pad.left + (idx / (monthCount - 1)) * plotW;
  const yOf = (val: number) =>
    pad.top + plotH - ((val - yMin) / Math.max(yMax - yMin, 1e-6)) * plotH;

  const buildPath = (values: (number | null)[]) => {
    let d = "";
    values.forEach((v, idx) => {
      if (typeof v !== "number" || !Number.isFinite(v)) return;
      const cmd = d && values[idx - 1] != null ? "L" : "M";
      d += `${cmd}${xOf(idx).toFixed(1)},${yOf(v).toFixed(1)} `;
    });
    return d.trim();
  };

  return (
    <section
      className="ww-typical-monthly-chart"
      aria-label="平风年各月平均风速对比"
    >
      <div className="ww-typical-chart-head">
        <h3>平风年各月平均风速对比</h3>
        <button
          type="button"
          className="ww-typical-chart-reset"
          onClick={resetVisibility}
        >
          一键默认
        </button>
      </div>
      <div
        className="ww-typical-chart-legend"
        role="group"
        aria-label="月均风速图例"
      >
        {hasLongTerm && (
          <button
            type="button"
            className="ww-typical-legend-item"
            aria-pressed={showLongTerm}
            onClick={() => toggleKey(MEAN_KEY, showLongTerm)}
          >
            <i
              className="ww-typical-swatch is-dashed"
              style={{ borderColor: colors.meanLine }}
              aria-hidden="true"
            />
            <span>{windowYears} 年月均值</span>
          </button>
        )}
        {series.map((item, idx) => {
          const color = seriesColors[idx % seriesColors.length];
          const shown = isVisible(item);
          return (
            <button
              key={item.year}
              type="button"
              className="ww-typical-legend-item"
              aria-pressed={shown}
              onClick={() => toggleKey(String(item.year), shown)}
            >
              <i
                className="ww-typical-swatch"
                style={{ backgroundColor: color }}
                aria-hidden="true"
              />
              <span>{item.label}</span>
              {item.isMinVariance && <small>方差最小</small>}
            </button>
          );
        })}
      </div>

      <div className="ww-typical-chart-stage">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="ww-typical-chart-svg"
          role="img"
          aria-label="平风年各月平均风速折线图"
          onMouseLeave={() => setPointerIndex(null)}
        >
          {ticks.map((t) => {
            const y = yOf(t);
            return (
              <g key={t}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="var(--ww-grid-line, #e5e7eb)"
                  strokeWidth={1}
                />
                <text
                  x={pad.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  fontSize={11}
                  fill="var(--ww-muted, #6b7280)"
                >
                  {t.toFixed(1)}
                </text>
              </g>
            );
          })}

          <line
            x1={pad.left}
            y1={pad.top}
            x2={pad.left}
            y2={pad.top + plotH}
            stroke="var(--ww-axis-line, #9ca3af)"
            strokeWidth={1}
          />
          <line
            x1={pad.left}
            y1={pad.top + plotH}
            x2={width - pad.right}
            y2={pad.top + plotH}
            stroke="var(--ww-axis-line, #9ca3af)"
            strokeWidth={1}
          />

          <text
            x={14}
            y={pad.top + plotH / 2}
            textAnchor="middle"
            fontSize={11}
            fill="var(--ww-muted, #6b7280)"
            transform={`rotate(-90 14 ${pad.top + plotH / 2})`}
          >
            平均风速 (m/s)
          </text>

          {monthLabels.map((label, idx) => (
            <text
              key={label}
              x={xOf(idx)}
              y={height - 12}
              textAnchor="middle"
              fontSize={11}
              fill="var(--ww-muted, #6b7280)"
            >
              {label}
            </text>
          ))}

          {hoverIndex !== null && (
            <line
              x1={xOf(hoverIndex)}
              y1={pad.top}
              x2={xOf(hoverIndex)}
              y2={pad.top + plotH}
              stroke="var(--ww-axis-line, #9ca3af)"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
          )}

          {showLongTerm && longTermMonthly && (
            <path
              d={buildPath(longTermMonthly)}
              fill="none"
              stroke={colors.meanLine}
              strokeWidth={2}
              strokeDasharray="6 4"
            />
          )}

          {series.map((item, idx) => {
            if (!isVisible(item)) return null;
            const color = seriesColors[idx % seriesColors.length];
            const path = buildPath(item.values);
            if (!path) return null;
            return (
              <g key={item.year}>
                <path
                  d={path}
                  fill="none"
                  stroke={color}
                  strokeWidth={item.isSelected ? 2.8 : 1.8}
                  strokeOpacity={item.isSelected ? 1 : 0.85}
                />
                {item.values.map((v, mIdx) => {
                  if (typeof v !== "number" || !Number.isFinite(v)) return null;
                  const showDot = item.isSelected || hoverIndex === mIdx;
                  if (!showDot) return null;
                  return (
                    <circle
                      key={mIdx}
                      cx={xOf(mIdx)}
                      cy={yOf(v)}
                      r={hoverIndex === mIdx ? 4 : 3}
                      fill={color}
                      stroke="#ffffff"
                      strokeWidth={1.2}
                    />
                  );
                })}
              </g>
            );
          })}

          {monthLabels.map((_, idx) => {
            const left = idx === 0 ? pad.left : (xOf(idx - 1) + xOf(idx)) / 2;
            const right =
              idx === monthCount - 1
                ? width - pad.right
                : (xOf(idx) + xOf(idx + 1)) / 2;
            return (
              <rect
                key={idx}
                x={left}
                y={pad.top}
                width={Math.max(1, right - left)}
                height={plotH}
                fill="transparent"
                className="ww-typical-month-hit"
                onMouseEnter={() => setPointerIndex(idx)}
                tabIndex={0}
                aria-label={monthLabels[idx]}
                onFocus={(event) => {
                  if (event.currentTarget.matches(":focus-visible")) {
                    setPointerIndex(null);
                    setFocusIndex(idx);
                  }
                }}
                onBlur={() => setFocusIndex(null)}
              />
            );
          })}
        </svg>

        {hoverIndex !== null && (
          <div className="ww-typical-chart-tooltip" role="status">
            <strong>{monthLabels[hoverIndex]}</strong>
            {showLongTerm &&
              longTermMonthly &&
              typeof longTermMonthly[hoverIndex] === "number" && (
                <div>
                  <span
                    className="ww-typical-swatch is-dashed"
                    style={{ borderColor: colors.meanLine }}
                  />
                  <span>{windowYears} 年月均值</span>
                  <b>{longTermMonthly[hoverIndex]!.toFixed(2)} m/s</b>
                </div>
              )}
            {series.map((item, idx) => {
              if (!isVisible(item)) return null;
              const val = item.values[hoverIndex];
              if (typeof val !== "number") return null;
              const color = seriesColors[idx % seriesColors.length];
              return (
                <div key={item.year}>
                  <span
                    className="ww-typical-swatch"
                    style={{ backgroundColor: color }}
                  />
                  <span>{item.label}</span>
                  <b>{val.toFixed(2)} m/s</b>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
