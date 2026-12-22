import { useContext, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { RoseStyleContext, useChartColors } from "../../../app/chartReading";
import { DataTable } from "../BaseResultView";
import { RoseChart } from "../RoseChart";
import { download, rasterize } from "../reportDownload";
import { copyFigure } from "../reportSnapshot";
import { aggregateQuarterRoseRows, type Result } from "./assessmentModel";

type Row = Record<string, unknown>;

function RoseDownload({
  chart,
  filename,
}: {
  chart: React.ReactNode;
  filename: string;
}) {
  const source = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save() {
    setFailed(false);
    try {
      flushSync(() => setBusy(true));
      const svg = source.current!.querySelector("svg")!;
      const copy = copyFigure(svg, filename).querySelector("svg")!;
      const png = await rasterize(copy, 2400);
      download(png, filename + ".png");
      setDone(true);
      window.setTimeout(() => setDone(false), 1500);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="ww-rose-png"
        disabled={busy || done}
        aria-label={"下载 " + filename + " PNG"}
        title={filename + ".png"}
        onClick={() => void save()}
      >
        {busy ? "生成中…" : done ? "✓" : failed ? "重试" : "↓"}
      </button>
      {busy && (
        <div hidden ref={source}>
          {chart}
        </div>
      )}
    </>
  );
}

function RosePair({
  heightLabel,
  direction,
  energy,
  title,
  rose,
  small = false,
  onExpand,
}: {
  heightLabel: string;
  direction?: Row[];
  energy?: Row[];
  title: string;
  rose: "line" | "filled";
  small?: boolean;
  onExpand?: () => void;
}) {
  const colors = useChartColors();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(
    0,
    ...(direction ?? []).map((r) => Number(r.frequency) || 0),
    ...(energy ?? []).map((r) => Number(r.energy_frequency) || 0),
  );
  return (
    <div className="ww-rose-duo">
      {[direction, energy].map((rows, i) => {
        if (!rows) return null;
        const name = i ? "风能占比" : "风向频率";
        const field = i ? "energy_frequency" : "frequency";
        const color = i ? colors.windEnergyRose : colors.windDirection;
        const peak = rows.reduce<Row | undefined>(
          (best, row) =>
            !best || Number(row[field]) > Number(best[field]) ? row : best,
          undefined,
        );
        const reading = hover === null ? peak : (rows[hover] ?? peak);
        const hasValid = rows.some((r) => r[field] != null);
        return hasValid ? (
          <div
            key={i}
            className="ww-rose-item"
            onClick={(e) => {
              if (!(e.target as Element).closest("button")) onExpand?.();
            }}
            style={{ color }}
          >
            <RoseChart
              comparison
              lineColor={color}
              rows={rows}
              title={title + " · " + name}
              rose={rose}
              energy={!!i}
              compact
              miniature={small}
              radialMax={max}
              activeIndex={hover}
              onHoverIndex={setHover}
            />
            <div className="ww-rose-reading">
              {hover === null && !small && (i ? "主风能方向　" : "主风向　")}
              {reading && Number(reading[field]) > 0
                ? `${String(reading.label)} · ${Number(reading[field]).toFixed(2)}%`
                : hover === null
                  ? "无主导方向"
                  : `${String(reading?.label ?? "—")} · 0.00%`}
            </div>
            <RoseDownload
              filename={[title, name, heightLabel, `${rows.length}扇区`].join(
                "_",
              )}
              chart={
                <RoseChart
                  comparison
                  compact
                  rows={rows}
                  lineColor={color}
                  title={title + " · " + name}
                  energy={!!i}
                  rose={rose}
                  radialMax={max}
                />
              }
            />
            {onExpand && (
              <button
                type="button"
                className="ww-rose-expand"
                aria-label={"放大" + title + name}
                onClick={onExpand}
              >
                ↗
              </button>
            )}
          </div>
        ) : (
          <div key={i} className="ww-rose-missing">
            {name}有效资料不足
          </div>
        );
      })}
    </div>
  );
}

export default function AssessmentRoseComparison({
  result,
  heightMeters,
}: {
  result: Result;
  heightMeters: number;
}) {
  const rose = useContext(RoseStyleContext);
  const [wd, setWd] = useState(true);
  const [we, setWe] = useState(true);
  const [monthly, setMonthly] = useState(true);
  const [layout, setLayout] = useState("compact");
  const [tableKey, setTableKey] = useState("year");
  const dialog = useRef<HTMLDialogElement>(null);
  const [focus, setFocus] = useState(0);

  const dirChart = result.charts.find((c) => c.title === "风向频率玫瑰图");
  const energyChart = result.charts.find((c) => c.title === "风能频率玫瑰图");
  const annualDir = dirChart?.rows ?? [];
  const annualEnergy = energyChart?.rows ?? [];
  const monthlyDir = result.monthly_roses?.frequency;
  const monthlyEnergy = result.monthly_roses?.energy_frequency;
  const hasPeriods = Boolean(monthlyDir?.length || monthlyEnergy?.length);
  const heightLabel = `${heightMeters}m`;

  const periods = [
    { key: "year", title: "全年" },
    ...(hasPeriods
      ? Array.from({ length: monthly ? 12 : 4 }, (_, i) => ({
          key: (monthly ? "m" : "q") + (i + 1),
          title: monthly ? `${i + 1} 月` : `第${"一二三四"[i]}季度`,
        }))
      : []),
  ];

  const groups = periods.map(({ key, title }) => {
    let direction: Row[] | undefined;
    let energy: Row[] | undefined;
    if (key === "year") {
      direction = wd ? annualDir : undefined;
      energy = we ? annualEnergy : undefined;
    } else if (key.startsWith("m")) {
      const mIdx = Number(key.slice(1)) - 1;
      direction = wd ? (monthlyDir?.[mIdx] ?? []) : undefined;
      energy = we ? (monthlyEnergy?.[mIdx] ?? []) : undefined;
    } else {
      const qIdx = Number(key.slice(1)) - 1;
      direction = wd
        ? aggregateQuarterRoseRows(monthlyDir, qIdx, "frequency")
        : undefined;
      energy = we
        ? aggregateQuarterRoseRows(monthlyEnergy, qIdx, "energy_frequency")
        : undefined;
    }
    return { key, title, direction, energy };
  });

  function expand(index: number) {
    setFocus(index);
    dialog.current?.showModal();
  }

  const activeTableGroup =
    groups.find((g) => g.key === tableKey) ?? groups[0] ?? null;
  const sectorCount = Math.max(
    activeTableGroup?.direction?.length ?? 0,
    activeTableGroup?.energy?.length ?? 0,
  );
  const tableRows: Row[] = Array.from({ length: sectorCount }, (_, i) => {
    const d = activeTableGroup?.direction?.[i];
    const e = activeTableGroup?.energy?.[i];
    return {
      方位: d?.label ?? e?.label ?? "—",
      ...(wd ? { "风向频率 (%)": d?.frequency ?? "—" } : {}),
      ...(we ? { "风能占比 (%)": e?.energy_frequency ?? "—" } : {}),
    };
  });

  if (!annualDir.length && !annualEnergy.length) {
    return <p className="ww-inline-note">当前资料无法生成风向与风能玫瑰图。</p>;
  }

  return (
    <div className="ww-rose-board">
      <div className="ww-rose-toolbar">
        <div className="ww-rose-options">
          <label>
            <input
              type="checkbox"
              checked={wd}
              onChange={(e) => {
                setWd(e.target.checked);
                if (!e.target.checked) setWe(true);
              }}
            />
            风向频率
          </label>
          <label>
            <input
              type="checkbox"
              checked={we}
              onChange={(e) => {
                setWe(e.target.checked);
                if (!e.target.checked) setWd(true);
              }}
            />
            风能占比
          </label>
        </div>
        <div className="ww-fields">
          <span className="ww-param-readonly" aria-label="中尺度高度">
            <span className="ww-param-name">中尺度高度</span>
            <strong>{heightMeters} m</strong>
          </span>
          <span className="ww-param-readonly" aria-label="方位扇区">
            <span className="ww-param-name">方位扇区</span>
            <strong>{annualDir.length || annualEnergy.length || 16}</strong>
          </span>
        </div>
      </div>

      <RosePair
        {...groups[0]}
        heightLabel={heightLabel}
        rose={rose}
        onExpand={() => expand(0)}
      />

      {hasPeriods && (
        <>
          <div className="ww-rose-options">
            <h3>分时段对比</h3>
            {["季度", "月份"].map((label, i) => (
              <button
                type="button"
                key={label}
                aria-pressed={monthly === !!i}
                onClick={() => {
                  setMonthly(!!i);
                  setTableKey("year");
                }}
              >
                {label}
              </button>
            ))}
            <select
              aria-label="图表布局"
              value={layout}
              onChange={(e) => setLayout(e.target.value)}
            >
              <option value="compact">紧凑</option>
              <option value="standard">标准</option>
              <option value="large">放大</option>
            </select>
          </div>
          <div
            className={
              "ww-rose-periods " + layout + (monthly ? " monthly" : "")
            }
          >
            {groups.slice(1).map((g, index) => (
              <section key={g.key}>
                <RosePair
                  {...g}
                  heightLabel={heightLabel}
                  rose={rose}
                  small={layout !== "large"}
                  onExpand={() => expand(index + 1)}
                />
              </section>
            ))}
          </div>
        </>
      )}

      {tableRows.length > 0 && (
        <details>
          <summary>扇区统计表 · {sectorCount} 扇区</summary>
          {groups.length > 1 && (
            <div className="ww-rose-options">
              统计时段
              <select
                aria-label="统计表时段"
                value={activeTableGroup?.key ?? "year"}
                onChange={(e) => setTableKey(e.target.value)}
              >
                {groups.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.title}
                  </option>
                ))}
              </select>
            </div>
          )}
          <DataTable key={activeTableGroup?.key} rows={tableRows} continuous />
        </details>
      )}

      <dialog
        className="ww-rose-dialog"
        ref={dialog}
        aria-label="放大玫瑰图"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <div className="ww-rose-options">
          <h3>
            {groups[focus]?.title} · {heightMeters} m ·{" "}
            {annualDir.length || annualEnergy.length || 16} 扇区
          </h3>
          <button type="button" onClick={() => dialog.current?.close()}>
            关闭 ×
          </button>
        </div>
        {groups[focus] && (
          <RosePair {...groups[focus]} heightLabel={heightLabel} rose={rose} />
        )}
      </dialog>
    </div>
  );
}
