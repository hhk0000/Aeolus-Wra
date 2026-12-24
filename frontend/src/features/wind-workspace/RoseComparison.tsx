import { useChartColors } from "../../app/chartReading";
import { useEffect, useLayoutEffect, useState, useRef } from "react";
import { flushSync } from "react-dom";
import { api, type Run, type Channel } from "./api";
import { RoseChart } from "./RoseChart";
import { download, rasterize } from "./reportDownload";
import { copyFigure } from "./reportSnapshot";
import "./mesoscale/assessmentRose.css";

type Row = Record<string, unknown>;
type Periods = Record<
  string,
  { rows: Row[]; calm_frequency: number; calm_energy_frequency: number | null }
>;

const MODES = ["风向", "风能", "叠加", "双图"] as const;
type Mode = (typeof MODES)[number];
const PERIOD_LABELS = ["全年", "季度", "月份"] as const;
const FIELDS = ["frequency", "energy_frequency"] as const;
const NAMES = ["风向频率", "风能占比"] as const;

type RoseGroup = {
  key: string;
  title: string;
  direction: Row[];
  energy: Row[];
  pair?: Periods[string];
  heights: [string, string];
};

function useRoseData<T>(
  path: string,
  sectors?: number,
): { data?: T; error?: string; loading?: boolean } {
  const key = path + "|" + sectors;
  const [response, set] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, sectors ? { sectors } : undefined, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) set({ key, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) set({ key, error: String(error) });
      });
    return () => controller.abort();
  }, [key, path, sectors]);
  return response?.key === key ? response : { loading: !!path };
}

function measuredRows(rows: Row[], key: string): Row[] {
  if (key.startsWith("m"))
    return rows.filter((r) => Number(r.month) === Number(key.slice(1)));
  const bins = new Map<number, Row>();
  let total = 0;
  for (const row of rows) {
    if (Math.ceil(Number(row.month) / 3) !== Number(key.slice(1))) continue;
    const sector = Number(row.sector);
    const count = Number(row.count);
    total += count;
    bins.set(sector, {
      ...row,
      count: Number(bins.get(sector)?.count ?? 0) + count,
    });
  }
  return [...bins.values()].map((r) => ({
    ...r,
    frequency: total > 0 ? (100 * Number(r.count)) / total : 0,
  }));
}

function scaleGroups(groups: RoseGroup[], mode: Mode) {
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
  return v == null || !Number.isFinite(Number(v))
    ? "—"
    : Number(v).toFixed(2) + "%";
}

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

