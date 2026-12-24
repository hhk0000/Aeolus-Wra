import { MaterialRow, Glyph } from "./MaterialRow";
import { importDocuments } from "./importDocuments";
import type { MesoscaleModel } from "./useMesoscale";
import { useState } from "react";
import { api } from "../api";
import type { Assessment } from "./assessmentModel";

type TableData = {
  model: string;
  diameter?: number;
  suggested_diameter?: number;
  rho?: number;
  cut_in?: number;
  cut_out?: number;
  capacity?: number;
  points: [number, number, number | null][];
  notices: string[];
};
export type Curve = {
  id: string;
  name: string;
  table: number;
  model: string;
  diameter: number;
  rho: number;
  capacity: number;
  cut_out: number;
  referenceOnly?: boolean;
  binding?: number;
  sizeConfirmed?: boolean;
  cp: number;
  confirmed?: boolean;
  inferred: boolean;
  notices: string[];
};
type Upload = { id: string; name: string; tables: TableData[] };
type Props = {
  before: React.ReactNode;
  after: React.ReactNode;
  importFile: MesoscaleModel["upload"];
  importKMZ: MesoscaleModel["uploadEnergyKMZ"];
  loading: boolean;
  state: Assessment;
  change: (patch: Partial<Assessment>) => void;
  site?: number;
};

