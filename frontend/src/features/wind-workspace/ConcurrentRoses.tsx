import { useChartColors } from "../../app/chartReading";
import { RoseStyleContext } from "../../app/chartReading";
import { useContext, useRef, useState } from "react";
import { RoseChart } from "./RoseChart";
import { downloadPlotPng } from "./feasibilityChartUtils";
import "./mesoscale/assessmentRose.css";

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
    <div
      className="ww-plot-legend ww-static-legend"
      role="group"
      aria-label="数据来源"
    >
      {items.map(({ name, color, colorKey }, side) => (
        <span
          key={name}
          style={{
            opacity: hidden === side ? 0.35 : 1,
            cursor: "pointer",
          }}
          onClick={() => onToggle(side)}
        >
          <i
            data-color-key={
              colorKey ?? (side === 0 ? "windDirection" : "compareSeries")
            }
            style={{
              borderColor: color,
              borderTopStyle: side === 1 ? "dashed" : "solid",
            }}
          />
          {name}
        </span>
      ))}
    </div>
  );
}

function aggregateQuarter(months: Roses[], quarterIdx: number): Roses {
  const slice = months.slice(quarterIdx * 3, quarterIdx * 3 + 3);
  const avgPair = (kind: "direction" | "energy") =>
    [0, 1].map((side) => {
      const lists = slice.map((m) => m[kind][side]).filter((a) => a.length > 0);
      if (!lists.length) return [];
      const base = lists[0];
      return base.map((row, idx) => {
        const vals = lists
          .map((l) => Number(l[idx]?.frequency))
          .filter(Number.isFinite);
        return {
          ...row,
          frequency: vals.length
            ? vals.reduce((s, v) => s + v, 0) / vals.length
            : 0,
        };
      });
    });
  return { direction: avgPair("direction"), energy: avgPair("energy") };
}

function unifiedRoseMax(items: { pair: Row[][] }[]) {
  const vals = items.flatMap((it) =>
    it.pair.flatMap((rows) => rows.map((r) => Number(r.frequency) || 0)),
  );
  return Math.ceil(Math.max(1, ...vals) / 5) * 5;
}

