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
  binding?: number;
  sizeConfirmed?: boolean;
  cp: number;
  confirmed?: boolean;
  inferred: boolean;
  notices: string[];
};
type Upload = { id: string; name: string; tables: TableData[] };
type Props = {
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
    let sizeConfirmed = false;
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
        sizeConfirmed = window.confirm(
          [
            curve.model + " 曲线参数与正选机型不一致或缺失。",
            "曲线：" + curve.capacity + " MW，" + curve.diameter + " m",
            "发电量表：" +
              (capacity ?? "未知") +
              " MW，" +
              (diameter ?? "未知") +
              " m",
            "仍要手动关联吗？此操作不确认发电量估算依据。",
          ].join("\n"),
        );
        if (!sizeConfirmed) return;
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
    <section>
      <div
        className="ww-dropzone"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          stage(Array.from(e.dataTransfer.files));
        }}
      >
        <label className="ww-dropzone-trigger">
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
          <div className="ww-dropzone-empty">
            <strong>拖入或点击选择项目资料 · 支持多选</strong>
            <small>
              中尺度及雷暴 TXT · 发电量表 XLSX / CSV / TSV · 机位 KMZ / KML ·
              功率曲线 WTG / XLSX / CSV
            </small>
          </div>
        </label>
      </div>
      {pending.length > 0 && (
        <fieldset disabled={locked} style={{ border: 0, padding: "12px 0" }}>
          {pending.map((x, i) => (
            <div className="ww-report-actions" key={i}>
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
      {!!curves.length && <h3>机型与功率曲线</h3>}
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
      {curves.map((c, i) => (
        <div key={c.id + i}>
          <strong>
            {c.name} · {c.model} · {c.capacity} MW · {c.diameter} m · 最大 Cp{" "}
            {c.cp.toFixed(3)}
          </strong>
          <p>
            {c.rho.toFixed(3)} kg/m³ · 切出 {c.cut_out} m/s{" "}
            {c.inferred ? "（参考值）" : ""} {c.notices.join(" ")}
          </p>
          {site != null && site.toFixed(3) !== c.rho.toFixed(3) && (
            <p>
              注：本功率曲线对应空气密度为 {c.rho.toFixed(3)}{" "}
              kg/m³，与轮毂高度场址空气密度 {site.toFixed(3)} kg/m³ 不同；Cp
              按曲线自身密度计算，未对曲线做空气密度折算。
            </p>
          )}
          {state.energy && (
            <label>
              发电量表中的机型
              <select
                value={c.binding ?? ""}
                onChange={(e) => bind(i, +e.target.value || undefined)}
              >
                <option value="">自动匹配（型号、容量、叶轮直径）</option>
                {models.map((x) => (
                  <option key={x.index} value={x.index}>
                    {x.index} · {x.original} {x.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={() => save(curves.filter((_, j) => i !== j))}
          >
            移除曲线
          </button>
        </div>
      ))}
      {!!curves.length && state.energy && (
        <label>
          <input
            type="checkbox"
            checked={curves.every((c) => c.confirmed)}
            onChange={(e) =>
              change({
                curves: curves.map((c) => ({
                  ...c,
                  confirmed: e.target.checked,
                })),
                curveEnergyId: state.energy?.id,
              })
            }
          />
          我确认上传的发电量表使用了上述曲线（仅用于报告说明，不重算电量）
        </label>
      )}
    </section>
  );
}
