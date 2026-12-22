import { useChartColors } from "../../app/chartReading";
import { RoseStyleContext } from "../../app/chartReading";
import { useContext, useState } from "react";
import { RoseChart } from "./RoseChart";

type Row = {
  label: string;
  degrees: number;
  frequency: number;
  energy_frequency?: number | null;
};
export type Roses = { direction: Row[][]; energy: Row[][] };
export type Legend = { name: string; color: string; colorKey?: string }[];
type Visibility = { hidden: number | null; onToggle: (side: number) => void };

export function SourceLegend({
  items,
  hidden,
  onToggle,
}: { items: Legend } & Visibility) {
  return (
    <div className="ww-plot-legend" role="group" aria-label="数据来源">
      {items.map(({ name, color, colorKey }, side) => (
        <button
          key={name}
          type="button"
          aria-pressed={hidden !== side}
          title={
            hidden === side ? "显示" : hidden === null ? "隐藏" : "切换至另一组"
          }
          onClick={() => onToggle(side)}
        >
          <span>
            <i
              data-color-key={
                colorKey ?? (side === 0 ? "windSpeed" : "compareSeries")
              }
              style={{ borderColor: color }}
            />
            {name}
          </span>
        </button>
      ))}
    </div>
  );
}

export function ConcurrentRoses({
  annual,
  months,
  legend,
  hidden,
  onToggle,
}: {
  annual: Roses;
  months?: Roses[];
  legend: Legend;
} & Visibility) {
  const [month, setMonth] = useState(0);
  const [energy, setEnergy] = useState(false);
  const names = legend.map((item) => item.name.replace(/（[AB]）$/, ""));
  const style = useContext(RoseStyleContext);
  const colors = useChartColors();
  function sources(isEnergy: boolean) {
    const palette = [
      isEnergy ? colors.windEnergyRose : colors.windDirection,
      colors.compareSeries,
    ];
    return names.map((name, i) => ({
      color: palette[i],
      colorKey: i
        ? "compareSeries"
        : isEnergy
          ? "windEnergyRose"
          : "windDirection",
      name:
        name +
        (isEnergy ? "风能" : "风向") +
        (names[0] === names[1] ? (i === 0 ? "（A）" : "（B）") : ""),
    }));
  }
  function sourceLegend(isEnergy: boolean) {
    return (
      <SourceLegend
        items={sources(isEnergy)}
        hidden={hidden}
        onToggle={onToggle}
      />
    );
  }
  function plot(
    data: Roses,
    isEnergy: boolean,
    title: string,
    showLegend = true,
  ) {
    const items = sources(isEnergy);
    const pair = isEnergy ? data.energy : data.direction;
    const a = hidden === 0 ? [] : pair[0];
    const b = hidden === 1 ? [] : pair[1];
    return (
      <section key={title}>
        <h3>{title}</h3>
        {showLegend && sourceLegend(isEnergy)}
        {a.length || b.length ? (
          <RoseChart
            rows={a.length ? a : b}
            title={title}
            energy={isEnergy}
            rose={style}
            compact
            colorKey={items[a.length ? 0 : 1].colorKey}
            lineColor={items[a.length ? 0 : 1].color}
            overlay={
              a.length && b.length
                ? { rows: b, color: items[1].color }
                : undefined
            }
          />
        ) : (
          <p className="ww-inline-note">无有效样本</p>
        )}
      </section>
    );
  }
  return (
    <section className="ww-concurrent-distributions">
      <div className="ww-concurrent-grid ww-concurrent-roses">
        {plot(annual, false, "全年风向频率玫瑰")}
        {plot(annual, true, "全年风能频率玫瑰")}
      </div>
      {months && (
        <>
          <div className="ww-chart-actions">
            {!month && (
              <div
                className="ww-rose-metric"
                role="group"
                aria-label="各月玫瑰图指标"
              >
                <button
                  type="button"
                  aria-pressed={!energy}
                  onClick={() => setEnergy(false)}
                >
                  风向频率
                </button>
                <button
                  type="button"
                  aria-pressed={energy}
                  onClick={() => setEnergy(true)}
                >
                  风能频率
                </button>
              </div>
            )}
            <select
              aria-label="玫瑰图月份"
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
            >
              <option value={0}>12 个月</option>
              {months.map((_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1} 月
                </option>
              ))}
            </select>
          </div>
          {!month && sourceLegend(energy)}
          {month ? (
            <div className="ww-concurrent-grid ww-concurrent-roses">
              {plot(months[month - 1], false, month + " 月风向频率玫瑰")}
              {plot(months[month - 1], true, month + " 月风能频率玫瑰")}
            </div>
          ) : (
            <div className="ww-monthly-roses">
              {months.map((data, i) =>
                plot(data, energy, i + 1 + " 月", false),
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