function RoseMatrix({
  group,
  mode,
  refMode,
  hoverIndex,
  pinnedIndex,
  onHover,
  onTogglePin,
  onClearPin,
}: {
  group: RoseGroup;
  mode: Mode;
  refMode: boolean;
  hoverIndex?: number | null;
  pinnedIndex?: number | null;
  onHover?: (index: number | null) => void;
  onTogglePin?: (index: number) => void;
  onClearPin?: () => void;
}) {
  const showWd = mode !== "风能";
  const showWe = mode !== "风向";
  const labels = group.direction.length ? group.direction : group.energy;
  if (!labels.length) return null;
  const interactive = Boolean(onHover && onTogglePin);
  const pinnedLabel =
    pinnedIndex != null && pinnedIndex >= 0 && pinnedIndex < labels.length
      ? String(labels[pinnedIndex]?.label ?? "")
      : null;
  const hasCalm = Boolean(group.pair);
  const rowsToRender: {
    label: string;
    values: string[];
    calm?: string;
  }[] = [];
  if (showWd) {
    rowsToRender.push({
      label: "风向频率",
      values: labels.map((_, idx) => percent(group.direction[idx]?.frequency)),
      calm: refMode ? percent(group.pair?.calm_frequency) : "—",
    });
  }
  if (showWe) {
    rowsToRender.push({
      label: "风能占比",
      values: labels.map((_, idx) =>
        percent(group.energy[idx]?.energy_frequency),
      ),
      calm: percent(group.pair?.calm_energy_frequency),
    });
  }

  return (
    <div className="ww-assessment-matrix-card ar-feasibility-matrix">
      <div className="ww-side-table-head">
        <strong>{group.title}扇区统计明细</strong>
        {interactive && (
          <div className="ww-matrix-head-meta">
            {pinnedLabel ? (
              <>
                <span className="ww-pin-status" role="status">
                  已锁定 <strong>{pinnedLabel}</strong>
                </span>
                <button
                  type="button"
                  className="ww-pin-clear"
                  onClick={onClearPin}
                >
                  取消锁定
                </button>
              </>
            ) : (
              <span>悬停联动 · 点击锁定</span>
            )}
          </div>
        )}
      </div>
      <div className="ww-matrix-scroll">
        <table className="ww-matrix-table">
          <caption>{group.title}扇区统计表</caption>
          <thead>
            <tr>
              <th scope="col" className="ww-matrix-sticky-col">
                方位
              </th>
              {labels.map((r, idx) => {
                const isLinked = interactive && hoverIndex === idx;
                const isPinned = interactive && pinnedIndex === idx;
                const colClass = interactive
                  ? [
                      "ww-matrix-interactive",
                      isLinked ? "ww-col-linked" : "",
                      isPinned && hoverIndex == null ? "ww-col-pinned" : "",
                      isPinned && hoverIndex != null && hoverIndex !== idx
                        ? "ww-col-pinned-passive"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ")
                  : undefined;
                return (
                  <th
                    key={idx}
                    scope="col"
                    className={colClass}
                    onMouseEnter={
                      interactive ? () => onHover?.(idx) : undefined
                    }
                    onMouseLeave={
                      interactive ? () => onHover?.(null) : undefined
                    }
                    onClick={interactive ? () => onTogglePin?.(idx) : undefined}
                  >
                    <span className="ww-matrix-th-inner">
                      {String(r.label ?? "—")}
                      {isPinned && (
                        <i className="ww-pin-dot" aria-hidden="true" />
                      )}
                    </span>
                  </th>
                );
              })}
              {hasCalm && (
                <th scope="col" className="ww-matrix-total">
                  静风
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rowsToRender.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="ww-matrix-sticky-col">
                  {row.label}
                </th>
                {row.values.map((val, idx) => {
                  const isLinked = interactive && hoverIndex === idx;
                  const isPinned = interactive && pinnedIndex === idx;
                  const colClass = interactive
                    ? [
                        "ww-matrix-interactive",
                        isLinked ? "ww-col-linked" : "",
                        isPinned && hoverIndex == null ? "ww-col-pinned" : "",
                        isPinned && hoverIndex != null && hoverIndex !== idx
                          ? "ww-col-pinned-passive"
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" ")
                    : undefined;
                  return (
                    <td
                      key={idx}
                      className={colClass}
                      onMouseEnter={
                        interactive ? () => onHover?.(idx) : undefined
                      }
                      onMouseLeave={
                        interactive ? () => onHover?.(null) : undefined
                      }
                      onClick={
                        interactive ? () => onTogglePin?.(idx) : undefined
                      }
                    >
                      {val}
                    </td>
                  );
                })}
                {hasCalm && (
                  <td className="ww-matrix-total">{row.calm ?? "—"}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RosePanel({
  group,
  mode,
  max,
  rose,
  small = false,
  expand,
  activeIndex,
  onHoverIndex,
}: {
  group: RoseGroup;
  mode: Mode;
  max: number;
  rose: string;
  small?: boolean;
  expand?: () => void;
  activeIndex?: number | null;
  onHoverIndex?: (index: number | null) => void;
}) {
  const colors = useChartColors();
  const [localHover, setLocalHover] = useState<number | null>(null);
  const hover = activeIndex !== undefined ? activeIndex : localHover;
  const setHover = onHoverIndex ?? setLocalHover;
  const series = [group.direction, group.energy];
  const palette = [colors.windDirection, colors.windEnergyRose];
  const visible = series.map(
    (rows, i) =>
      mode !== (i ? "风向" : "风能") && rows.some((r) => r[FIELDS[i]] != null),
  );
  const overlay = mode === "叠加" && visible.every(Boolean);
  const localMax = scaleGroups([group], "双图");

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
              lineColor={palette[i]}
              title={group.title + " · " + (overlay ? "风向与风能" : NAMES[i])}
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
          const field = FIELDS[i];
          const peak = rows.reduce<Row | undefined>(
            (best, row) =>
              Number(row[field]) > Number(best?.[field] ?? 0) ? row : best,
            undefined,
          );
          const r = hover === null ? peak : (rows[hover] ?? peak);
          return (
            <span key={i} style={{ color: palette[i] }}>
              {!small &&
                (hover === null
                  ? i
                    ? "主风能方向 "
                    : "主风向 "
                  : NAMES[i] + " ")}
              {visible[i]
                ? r && Number(r[field]) > 0
                  ? String(r.label) + " · " + percent(r[field])
                  : hover === null
                    ? "无主导方向"
                    : String(r?.label ?? "—") + " · 0.00%"
                : "资料不足"}
              {visible[i] && (!expand || !small) && (
                <RoseDownload
                  filename={[
                    group.title,
                    NAMES[i],
                    group.heights[i],
                    rows.length + "扇区",
                  ].join("_")}
                  chart={
                    <RoseChart
                      comparison
                      compact
                      rows={rows}
                      lineColor={palette[i]}
                      title={group.title + " · " + NAMES[i]}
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

export function RoseComparison({
  run,
  rose,
  windowControl,
}: {
  run: Run;
  rose: string;
  windowControl?: React.ReactNode;
}) {
  const ref = run.kind === "long-term";
  const cfg = run.config;
  const colors = useChartColors();
  const windows = (run.outputs["reference-rose"]?.summary?.windows ?? []) as {
    window: number;
  }[];
  const windowYears = windows[0]?.window ?? 1;
  const [sectors, setSectors] = useState(
    [8, 12, 16, 36].includes(Number(cfg.sectors)) ? Number(cfg.sectors) : 16,
  );
  const [period, setPeriod] = useState(0);
  const [views, setViews] = useState<Mode[]>(["双图", "双图", "叠加"]);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [pinnedIndex, setPinnedIndex] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState("");
  const [speed, setSpeed] = useState("");

  const mode = views[period];
  const wd = mode !== "风能";
  const we = mode !== "风向";
  const dataset = ref ? cfg.reference_id : cfg.result_id;
  const info = useRoseData<{ channels: Channel[] }>(
    dataset ? "/datasets/" + dataset : "",
  );
  const measured = useRoseData<Run>(
    !ref && wd ? "/runs/" + run.id + "/measured-direction" : "",
    sectors,
  );
  const annual = measured.data?.outputs["annual-rose"]?.rows ?? [];
  const sensors = [
    ...new Map(annual.map((r) => [String(r.channel), r])).values(),
  ].sort((a, b) => Number(b.height) - Number(a.height));
  const channels = (quantity: string) =>
    (info.data?.channels ?? [])
      .filter(
        (c) =>
          c.quantity === quantity &&
          c.statistic === "mean" &&
          c.valid_count !== 0,
      )
      .sort((a, b) => b.height - a.height);
  const speeds = channels("speed");
  const angles = channels("direction");
  const needPair = ref || we;
  const heights = [
    ...new Set([
      ...(wd && !ref ? sensors.map((s) => Number(s.height)) : []),
      ...(needPair ? angles.map((c) => c.height) : []),
    ]),
  ].sort((a, b) => b - a);
  const common = heights.find(
    (h) =>
      (!wd || ref || sensors.some((s) => s.height === h)) &&
      (!needPair || angles.some((c) => c.height === h)),
  );
  const current = ref
    ? angles.find((c) => c.id === cfg.direction_channel)?.height
    : (heights.find((h) => String(h) === height) ?? common ?? heights[0]);
  const selected = sensors.find((s) => s.height === current);
  const d =
    angles.find(
      (c) => c.height === current && c.id === cfg.direction_channel,
    ) ?? angles.find((c) => c.height === current);
  const v = ref
    ? speeds.find((c) => c.id === cfg.speed_channel)
    : (speeds.find((c) => c.id === speed) ?? speeds[0]);
  const path =
    needPair && v && d
      ? "/runs/" +
        run.id +
        "/rose-periods?" +
        new URLSearchParams({
          speed: v.id,
          direction: d.id,
          sectors: String(sectors),
          window: String(windowYears),
        })
      : "";
  const paired = useRoseData<Periods>(path);
  const monthlyRows = (
    measured.data?.outputs["monthly-rose"]?.rows ?? []
  ).filter((r) => r.channel === selected?.channel);

  const periodItems =
    period === 0
      ? [{ key: "year", title: ref ? windowYears + " 年累计" : "全年" }]
      : period === 1
        ? Array.from({ length: 4 }, (_, i) => ({
            key: "q" + (i + 1),
            title: "第" + "一二三四"[i] + "季度",
          }))
        : Array.from({ length: 12 }, (_, i) => ({
            key: "m" + (i + 1),
            title: i + 1 + " 月",
          }));

  const groups: RoseGroup[] = periodItems.map(({ key, title }) => {
    const pair = paired.data?.[key];
    const direction = wd
      ? ref
        ? (pair?.rows ?? [])
        : key === "year"
          ? annual.filter((r) => r.channel === selected?.channel)
          : measuredRows(monthlyRows, key)
      : [];
    const energy = we ? (pair?.rows ?? []) : [];
    const wdHeight = current != null ? "风向" + current + "m" : "风向";
    const pairedHeight =
      wdHeight + (v?.height != null ? "_风速" + v.height + "m" : "");
    return {
      key,
      title,
      direction,
      energy,
      pair,
      heights: [ref ? pairedHeight : wdHeight, pairedHeight],
    };
  });

  const max = scaleGroups(groups, mode);
  const selectedDetail = focusIndex === null ? null : groups[focusIndex];
  const loading =
    measured.loading || paired.loading || (needPair && info.loading);

  useLayoutEffect(() => {
    const node = grid.current;
    if (!node || period === 0) return;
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
  }, [period, mode, loading]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName;
      if (tag && ["INPUT", "SELECT", "TEXTAREA"].includes(tag)) return;
      if (event.key === "Escape") {
        setPinnedIndex(null);
        setHoverIndex(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function stepDetail(delta: number) {
    setFocusIndex((i) => ((i ?? 0) + delta + groups.length) % groups.length);
  }

  const options = (list: Channel[]) =>
    list.map((c) => (
      <option key={c.id} value={c.id}>
        {c.height} m
        {list.filter((x) => x.height === c.height).length > 1
          ? " · " + (c.arm || c.id)
          : ""}
      </option>
    ));

  const effectiveIndex = hoverIndex ?? pinnedIndex;
  const togglePin = (idx: number) =>
    setPinnedIndex((prev) => (prev === idx ? null : idx));

  return (
    <div className="ar-host">
      <div className="ar-board">
        <div className="ww-feasibility-toolbar ar-feasibility-toolbar">
          <div className="ww-feasibility-toolbar-left">
            <div className="ar-tabs" role="group" aria-label="统计时段">
              {PERIOD_LABELS.map((label, i) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={period === i}
                  onClick={() => {
                    setPeriod(i);
                    setHoverIndex(null);
                    setPinnedIndex(null);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="ar-tabs" role="group" aria-label="显示指标">
              {MODES.map((label) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={mode === label}
                  onClick={() =>
                    setViews((prev) =>
                      prev.map((vItem, idx) =>
                        idx === period ? label : vItem,
                      ),
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="ww-feasibility-toolbar-right">
            {!ref &&
              heights.length > 0 &&
              (heights.length <= 4 ? (
                <div
                  className="ww-height-segmented"
                  role="group"
                  aria-label="风向高度"
                >
                  {heights.map((h) => (
                    <button
                      key={h}
                      type="button"
                      aria-pressed={current === h}
                      onClick={() => setHeight(String(h))}
                    >
                      {h} m
                    </button>
                  ))}
                </div>
              ) : (
                <label className="ww-heading-select">
                  <span className="ww-param-name">风向高度</span>
                  <select
                    aria-label="风向高度"
                    value={current ?? ""}
                    onChange={(e) => setHeight(e.target.value)}
                  >
                    {heights.map((h) => (
                      <option key={h} value={h}>
                        {h} m
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            {!ref && we && v && speeds.length > 0 && (
              <label className="ww-heading-select">
                <span className="ww-param-name">风速高度</span>
                <select
                  aria-label="风速高度"
                  value={v.id}
                  onChange={(e) => setSpeed(e.target.value)}
                >
                  {options(speeds)}
                </select>
              </label>
            )}
            {windowControl}
            <label className="ww-heading-select">
              <span className="ww-param-name">扇区</span>
              <select
                aria-label="方位扇区"
                value={sectors}
                onChange={(e) => {
                  setSectors(Number(e.target.value));
                  setHoverIndex(null);
                  setPinnedIndex(null);
                }}
              >
                {[8, 12, 16, 36].map((n) => (
                  <option key={n} value={n}>
                    {n} 扇区
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        <div className="ar-legend">
          {wd && (
            <span>
              <i style={{ borderColor: colors.windDirection }} />
              风向频率{current != null ? ` (${current} m)` : ""}
            </span>
          )}
          {we && (
            <span>
              <i
                style={{
                  borderColor: colors.windEnergyRose,
                  borderTopStyle: mode === "叠加" ? "dashed" : "solid",
                }}
              />
              风能占比{v?.height != null ? ` (${v.height} m)` : ""}
            </span>
          )}
          <span>统一刻度 0–{max}%</span>
        </div>

        {wd && !ref && !measured.loading && !selected && (
          <p role="alert">
            {measured.error ?? "该高度没有实测风向，请切换风向高度。"}
          </p>
        )}
        {needPair && !info.loading && (!path || paired.error) && (
          <p role="alert">
            {info.error ?? paired.error ?? "缺少可配对的风速或风向通道。"}
          </p>
        )}

        {loading ? (
          <p role="status">正在统计各扇区分布…</p>
        ) : (
          <>
            <div
              ref={grid}
              className={"ar-grid ar-p" + period}
              key={period + mode + sectors + String(current) + String(v?.id)}
            >
              {groups.map((group, i) => (
                <RosePanel
                  key={group.key}
                  group={group}
                  mode={mode}
                  max={max}
                  rose={rose}
                  small={period !== 0}
                  activeIndex={period === 0 ? effectiveIndex : undefined}
                  onHoverIndex={period === 0 ? setHoverIndex : undefined}
                  expand={() => {
                    setFocusIndex(i);
                    dialog.current?.showModal();
                  }}
                />
              ))}
            </div>

            {period === 0 && groups[0] && (
              <RoseMatrix
                group={groups[0]}
                mode={mode}
                refMode={ref}
                hoverIndex={hoverIndex}
                pinnedIndex={pinnedIndex}
                onHover={setHoverIndex}
                onTogglePin={togglePin}
                onClearPin={() => {
                  setPinnedIndex(null);
                  setHoverIndex(null);
                }}
              />
            )}

            <dialog
              className="ar-detail"
              aria-label="放大玫瑰图"
              ref={dialog}
              onClose={() => setFocusIndex(null)}
              onKeyDown={(ev) => {
                if (ev.key === "ArrowLeft") stepDetail(-1);
                if (ev.key === "ArrowRight") stepDetail(1);
              }}
              onClick={(ev) => {
                if (ev.target === dialog.current) dialog.current.close();
              }}
            >
              {selectedDetail && (
                <>
                  <div className="ar-tools">
                    <strong>
                      {selectedDetail.title} · {sectors} 扇区 · 自适应刻度 0–
                      {scaleGroups([selectedDetail], "双图")}%
                    </strong>
                    {period !== 0 && (
                      <div className="ar-tabs">
                        <button type="button" onClick={() => stepDetail(-1)}>
                          ‹ 上一项
                        </button>
                        <button type="button" onClick={() => stepDetail(1)}>
                          下一项 ›
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      className="ar-close"
                      onClick={() => dialog.current?.close()}
                    >
                      关闭 ×
                    </button>
                  </div>
                  <RosePanel
                    key={selectedDetail.key}
                    group={selectedDetail}
                    mode="双图"
                    max={scaleGroups([selectedDetail], "双图")}
                    rose={rose}
                  />
                  <RoseMatrix
                    group={selectedDetail}
                    mode="双图"
                    refMode={ref}
                  />
                </>
              )}
            </dialog>
          </>
        )}
      </div>
    </div>
  );
}
