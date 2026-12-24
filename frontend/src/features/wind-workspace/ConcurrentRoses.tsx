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
  const unifiedItems: Legend = names.map((name, i) => ({
    color: i === 0 ? colors.windDirection : colors.compareSeries,
    colorKey: i === 0 ? "windDirection" : "compareSeries",
    name: name + (names[0] === names[1] ? (i === 0 ? "（A）" : "（B）") : ""),
  }));
  function plot(data: Roses, isEnergy: boolean, title: string) {
    const pair = isEnergy ? data.energy : data.direction;
    const a = hidden === 0 ? [] : pair[0];
    const b = hidden === 1 ? [] : pair[1];
    return (
      <section key={title}>
        <h3>{title}</h3>
        {a.length || b.length ? (
          <RoseChart
            rows={a.length ? a : b}
            title={title}
            energy={isEnergy}
            rose={style}
            compact
            colorKey={unifiedItems[a.length ? 0 : 1].colorKey}
            lineColor={unifiedItems[a.length ? 0 : 1].color}
            overlay={
              a.length && b.length
                ? { rows: b, color: unifiedItems[1].color }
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
      <div className="ww-concurrent-source-bar">
        <SourceLegend
          items={unifiedItems}
          hidden={hidden}
          onToggle={onToggle}
        />
      </div>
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
          {month ? (
            <div className="ww-concurrent-grid ww-concurrent-roses">
              {plot(months[month - 1], false, month + " 月风向频率玫瑰")}
              {plot(months[month - 1], true, month + " 月风能频率玫瑰")}
            </div>
          ) : (
            <div className="ww-monthly-roses">
              {months.map((data, i) => plot(data, energy, i + 1 + " 月"))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
