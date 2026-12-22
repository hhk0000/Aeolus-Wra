import { projectPath, analysisKey, referenceKey } from "./engineeringFlow";
import { OUTPUTS, type WorkspaceViewProps, type WorkspaceTab } from "./model";
import type { GalleryTarget } from "./ResultsWorkspace";
type Row = Record<string, unknown>;
export default function EngineeringResults({
  state,
  review = false,
  go,
  onOpenGallery,
}: Pick<WorkspaceViewProps, "state"> & {
  review?: boolean;
  go: (id: WorkspaceTab) => void;
  onOpenGallery: (target?: GalleryTarget) => void;
}) {
  const tower = state.towers.find((t) => t.id === state.activeTowerId)!;
  const hasResult = state.files.some(
    (file) =>
      file.kind === "result" && file.towerId === tower.id && file.dataset,
  );
  const run = state.analysisRuns[tower.id];
  const fresh = run && state.analysisKeys?.[tower.id] === analysisKey(state);
  const out = fresh ? run.outputs : {};
  const heights = (out.monthly?.summary?.channels ?? []) as Row[];
  const matches = heights.filter(
    (c) => Number(c.height) === Number(tower.hubHeight),
  );
  const hub = matches.length === 1 ? matches[0] : undefined;
  const rows = (out.monthly?.rows ?? []).filter(
    (row) => hub && row.channel === hub.channel && row.height === hub.height,
  );
  const max = Math.max(1, ...rows.map((r) => Number(r.mean_speed) || 0));
  const monthly = Array.from({ length: 12 }, (_, i) =>
    rows.find((r) => Number(r.period) === i + 1),
  );
  const path = projectPath(state);
  const long =
    state.referenceKeys?.[tower.id] === referenceKey(state) &&
    state.longTermRuns[tower.id]?.outputs["reference-years"]?.status ===
      "ready";
  const chapters: [string, string, WorkspaceTab][] = [
    ["2.1–2.2 编制依据与场址", "核对资料", "data"],
    [path.source, "查看文件", "data"],
    [
      path.reference,
      state.useStation
        ? state.stationBasis?.trim()
          ? "核对外部依据"
          : "待补依据"
        : long
          ? "核对统计窗口"
          : "待分析",
      "long-term",
    ],
    [
      path.site,
      !fresh
        ? "待计算"
        : path.virtual
          ? out.monthly?.status === "ready"
            ? "核对风况"
            : "核对序列"
          : out.shear?.status === "ready" && out.turbulence?.status === "ready"
            ? "核对统计"
            : "核对质控资料",
      "period",
    ],
    ...(path.compare
      ? [
          [
            path.virtual ? "多点同期对比" : "多塔同期对比",
            "查看配对",
            "concurrent",
          ] as [string, string, WorkspaceTab],
        ]
      : []),
    [
      path.correction,
      "核对订正依据",
      state.useStation ? "long-term" : "period",
    ],
    [path.hub, hub ? "已有月统计" : "核对高度与结果", "hub"],
    ["2.12 极限风速", "专项复核", "extreme"],
  ];
  if (review)
    return (
      <section className="ww-panel">
        <div className="eng-line">
          <strong>{tower.name} · 第二章复核</strong>
          <button className="ww-text-button" onClick={() => onOpenGallery()}>
            图表中心 →
          </button>
        </div>
        {chapters.map(([name, status, id]) => (
          <div key={name} className="eng-row eng-line">
            <span>{name}</span>
            <button className="ww-text-button" onClick={() => go(id)}>
              {status} →
            </button>
          </div>
        ))}
        <small>2.13 灾害性天气、2.14 综合评价与建议需人工复核。</small>
      </section>
    );
  return (
    <section className="ww-panel">
      <div className="eng-line">
        <strong>
          {tower.name} ·{" "}
          {tower.hubHeight ? tower.hubHeight + " m" : "轮毂高度待确认"}
        </strong>
        <button className="ww-text-button" onClick={() => go("period")}>
          修改代表年与高度
        </button>
      </div>
      {!hasResult && !hub ? (
        <div className="eng-line">
          <small>当前{path.virtual ? "虚拟点" : "测风塔"}缺少结果数据。</small>
          <button className="ww-button" onClick={() => go("data")}>
            导入结果数据 →
          </button>
        </div>
      ) : !fresh ? (
        <button className="ww-button" onClick={() => go("period")}>
          {run ? "计算条件已变化，返回代表年分析重算" : "进入代表年分析并计算"}{" "}
          →
        </button>
      ) : !hub ? (
        <p>
          {out.monthly?.reason ??
            (matches.length > 1
              ? "同高度有多个通道，请在图表中心核对。"
              : "未匹配轮毂高度，请核对结果文件与测层。")}
        </p>
      ) : (
        <>
          <div className="eng-line">
            <span>
              平均风速 <b>{Number(hub.mean_speed).toFixed(2)} m/s</b>
            </span>
            <span>
              风功率密度 <b>{Number(hub.power_density).toFixed(1)} W/m²</b>
            </span>
          </div>
          <div className="eng-months" aria-label="各月平均风速（米每秒）">
            {monthly.map((r, i) => (
              <div key={i}>
                <span>
                  {typeof r?.mean_speed === "number"
                    ? r.mean_speed.toFixed(2)
                    : "—"}
                </span>
                <i
                  style={{
                    height:
                      typeof r?.mean_speed === "number"
                        ? (120 * r.mean_speed) / max
                        : 0,
                  }}
                />
                <small>{i + 1}月</small>
              </div>
            ))}
          </div>
        </>
      )}
      <div className="eng-line">
        {OUTPUTS.filter(
          (o) => o.kind === "result" && out[o.id]?.status === "ready",
        ).map((o) => (
          <button
            className="ww-text-button"
            key={o.id}
            onClick={() => onOpenGallery({ filter: "result", activeId: o.id })}
          >
            {o.title} ↗
          </button>
        ))}
      </div>
    </section>
  );
}