function peakLabel(rows: Row[]) {
  if (!rows.length) return "—";
  const best = rows.reduce((a, b) =>
    Number(b.frequency) > Number(a.frequency) ? b : a,
  );
  return `${best.label} ${Number(best.frequency).toFixed(1)}%`;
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
  const [period, setPeriod] = useState<0 | 1 | 2>(0); // 0=全年, 1=季度, 2=月份
  const [energy, setEnergy] = useState(false);
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const modalPlotRef = useRef<HTMLDivElement>(null);

  const names = legend.map((item) => item.name.replace(/（[AB]）$/, ""));
  const style = useContext(RoseStyleContext);
  const colors = useChartColors();

  // 统一双源配色：源 A（测风塔）蓝色实线，源 B（中尺度）暖橙虚线，风向与风能绝不同色混淆
  const dualPalette: [string, string] = [
    colors.windDirection,
    colors.compareSeries,
  ];
  const dualColorKeys: [string, string] = ["windDirection", "compareSeries"];
  const sourceItems: Legend = names.map((name, i) => ({
    color: dualPalette[i],
    colorKey: dualColorKeys[i],
    name: name + (names[0] === names[1] ? (i === 0 ? "（A）" : "（B）") : ""),
  }));

  const cards =
    period === 0
      ? [
          {
            title: "全年风向频率玫瑰",
            isEnergy: false,
            pair: annual.direction,
          },
          {
            title: "全年风能频率玫瑰",
            isEnergy: true,
            pair: annual.energy,
          },
        ]
      : period === 1 && months
        ? [0, 1, 2, 3].map((q) => {
            const agg = aggregateQuarter(months, q);
            return {
              title: `第${"一二三四"[q]}季度 · ${energy ? "风能" : "风向"}`,
              isEnergy: energy,
              pair: energy ? agg.energy : agg.direction,
            };
          })
        : (months ?? []).map((m, idx) => ({
            title: `${idx + 1} 月`,
            isEnergy: energy,
            pair: energy ? m.energy : m.direction,
          }));

  const maxRadial = unifiedRoseMax(cards);
  const focused = focusIdx === null ? null : cards[focusIdx];

  function stepModal(delta: number) {
    if (!cards.length) return;
    setFocusIdx((prev) => ((prev ?? 0) + delta + cards.length) % cards.length);
  }

  function renderRose(
    card: { title: string; isEnergy: boolean; pair: Row[][] },
    small: boolean,
    radialMax: number,
  ) {
    const a = hidden === 0 ? [] : card.pair[0];
    const b = hidden === 1 ? [] : card.pair[1];
    if (!a.length && !b.length) {
      return <p className="ww-inline-note">无有效样本</p>;
    }
    return (
      <RoseChart
        rows={a.length ? a : b}
        title={card.title}
        energy={card.isEnergy}
        rose={style}
        compact
        comparison
        miniature={small}
        radialMax={radialMax}
        colorKey={a.length ? dualColorKeys[0] : dualColorKeys[1]}
        lineColor={a.length ? dualPalette[0] : dualPalette[1]}
        overlay={
          a.length && b.length
            ? {
                rows: b,
                color: dualPalette[1],
                colorKey: "compareSeries",
              }
            : undefined
        }
      />
    );
  }

  return (
    <section className="ww-concurrent-distributions ww-no-auto-actions ar-host">
      <div className="ww-feasibility-toolbar">
        <div className="ww-feasibility-toolbar-left">
          <div className="ar-tabs" role="group" aria-label="同期对比时段">
            {(["全年", "季度", "月份"] as const).map((label, idx) => (
              <button
                key={label}
                type="button"
                disabled={idx > 0 && !months?.length}
                aria-pressed={period === idx}
                onClick={() => setPeriod(idx as 0 | 1 | 2)}
              >
                {label}
              </button>
            ))}
          </div>
          {period > 0 && (
            <div className="ar-tabs" role="group" aria-label="各月玫瑰图指标">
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
        </div>
        <div className="ww-feasibility-toolbar-right">
          <span className="ww-assessment-meta">
            统一刻度 0–{maxRadial}% · 点击卡片放大
          </span>
        </div>
      </div>

      <div className="ar-legend">
        <SourceLegend items={sourceItems} hidden={hidden} onToggle={onToggle} />
      </div>

      <div
        className={
          period === 2
            ? "ww-monthly-roses ww-concurrent-minimal-grid is-months"
            : "ww-concurrent-grid ww-concurrent-roses ww-concurrent-minimal-grid"
        }
      >
        {cards.map((card, i) => (
          <section
            key={card.title}
            className="ar-card ww-cc-rose-card"
            onClick={(e) => {
              if ((e.target as Element).closest("button")) return;
              setFocusIdx(i);
              dialog.current?.showModal();
            }}
          >
            <div className="ar-head">
              <strong>{card.title}</strong>
              <button
                type="button"
                aria-label={`放大 ${card.title}`}
                title="放大查看"
                onClick={() => {
                  setFocusIdx(i);
                  dialog.current?.showModal();
                }}
              >
                ↗
              </button>
            </div>
            <div className="ar-plots">
              {renderRose(card, period === 2, maxRadial)}
            </div>
            <div className="ar-read">
              {hidden !== 0 && card.pair[0].length > 0 && (
                <span style={{ color: dualPalette[0] }}>
                  {sourceItems[0]?.name} {peakLabel(card.pair[0])}
                </span>
              )}
              {hidden !== 1 && card.pair[1].length > 0 && (
                <span style={{ color: dualPalette[1] }}>
                  {sourceItems[1]?.name} {peakLabel(card.pair[1])}
                </span>
              )}
            </div>
          </section>
        ))}
      </div>

      <dialog
        className="ar-detail"
        aria-label="放大同期玫瑰图"
        ref={dialog}
        onClose={() => setFocusIdx(null)}
        onKeyDown={(ev) => {
          if (ev.key === "ArrowLeft") stepModal(-1);
          if (ev.key === "ArrowRight") stepModal(1);
        }}
        onClick={(ev) => {
          if (ev.target === dialog.current) dialog.current.close();
        }}
      >
        {focused && (
          <>
            <div className="ar-tools">
              <strong>
                {focused.title} · 统一刻度 0–{maxRadial}%
              </strong>
              {cards.length > 1 && (
                <div className="ar-tabs">
                  <button type="button" onClick={() => stepModal(-1)}>
                    ‹ 上一项
                  </button>
                  <button type="button" onClick={() => stepModal(1)}>
                    下一项 ›
                  </button>
                </div>
              )}
              <button
                type="button"
                className="ar-close"
                onClick={() => {
                  const svg = modalPlotRef.current?.querySelector("svg");
                  if (svg)
                    void downloadPlotPng(svg, `同期对比_${focused.title}`);
                }}
              >
                ↓ PNG
              </button>
              <button
                type="button"
                className="ar-close"
                onClick={() => dialog.current?.close()}
              >
                关闭 ×
              </button>
            </div>
            <div ref={modalPlotRef} className="ar-card">
              <div className="ar-plots">
                {renderRose(focused, false, maxRadial)}
              </div>
              <div className="ar-read">
                {hidden !== 0 && focused.pair[0].length > 0 && (
                  <span style={{ color: dualPalette[0] }}>
                    {sourceItems[0]?.name} {peakLabel(focused.pair[0])}
                  </span>
                )}
                {hidden !== 1 && focused.pair[1].length > 0 && (
                  <span style={{ color: dualPalette[1] }}>
                    {sourceItems[1]?.name} {peakLabel(focused.pair[1])}
                  </span>
                )}
              </div>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
