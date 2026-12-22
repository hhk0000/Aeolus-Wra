import { useChartColors } from "../../app/chartReading";
import { useEffect, useState, useRef } from "react";
import { api, type Run, type Channel } from "./api";
import { RoseChart } from "./RoseChart";
import { download, rasterize } from "./reportDownload";
import { copyFigure } from "./reportSnapshot";
import { flushSync } from "react-dom";
import { DataTable } from "./BaseResultView";

type Row = Record<string, unknown>;
type Periods = Record<
  string,
  { rows: Row[]; calm_frequency: number; calm_energy_frequency: number | null }
>;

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
    frequency: (100 * Number(r.count)) / total,
  }));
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
      // Render the full chart only for export, independent of preview size and hover.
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
        onClick={save}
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

function Pair({
  heights,
  direction,
  energy,
  title,
  rose,
  small = false,
  onExpand,
}: {
  small?: boolean;
  heights: string[];
  onExpand?: () => void;
  direction?: Row[];
  energy?: Row[];
  title: string;
  rose: string;
}) {
  const colors = useChartColors();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(
    0,
    ...(direction ?? []).map((r) => Number(r.frequency)),
    ...(energy ?? []).map((r) => Number(r.energy_frequency)),
  );
  return (
    <div className="ww-rose-duo">
      {[direction, energy].map((rows, i) => {
        if (!rows) return null;
        const name = i ? "风能占比" : "风向频率";
        const field = i ? "energy_frequency" : "frequency";
        const peak = rows.reduce<Row | undefined>(
          (best, row) =>
            !best || Number(row[field]) > Number(best[field]) ? row : best,
          undefined,
        );
        const reading = hover === null ? peak : (rows[hover] ?? peak);
        const color = i ? colors.windEnergyRose : colors.windDirection;
        return rows.some((r) => r[field] != null) ? (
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
            />{" "}
            {small &&
              !i &&
              rows.every((row) => typeof row.count === "number") && (
                <small>
                  扇区合计{" "}
                  {rows
                    .reduce((sum, row) => sum + Number(row.count), 0)
                    .toLocaleString()}{" "}
                  条
                </small>
              )}
            <div className="ww-rose-reading">
              {hover === null && !small && (i ? "主风能方向　" : "主风向　")}
              {reading && Number(reading[field]) > 0
                ? String(reading.label) +
                  " · " +
                  Number(reading[field]).toFixed(2) +
                  "%"
                : hover === null
                  ? "无主导方向"
                  : String(reading?.label) + " · 0.00%"}
            </div>
            <RoseDownload
              filename={[title, name, heights[i], rows.length + "扇区"].join(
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
            {name}暂无有效数据
          </div>
        );
      })}
    </div>
  );
}

export function RoseComparison({ run, rose }: { run: Run; rose: string }) {
  const ref = run.kind === "long-term",
    cfg = run.config;
  const windows = (run.outputs["reference-rose"]?.summary?.windows ?? []) as {
    window: number;
  }[];
  const windowYears = windows[0]?.window ?? 1;
  const [sectors, setSectors] = useState(
    [8, 12, 16, 36].includes(Number(cfg.sectors)) ? Number(cfg.sectors) : 16,
  );
  const [wd, setWd] = useState(true),
    [we, setWe] = useState(true);
  const [monthly, setMonthly] = useState(true);
  const [layout, setLayout] = useState("compact");
  const dialog = useRef<HTMLDialogElement>(null);
  const [focus, setFocus] = useState(0);
  function expand(index: number) {
    setFocus(index);
    dialog.current?.showModal();
  }
  const [height, setHeight] = useState(""),
    [speed, setSpeed] = useState("");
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
  const speeds = channels("speed"),
    angles = channels("direction");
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
  const periods = [
    { key: "year", title: ref ? windowYears + " 年累计" : "全年" },
    ...Array.from({ length: monthly ? 12 : 4 }, (_, i) => ({
      key: (monthly ? "m" : "q") + (i + 1),
      title: monthly ? i + 1 + " 月" : "第" + "一二三四"[i] + "季度",
    })),
  ];
  const groups = periods.map(({ key, title }) => {
    const pair = paired.data?.[key];
    const direction = wd
      ? ref
        ? (pair?.rows ?? [])
        : key === "year"
          ? annual.filter((r) => r.channel === selected?.channel)
          : measuredRows(monthlyRows, key)
      : undefined;
    const energy = we ? (pair?.rows ?? []) : undefined;
    const wdHeight = "风向" + current + "m";
    const pairedHeight = wdHeight + "_风速" + v?.height + "m";
    return {
      key,
      title,
      direction,
      energy,
      pair,
      heights: [ref ? pairedHeight : wdHeight, pairedHeight],
    };
  });
  const [tableKey, setTable] = useState("year");
  const table = groups.find((g) => g.key === tableKey) ?? groups[0];
  const rows: Row[] = Array.from({ length: sectors }, (_, i) => {
    const a = table.direction?.[i],
      b = table.energy?.[i];
    return {
      方位: a?.label ?? b?.label ?? "—",
      ...(wd
        ? { 风向样本数: a?.count ?? "—", "风向频率 (%)": a?.frequency ?? "—" }
        : {}),
      ...(we ? { "风能占比 (%)": b?.energy_frequency ?? "—" } : {}),
    };
  });
  if (table.pair)
    rows.push({
      方位: "静风",
      ...(wd
        ? {
            风向样本数: "—",
            "风向频率 (%)": ref ? table.pair.calm_frequency : "—",
          }
        : {}),
      ...(we
        ? { "风能占比 (%)": table.pair.calm_energy_frequency ?? "—" }
        : {}),
    });
  const options = (list: Channel[]) =>
    list.map((c) => (
      <option key={c.id} value={c.id}>
        {c.height} m
        {list.filter((x) => x.height === c.height).length > 1
          ? " · " + (c.arm || c.id)
          : ""}
      </option>
    ));
  const loading =
    measured.loading || paired.loading || (needPair && info.loading);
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
          {!ref && heights.length > 0 && (
            <label>
              <span className="ww-param-name">风向高度</span>
              <select
                value={current}
                onChange={(e) => setHeight(e.target.value)}
              >
                {heights.map((h) => (
                  <option key={h} value={h}>
                    {h} m
                  </option>
                ))}
              </select>
            </label>
          )}
          {!ref && we && v && (
            <label>
              <span className="ww-param-name">风速高度</span>
              <select value={v.id} onChange={(e) => setSpeed(e.target.value)}>
                {options(speeds)}
              </select>
            </label>
          )}
          <label>
            <span className="ww-param-name">方位扇区</span>
            <select
              value={sectors}
              onChange={(e) => setSectors(Number(e.target.value))}
            >
              {[8, 12, 16, 36].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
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
          <Pair {...groups[0]} rose={rose} onExpand={() => expand(0)} />
          <div className="ww-rose-options">
            <h3>分时段对比</h3>
            {["季度", "月份"].map((label, i) => (
              <button
                type="button"
                key={label}
                aria-pressed={monthly === !!i}
                onClick={() => {
                  setMonthly(!!i);
                  setTable("year");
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
                <Pair
                  {...g}
                  rose={rose}
                  small={layout !== "large"}
                  onExpand={() => expand(index + 1)}
                />
              </section>
            ))}
          </div>
          <details>
            <summary>扇区统计表 · {sectors} 扇区</summary>
            <div className="ww-rose-options">
              统计时段
              <select
                aria-label="统计表时段"
                value={table.key}
                onChange={(e) => setTable(e.target.value)}
              >
                {groups.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.title}
                  </option>
                ))}
              </select>
            </div>
            <DataTable key={table.key} rows={rows} continuous />
          </details>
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
                {groups[focus]?.title} · {sectors} 扇区
              </h3>
              <button type="button" onClick={() => dialog.current?.close()}>
                关闭 ×
              </button>
            </div>
            {groups[focus] && <Pair {...groups[focus]} rose={rose} />}
          </dialog>
        </>
      )}
    </div>
  );
}
