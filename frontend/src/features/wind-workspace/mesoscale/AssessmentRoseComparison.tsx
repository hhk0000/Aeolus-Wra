import { useContext, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { RoseStyleContext, useChartColors } from "../../../app/chartReading";
import "./assessmentRose.css";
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

type Group = { title: string; direction: Row[]; energy: Row[] };
const modes = ["风向", "风能", "叠加", "双图"] as const;
type Mode = (typeof modes)[number];
const periods = ["全年", "季度", "月份"] as const;
const fields = ["frequency", "energy_frequency"] as const;
const names = ["风向频率", "风能占比"];
function scale(groups: Group[], mode: Mode) {
  const values = groups.flatMap((g) => [
    ...(mode === "风能"
      ? []
      : g.direction.map((r) => Number(r.frequency) || 0)),
    ...(mode === "风向"
      ? []
      : g.energy.map((r) => Number(r.energy_frequency) || 0)),
  ]);
  return Math.ceil(Math.max(1, ...values) / 5) * 5;
}
function percent(v: unknown) {
  return v == null ? "—" : Number(v).toFixed(2) + "%";
}
function Matrix({ group }: { group: Group }) {
  const labels = group.direction.length ? group.direction : group.energy;
  if (!labels.length) return null;
  return (
    <div className="ww-matrix-scroll ar-table">
      <table className="ww-result-table ww-matrix-table">
        <caption>{group.title}扇区统计表</caption>
        <thead>
          <tr>
            <th className="ww-matrix-sticky-col">方位</th>
            {labels.map((r, i) => (
              <th key={i}>{String(r.label ?? "—")}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[group.direction, group.energy].map((rows, i) => (
            <tr key={i}>
              <th className="ww-matrix-sticky-col">{names[i]}</th>
              {labels.map((_, j) => (
                <td key={j}>{percent(rows[j]?.[fields[i]])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function RosePanel({
  group,
  mode,
  max,
  small = false,
  expand,
  heightLabel,
}: {
  group: Group;
  mode: Mode;
  max: number;
  small?: boolean;
  expand?: () => void;
  heightLabel: string;
}) {
  const colors = useChartColors();
  const rose = useContext(RoseStyleContext);
  const [hover, setHover] = useState<number | null>(null);
  const series = [group.direction, group.energy];
  const palette = [colors.windDirection, colors.windEnergyRose];
  const visible = series.map(
    (rows, i) =>
      mode !== (i ? "风向" : "风能") && rows.some((r) => r[fields[i]] != null),
  );
  const overlay = mode === "叠加" && visible.every(Boolean);
  const localMax = scale([group], "双图");
  return (
    <section
      className="ar-card"
      onClick={(e) => {
        if (!(e.target as Element).closest("button")) expand?.();
      }}
    >
      <div className="ar-head">
        <strong>{group.title}</strong>
        {expand && (
          <button
            type="button"
            title="放大查看双图、统计表与下载"
            aria-label={"放大" + group.title}
            onClick={expand}
          >
            ↗
          </button>
        )}
      </div>
      <div className="ar-plots">
        {series.map((rows, i) => {
          if (!visible[i] || (overlay && i)) return null;
          return (
            <RoseChart
              key={i}
              comparison
              compact
              miniature={small}
              rows={rows}
              title={group.title + " · " + (overlay ? "风向与风能" : names[i])}
              rose={rose}
              energy={!!i}
              radialMax={max}
              activeIndex={hover}
              onHoverIndex={setHover}
              overlay={
                overlay
                  ? {
                      rows: group.energy.map((r) => ({
                        ...r,
                        frequency: r.energy_frequency,
                      })),
                      color: palette[1],
                      colorKey: "windEnergyRose",
                    }
                  : undefined
              }
            />
          );
        })}
        {!visible.some(Boolean) && <span>有效资料不足</span>}
      </div>
      <div className="ar-read">
        {series.map((rows, i) => {
          if (mode === (i ? "风向" : "风能")) return null;
          const field = fields[i];
          const peak = rows.reduce<Row | undefined>(
            (best, row) =>
              Number(row[field]) > Number(best?.[field] ?? 0) ? row : best,
            undefined,
          );
          const r = hover === null ? peak : rows[hover];
          return (
            <span key={i} style={{ color: palette[i] }}>
              {!small &&
                (hover === null
                  ? i
                    ? "主风能方向 "
                    : "主风向 "
                  : names[i] + " ")}
              {visible[i]
                ? r
                  ? String(r.label) + " · " + percent(r[field])
                  : "无主导方向"
                : "资料不足"}
              {visible[i] && (!expand || !small) && (
                <RoseDownload
                  filename={[
                    group.title,
                    names[i],
                    heightLabel,
                    rows.length + "扇区",
                  ].join("_")}
                  chart={
                    <RoseChart
                      comparison
                      compact
                      rows={rows}
                      title={group.title + " · " + names[i]}
                      energy={!!i}
                      rose={rose}
                      radialMax={localMax}
                    />
                  }
                />
              )}
            </span>
          );
        })}
      </div>
    </section>
  );
}
export default function AssessmentRoseComparison({
  result,
  heightMeters,
}: {
  result: Result;
  heightMeters: number;
}) {
  const [period, setPeriod] = useState(0);
  const [views, setViews] = useState<Mode[]>(["双图", "双图", "叠加"]);
  const [focus, setFocus] = useState(false);
  const [index, setIndex] = useState<number | null>(null);
  const full = useRef<HTMLDialogElement>(null);
  const detail = useRef<HTMLDialogElement>(null);
  const colors = useChartColors();
  const year = {
    title: "全年",
    direction:
      result.charts.find((c) => c.title === "风向频率玫瑰图")?.rows ?? [],
    energy: result.charts.find((c) => c.title === "风能频率玫瑰图")?.rows ?? [],
  };
  const d = result.monthly_roses?.frequency,
    e = result.monthly_roses?.energy_frequency;
  const current = d?.length || e?.length ? period : 0;
  const mode = views[current];
  const grid = useRef<HTMLDivElement>(null);
  // Measure once per layout change; scrolling must not resize the chart under the pointer.
  useLayoutEffect(() => {
    const node = grid.current;
    if (!node || focus || current === 0) return;
    const fit = () => {
      const top = Math.max(0, node.getBoundingClientRect().top);
      node.style.setProperty(
        "--ar-room",
        Math.floor(window.innerHeight - top - 24) + "px",
      );
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [current, mode, focus]);
  const groups =
    current === 0
      ? [year]
      : Array.from({ length: current === 1 ? 4 : 12 }, (_, i) =>
          current === 1
            ? {
                title: "第" + "一二三四"[i] + "季度",
                direction: aggregateQuarterRoseRows(d, i, "frequency"),
                energy: aggregateQuarterRoseRows(e, i, "energy_frequency"),
              }
            : {
                title: i + 1 + " 月",
                direction: d?.[i] ?? [],
                energy: e?.[i] ?? [],
              },
        );
  const max = scale(groups, mode);
  const heightLabel = heightMeters + "m";
  const selected = index === null ? null : groups[index];
  function step(delta: number) {
    setIndex((i) => ((i ?? 0) + delta + groups.length) % groups.length);
  }
  if (!year.direction.length && !year.energy.length && !d?.length && !e?.length)
    return <p className="ww-inline-note">当前资料无法生成风向与风能玫瑰图。</p>;
  const board = (
    <div className="ar-board">
      <div className="ar-tools">
        <div className="ar-tabs" role="group" aria-label="统计时段">
          {periods.map((label, i) => (
            <button
              type="button"
              key={label}
              disabled={i > 0 && !d?.length && !e?.length}
              aria-pressed={current === i}
              onClick={() => setPeriod(i)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ar-tabs" role="group" aria-label="显示指标">
          {modes.map((label) => (
            <button
              type="button"
              key={label}
              aria-pressed={mode === label}
              onClick={() =>
                setViews(views.map((v, i) => (i === current ? label : v)))
              }
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ar-focus"
          onClick={() => {
            if (focus) full.current?.close();
            else {
              full.current?.showModal();
              setFocus(true);
            }
          }}
        >
          {focus ? "退出专注" : "⛶ 专注模式"}
        </button>
      </div>
      <div className="ar-legend">
        {mode !== "风能" && (
          <span>
            <i style={{ borderColor: colors.windDirection }} />
            风向频率
          </span>
        )}
        {mode !== "风向" && (
          <span>
            <i
              style={{
                borderColor: colors.windEnergyRose,
                borderTopStyle: mode === "叠加" ? "dashed" : "solid",
              }}
            />
            风能占比
          </span>
        )}
        <span>统一刻度 0–{max}%</span>
        <span>
          {heightMeters} m ·{" "}
          {year.direction.length ||
            year.energy.length ||
            groups[0].direction.length}{" "}
          扇区
        </span>
      </div>
      <div ref={grid} className={"ar-grid ar-p" + current} key={current + mode}>
        {groups.map((group, i) => (
          <RosePanel
            key={group.title}
            group={group}
            mode={mode}
            small={current !== 0}
            max={max}
            heightLabel={heightLabel}
            expand={() => {
              setIndex(i);
              detail.current?.showModal();
            }}
          />
        ))}
      </div>
      {current === 0 && <Matrix group={year} />}
      <dialog
        className="ar-detail"
        aria-label="放大玫瑰图"
        ref={detail}
        onClose={() => setIndex(null)}
        onKeyDown={(ev) => {
          if (ev.key === "ArrowLeft") step(-1);
          if (ev.key === "ArrowRight") step(1);
        }}
        onClick={(ev) => {
          if (ev.target === detail.current) detail.current.close();
        }}
      >
        {selected && (
          <>
            <div className="ar-tools">
              <strong>
                {selected.title} · {heightLabel} · 自适应刻度 0–
                {scale([selected], "双图")}%
              </strong>
              {current !== 0 && (
                <div className="ar-tabs">
                  <button type="button" onClick={() => step(-1)}>
                    ‹ 上一项
                  </button>
                  <button type="button" onClick={() => step(1)}>
                    下一项 ›
                  </button>
                </div>
              )}
              <button
                type="button"
                className="ar-focus"
                onClick={() => detail.current?.close()}
              >
                关闭 ×
              </button>
            </div>
            <RosePanel
              key={selected.title}
              group={selected}
              heightLabel={heightLabel}
              mode="双图"
              max={scale([selected], "双图")}
            />
            <Matrix group={selected} />
          </>
        )}
      </dialog>
    </div>
  );
  return (
    <div className="ar-host">
      {!focus && board}
      <dialog
        className="ar-full"
        ref={full}
        aria-label="风向与风能频率专注模式"
        onClose={() => setFocus(false)}
      >
        {focus && board}
      </dialog>
    </div>
  );
}
