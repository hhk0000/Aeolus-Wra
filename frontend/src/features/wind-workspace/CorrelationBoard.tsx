import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { regressionEquation } from "./resultFormatting";
import { DataTable, ScatterPlot } from "./BaseResultView";

type Row = Record<string, unknown>;
const Plot = memo(ScatterPlot);
const preference = "aeolus.correlation.layout";
export function CorrelationBoard({
  rows,
  sectors,
  busy,
  change,
}: {
  rows: Row[];
  sectors: number;
  busy: boolean;
  change: (value: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [focus, setFocus] = useState<Row>();
  const [layout, setLayout] = useState(() => {
    try {
      const value = sessionStorage.getItem(preference);
      if (value === "standard" || value === "large") return value;
    } catch {
      /* Storage is optional. */
    }
    return "compact";
  });
  useEffect(() => {
    if (focus) dialog.current?.showModal();
  }, [focus]);
  return (
    <>
      <div className="ww-fit-tools">
        <label>
          方位扇区
          <select
            value={sectors}
            disabled={busy}
            onChange={(e) => change(Number(e.target.value))}
          >
            {[...new Set([1, 8, 12, 16, 36, sectors])].map((n) => (
              <option key={n} value={n}>
                {n === 1 ? "全风向" : n}
              </option>
            ))}
          </select>
        </label>
        <label>
          图表布局
          <select
            value={layout}
            onChange={(e) => {
              setLayout(e.target.value);
              try {
                sessionStorage.setItem(preference, e.target.value);
              } catch {
                /* Storage is optional. */
              }
            }}
          >
            <option value="compact">紧凑</option>
            <option value="standard">标准</option>
            <option value="large">放大</option>
          </select>
        </label>
      </div>
      {busy && <p role="status">正在重新计算扇区…</p>}
      <div className="ww-fit-container">
        <div className={`ww-scatter-grid ww-fit-grid ${layout}`}>
          {rows.map((row, i) => (
            <article key={i}>
              <strong>{String(row.label)}</strong>
              {(row.points as number[][])?.length ? (
                <div
                  className="ww-fit-open"
                  role="button"
                  tabIndex={0}
                  aria-label={"放大 " + row.label + " 散点图"}
                  onClick={() => setFocus(row)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setFocus(row);
                    }
                  }}
                >
                  <Plot compact row={row} />
                </div>
              ) : (
                <p>没有同期有效样本</p>
              )}
              {row.reason ? (
                <p className="ww-inline-note">{String(row.reason)}</p>
              ) : (
                !row.sufficient_samples && (
                  <p className="ww-inline-note">低样本：不足30对</p>
                )
              )}
            </article>
          ))}
        </div>
      </div>
      <details className="ww-chart-data">
        <summary>相关性汇总表 · {rows.length} 组</summary>
        <p className="ww-inline-note">
          x 为参考风速，y 为目标风速，单位均为 m/s。
        </p>
        <DataTable
          continuous
          rows={rows.map((r) => ({
            扇区: r.label,
            样本数: r.count,
            斜率: r.slope,
            截距: r.intercept,
            回归方程: regressionEquation(r),
            r: r.r,
            "R²": r.r_squared,
            "P 值": r.p_value,
          }))}
        />
      </details>
      {focus &&
        createPortal(
          <dialog
            className="ww-rose-dialog ww-fit-dialog"
            aria-label="散点图详情"
            ref={dialog}
            onClose={() => setFocus(undefined)}
            onClick={(e) => {
              if (e.target === dialog.current) dialog.current.close();
            }}
          >
            <div>
              <strong>{String(focus.label)} · 风速相关性</strong>
              <button
                type="button"
                className="ww-button"
                onClick={() => dialog.current?.close()}
              >
                关闭
              </button>
            </div>
            <ScatterPlot row={focus} />
          </dialog>,
          document.body,
        )}
    </>
  );
}