export default function CurvePanel({
  state,
  change,
  site,
  before,
  after,
  importFile,
  importKMZ,
  loading,
}: Props) {
  const [queue, setQueue] = useState<Upload[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const file = queue[0],
    table = file?.tables[index];
  const curves = state.curves ?? [];
  const models = state.energy?.models ?? [];
  function save(next: Curve[]) {
    change({
      curves: next.map((c) => ({ ...c, confirmed: false })),
      curveEnergyId: state.energy?.id,
    });
  }
  const labels = {
    source: "中尺度风速",
    thunderstorm: "雷暴分析 · 1 h 风速",
    energy: "逐台发电量表",
    kmz: "机位分组",
    curve: "机型功率曲线",
  };
  type Kind = keyof typeof labels;
  type Item = { file: File; kind: Kind | ""; options: Kind[] };
  const [pending, setPending] = useState<Item[]>([]);
  const locked = loading || busy || !!file;
  function stage(files: File[]) {
    if (locked) return;
    const batch: Item[] = [];
    for (const f of files) {
      const ext = f.name.split(".").pop()?.toLowerCase();
      const options: Kind[] =
        ext === "txt"
          ? ["source", "thunderstorm"]
          : ext === "kmz" || ext === "kml"
            ? ["kmz"]
            : ext === "wtg"
              ? ["curve"]
              : ext === "tsv"
                ? ["energy"]
                : ext === "xlsx" || ext === "csv"
                  ? ["energy", "curve"]
                  : [];
      if (!options.length) {
        setError(
          ext === "xls"
            ? "请将旧版 .xls 另存为 .xlsx 后重新导入。"
            : "不支持此格式：" + f.name,
        );
        return;
      }
      batch.push({
        file: f,
        options,
        kind: options.length === 1 ? options[0] : ext === "txt" ? "source" : "",
      });
    }
    setError("");
    setPending([...pending, ...batch]);
  }
  const duplicate = (["source", "energy", "kmz", "thunderstorm"] as const).find(
    (k) => pending.filter((x) => x.kind === k).length > 1,
  );
  async function submit() {
    if (locked || duplicate || pending.some((x) => !x.kind)) return;
    setBusy(true);
    setError("");
    const find = (kind: Kind) => pending.find((x) => x.kind === kind)?.file;
    try {
      const ok = await importDocuments(find, importFile, importKMZ, (kind) =>
        setPending((prev) =>
          prev.filter(
            (x) => x.kind !== kind && !(kind === "energy" && x.kind === "kmz"),
          ),
        ),
      );
      if (!ok) return;
      const files = pending
        .filter((x) => x.kind === "curve")
        .map((x) => x.file);
      if (files.length) await upload(files);
    } finally {
      setBusy(false);
    }
  }
  async function upload(files: File[]) {
    setError("");
    setBusy(true);
    try {
      const records = [];
      for (const f of files) {
        const form = new FormData();
        form.set("file", f);
        records.push(
          await api<Upload>("/reports/assessment/files/curve", form),
        );
      }
      setPending([]);
      setQueue(records);
      setIndex(records[0]?.tables.length === 1 ? 0 : -1);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  function advance() {
    setQueue(queue.slice(1));
    setIndex(queue[1]?.tables.length === 1 ? 0 : -1);
    setError("");
  }
  function bind(i: number, binding?: number) {
    const curve = curves[i];
    const model = models.find((x) => x.index === binding);
    const sizeConfirmed = false;
    if (model) {
      const override = state.energySettings?.model_overrides?.[model.index];
      const capacity = override?.capacity ?? model.capacity;
      const diameter = override?.diameter ?? model.diameter;
      if (
        capacity == null ||
        diameter == null ||
        Math.abs(capacity - curve.capacity) > 1e-6 ||
        Math.abs(diameter - curve.diameter) > 1e-6
      ) {
        const displayOnly = window.confirm(
          [
            curve.model + " 曲线参数与正选机型不一致或缺失。",
            "曲线：" + curve.capacity + " MW，" + curve.diameter + " m",
            "发电量表：" +
              (capacity ?? "未知") +
              " MW，" +
              (diameter ?? "未知") +
              " m",
            "改为仅在报告展示这条曲线吗？取消可重新选择机型。",
          ].join("\n"),
        );
        if (displayOnly)
          update(i, {
            binding: undefined,
            sizeConfirmed: false,
            referenceOnly: true,
          });
        return;
      }
    }
    update(i, { binding, sizeConfirmed });
  }
  function update(i: number, patch: Partial<Curve>) {
    change({
      curves: curves.map((c, j) => ({
        ...c,
        confirmed: false,
        ...(j === i ? patch : {}),
      })),
      curveEnergyId: state.energy?.id,
    });
  }
  return (
    <section className="mat-hub">
      <header>
        <h2>项目资料</h2>
        <span>
          已导入{" "}
          {
            [
              state.source,
              state.thunderstormSource,
              state.energyKMZ,
              ...curves,
              state.energy,
            ].filter(Boolean).length
          }{" "}
          份
        </span>
      </header>
      <div
        className="mat-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          stage(Array.from(e.dataTransfer.files));
        }}
      >
        <label className="mat-picker">
          <input
            type="file"
            multiple
            disabled={locked}
            accept=".txt,.xlsx,.csv,.tsv,.kmz,.kml,.wtg,.xls"
            onChange={(e) => {
              stage(Array.from(e.currentTarget.files ?? []));
              e.currentTarget.value = "";
            }}
          />
          <span className="mat-art">
            <Glyph name="upload" />
          </span>
          <div>
            <b>拖放文件至此，或点击选择</b>
            <small>支持多选，可同时导入测风数据、机位、曲线和发电量表</small>
          </div>
          <span className="mat-browse">{locked ? "处理中…" : "选择文件"}</span>
        </label>
      </div>
      {pending.length > 0 && (
        <fieldset disabled={locked} style={{ border: 0, padding: "12px 0" }}>
          {pending.map((x, i) => (
            <div className="mat-stage" key={i}>
              <span style={{ flex: 1, overflowWrap: "anywhere" }}>
                {x.file.name}
              </span>
              <select
                aria-label={x.file.name + " 的用途"}
                value={x.kind}
                onChange={(e) =>
                  setPending(
                    pending.map((v, j) =>
                      j === i ? { ...v, kind: e.target.value as Kind } : v,
                    ),
                  )
                }
              >
                <option value="">选择资料用途</option>
                {x.options.map((k) => (
                  <option key={k} value={k}>
                    {labels[k]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="ww-button"
                onClick={() => {
                  setPending(pending.filter((_, j) => i !== j));
                  setError("");
                }}
              >
                移除
              </button>
            </div>
          ))}
          {duplicate && (
            <p role="alert">
              {labels[duplicate]}只支持一份，请调整用途或移除重复文件。
            </p>
          )}
          <button
            type="button"
            className="ww-button primary"
            disabled={!!duplicate || pending.some((x) => !x.kind)}
            onClick={() => void submit()}
          >
            确认导入（{pending.length}）
          </button>
        </fieldset>
      )}

      {!file && error && <p role="alert">{error}</p>}
      {file && (
        <dialog
          ref={(el) => {
            if (el && !el.open) el.showModal();
          }}
          onCancel={advance}
        >
          <h3>{file.name}</h3>
          {file.tables.length > 1 && (
            <label>
              选择性能表
              <select value={index} onChange={(e) => setIndex(+e.target.value)}>
                <option value="-1">请选择曲线空气密度</option>
                {file.tables.map((t, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {t.rho} kg/m³
                  </option>
                ))}
              </select>
            </label>
          )}
          {table && (
            <form
              key={file.id + "-" + index}
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const diameter = Number(data.get("diameter")),
                  rho = Number(data.get("rho")),
                  cut_out = Number(data.get("cut_out")),
                  capacity = Number(data.get("capacity"));
                const points = table.points.filter(
                  ([v, p]) =>
                    v > 0 &&
                    v >= Number(table.cut_in ?? 0) &&
                    p > 0 &&
                    v <= cut_out,
                );
                if (
                  points.length < 2 ||
                  Math.max(...points.map((p) => p[1])) <
                    0.995 * Math.max(...table.points.map((p) => p[1]))
                ) {
                  setError("有效发电点不足两个或切出风速低于额定风速");
                  return;
                }
                const cp = Math.max(
                  ...points.map(
                    ([v, p]) =>
                      (8000 * p) / (rho * Math.PI * diameter ** 2 * v ** 3),
                  ),
                );
                save([
                  ...curves,
                  {
                    id: file.id,
                    name: file.name,
                    model: table.model,
                    table: index,
                    rho,
                    diameter,
                    capacity,
                    cut_out,
                    cp,
                    inferred: !table.cut_out,
                    notices: table.notices,
                  },
                ]);
                advance();
              }}
            >
              <p>{table.model}</p>
              <label>
                空气密度（kg/m³）
                <input
                  name="rho"
                  type="number"
                  min=".001"
                  max="2.999999"
                  step="any"
                  required
                  defaultValue={table.rho}
                  readOnly={!!table.rho}
                />
              </label>
              <label>
                风轮直径（m）
                {!table.diameter && table.suggested_diameter
                  ? "（型号推断，请核对）"
                  : ""}
                <input
                  name="diameter"
                  type="number"
                  min=".01"
                  step="any"
                  required
                  defaultValue={table.diameter ?? table.suggested_diameter}
                  readOnly={!!table.diameter}
                />
              </label>
              <label>
                单机容量（MW）
                <input
                  name="capacity"
                  type="number"
                  min=".001"
                  step="any"
                  required
                  defaultValue={
                    table.capacity ??
                    +(
                      Math.max(...table.points.map((p) => p[1])) / 1000
                    ).toFixed(2)
                  }
                />
              </label>
              <label>
                切出风速（m/s）
                <input
                  name="cut_out"
                  type="number"
                  min=".01"
                  step="any"
                  required
                  defaultValue={
                    table.cut_out ??
                    Math.max(
                      ...table.points.filter((p) => p[1] > 0).map((p) => p[0]),
                    )
                  }
                />
              </label>
              {!table.cut_out && <p>由曲线末个有效出力点推断，请核对</p>}
              {error && <p role="alert">{error}</p>}
              <button type="submit">确认参数</button>
            </form>
          )}
          <button type="button" onClick={advance}>
            取消此文件
          </button>
        </dialog>
      )}
      <div className="mat-list">
        <div className="mat-head">
          <span>资料类型</span>
          <span>文件与参数</span>
          <span>状态</span>
          <span />
        </div>
        {before}
        {!curves.length && (
          <MaterialRow
            icon="curve"
            title="功率曲线"
            meta="支持多机型 · WTG / XLSX / CSV"
          />
        )}
        {curves.map((c, i) => {
          const different =
            site != null && site.toFixed(3) !== c.rho.toFixed(3);
          return (
            <MaterialRow
              key={c.id + "-" + i}
              icon="curve"
              title={curves.length > 1 ? "功率曲线 " + (i + 1) : "功率曲线"}
              name={c.name}
              meta={[
                c.model,
                c.capacity + " MW",
                "Ø " + c.diameter + " m",
                c.rho.toFixed(3) + " kg/m³",
              ].join("  ·  ")}
              status={
                c.referenceOnly ? "仅展示" : c.binding ? "手动关联" : undefined
              }
              disabled={locked}
              remove={() => save(curves.filter((_, j) => i !== j))}
            >
              <details>
                <summary>
                  {state.energy ? "机型关联与参数" : "曲线参数"}
                  {different && (
                    <em>密度差异 · 场址 {site.toFixed(3)} kg/m³</em>
                  )}
                </summary>
                <div className="mat-extra">
                  <div>
                    最大 Cp {c.cp.toFixed(3)} · 切出风速 {c.cut_out} m/s{" "}
                    {c.inferred ? "（参考值）" : ""} {c.notices.join(" ")}
                  </div>
                  {different && (
                    <div>
                      曲线 {c.rho.toFixed(3)} kg/m³，场址 {site.toFixed(3)}{" "}
                      kg/m³。Cp 按曲线自身密度计算，未对曲线做空气密度折算。
                    </div>
                  )}
                  {state.energy && (
                    <div className="mat-options">
                      <label>
                        曲线用途
                        <select
                          value={c.referenceOnly ? "ref" : "energy"}
                          onChange={(e) =>
                            update(i, {
                              referenceOnly: e.target.value === "ref",
                              binding: undefined,
                              sizeConfirmed: false,
                            })
                          }
                        >
                          <option value="energy">发电量计算</option>
                          <option value="ref">仅在报告展示</option>
                        </select>
                      </label>
                      {!c.referenceOnly && (
                        <label>
                          发电量表中的机型
                          <select
                            value={c.binding ?? ""}
                            onChange={(e) =>
                              bind(i, +e.target.value || undefined)
                            }
                          >
                            <option value="">自动匹配</option>
                            {models.map((x) => (
                              <option key={x.index} value={x.index}>
                                {x.index} · {x.original} {x.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                  )}
                </div>
              </details>
            </MaterialRow>
          );
        })}
        {after}
      </div>
    </section>
  );
}
