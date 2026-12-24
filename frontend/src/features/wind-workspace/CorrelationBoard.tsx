import { memo, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { regressionEquation } from "./resultFormatting";
import { DataTable, ScatterPlot } from "./BaseResultView";
import { downloadPlotPng } from "./feasibilityChartUtils";

type Row = Record<string, unknown>;
const Plot = memo(ScatterPlot);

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
  const modalBodyRef = useRef<HTMLDivElement>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);
  const focus = focusIndex === null ? undefined : rows[focusIndex];

  useEffect(() => {
    if (focus) dialog.current?.showModal();
  }, [focus]);

  function stepFocus(delta: number) {
    if (!rows.length) return;
    setFocusIndex((prev) => ((prev ?? 0) + delta + rows.length) % rows.length);
  }

  function downloadCardSvg(cardEl: HTMLElement | null, label: string) {
    const svg = cardEl?.querySelector("svg");
    if (svg) void downloadPlotPng(svg, `相关性_${label}`);
  }

  return (
    <div className="ww-no-auto-actions">
      <div className="ww-feasibility-toolbar">
        <div className="ww-feasibility-toolbar-left">
          <label className="ww-heading-select">
            <span className="ww-param-name">方位扇区</span>
            <select
              aria-label="方位扇区"
              value={sectors}
              disabled={busy}
              onChange={(e) => change(Number(e.target.value))}
            >
              {[...new Set([1, 8, 12, 16, 36, sectors])].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "全风向" : `${n} 扇区`}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="ww-feasibility-toolbar-right">
          <span className="ww-assessment-meta">点击任意卡片放大核对</span>
        </div>
      </div>

      {busy && <p role="status">正在重新计算扇区…</p>}

      <div className="ww-fit-container">
        <div className="ww-scatter-grid ww-fit-grid ww-fit-minimal">
          {rows.map((row, i) => {
            const hasPoints = Boolean((row.points as number[][])?.length);
            const rVal = Number(row.r);
            const countVal = Number(row.count);
            return (
              <article
                key={i}
                className="ww-fit-minimal-card"
                onClick={(e) => {
                  if (!hasPoints || (e.target as Element).closest("button"))
                    return;
                  setFocusIndex(i);
                }}
              >
                <div className="ww-fit-card-head">
                  <div className="ww-fit-card-title">
                    <strong>{String(row.label)}</strong>
                    <span>
                      {Number.isFinite(countVal) ? `n=${countVal}` : ""}
                      {Number.isFinite(rVal) ? ` · r=${rVal.toFixed(2)}` : ""}
                    </span>
                  </div>
                  {hasPoints && (
                    <div className="ww-fit-card-actions">
                      <button
                        type="button"
                        className="ww-mini-icon-btn"
                        aria-label={`下载 ${String(row.label)} 散点图 PNG`}
                        title="下载 PNG"
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadCardSvg(
                            e.currentTarget.closest("article"),
                            String(row.label),
                          );
                        }}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="ww-mini-icon-btn"
                        aria-label={`放大 ${String(row.label)} 散点图`}
                        title="放大查看"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFocusIndex(i);
                        }}
                      >
                        ↗
                      </button>
                    </div>
                  )}
                </div>
                {hasPoints && (
                  <div className="ww-fit-card-eq">
                    {regressionEquation(row)}
                  </div>
                )}
                {hasPoints ? (
                  <div
                    className="ww-fit-open"
                    role="button"
                    tabIndex={0}
                    aria-label={"放大 " + String(row.label) + " 散点图"}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setFocusIndex(i);
                      }
                    }}
                  >
                    <Plot compact row={row} />
                  </div>
                ) : (
                  <p className="ww-inline-note">没有同期有效样本</p>
                )}
                {row.reason ? (
                  <p className="ww-inline-note">{String(row.reason)}</p>
                ) : (
                  !row.sufficient_samples && (
                    <p className="ww-inline-note">低样本：不足30对</p>
                  )
                )}
              </article>
            );
          })}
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
            className="ww-rose-dialog ww-fit-dialog ar-detail"
            aria-label="散点图详情"
            ref={dialog}
            onClose={() => setFocusIndex(null)}
            onKeyDown={(ev) => {
              if (ev.key === "ArrowLeft") stepFocus(-1);
              if (ev.key === "ArrowRight") stepFocus(1);
            }}
            onClick={(e) => {
              if (e.target === dialog.current) dialog.current.close();
            }}
          >
            <div className="ww-modal-toolbar">
              <strong>
                {String(focus.label)} · {regressionEquation(focus)}
              </strong>
              <div className="ww-modal-actions">
                {rows.length > 1 && (
                  <>
                    <button
                      type="button"
                      className="ww-button"
                      onClick={() => stepFocus(-1)}
                    >
                      ‹ 上一扇区
                    </button>
                    <button
                      type="button"
                      className="ww-button"
                      onClick={() => stepFocus(1)}
                    >
                      下一扇区 ›
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="ww-button"
                  onClick={() =>
                    downloadCardSvg(modalBodyRef.current, String(focus.label))
                  }
                >
                  ↓ PNG
                </button>
                <button
                  type="button"
                  className="ww-button"
                  onClick={() => dialog.current?.close()}
                >
                  关闭 ×
                </button>
              </div>
            </div>
            <div ref={modalBodyRef}>
              <ScatterPlot row={focus} />
            </div>
          </dialog>,
          document.body,
        )}
    </div>
  );
}
