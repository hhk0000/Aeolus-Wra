import { useState, type FormEvent } from "react";
import { api } from "./api";
import { DataTable } from "./BaseResultView";

type Estimate = {
  station: null | { speed: number; count: number; coefficient_policy: string };
  bases: Record<string, [number, number]>;
  rows: {
    height: number;
    methods: Record<string, number>;
    method: string;
    maximum: number;
    gust: number | null;
    standard: number;
    wind_class: string | null;
  }[];
};

export type ExtremeRecord = {
  runId?: string;
  fields: Record<string, string>;
  pressure: boolean;
  station: boolean;
  place: string;
  wind: string;
  origin: string;
  result: Estimate;
};

export function ExtremeTable({
  record,
  configure,
}: {
  record?: ExtremeRecord;
  configure: () => void;
}) {
  if (!record)
    return (
      <div className="ww-panel">
        <p>当前测风塔暂无本次分析的估算结果。</p>
        <button className="ww-button" onClick={configure}>
          前往分析配置 · 极限风速 →
        </button>
      </div>
    );
  return (
    <DataTable
      continuous
      rows={record.result.rows.map((r) => ({
        "高度（m）": r.height,
        "极值Ⅰ型（m/s）": r.methods["极值Ⅰ型"]?.toFixed(2) ?? "未选用",
        "风压法（m/s）": r.methods["风压法"]?.toFixed(2) ?? "未选用",
        "10 min 最大风速（m/s）": r.maximum.toFixed(2),
        取值方法: r.method,
        "极大风速（m/s）": r.gust?.toFixed(2) ?? "未估算",
        "标准密度最大风速（m/s）": r.standard.toFixed(2),
        风速等级初筛: r.wind_class ?? "专项复核",
      }))}
    />
  );
}

export function FeasibilityExtreme({
  tower,
  height,
  density,
  saved,
  save,
  open,
}: {
  tower: string;
  height: string;
  density: unknown;
  saved?: ExtremeRecord;
  save: (record: ExtremeRecord) => void;
  open: () => void;
}) {
  const fields = saved?.fields;
  const [pressure, setPressure] = useState(saved?.pressure ?? true),
    [station, setStation] = useState(saved?.station ?? false);
  const [result, setResult] = useState(saved?.result);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [place, setPlace] = useState(saved?.place ?? ""),
    [wind, setWind] = useState(saved?.wind ?? ""),
    [origin, setOrigin] = useState(saved?.origin ?? "");
  function clear() {
    setResult(undefined);
    setError("");
  }
  async function lookup() {
    clear();
    setBusy(true);
    setOrigin("");
    setWind("");
    try {
      const response = await api<{
        station: null | {
          province: string;
          name: string;
          pressure: number;
          level: string;
        };
      }>(
        "/reports/assessment/pressure-match?place=" +
          encodeURIComponent(place.trim()),
      );
      const s = response.station;
      if (!s) throw new Error("未唯一匹配，请补充省市区县或手工录入风压。");
      setWind(String(s.pressure));
      setOrigin(
        s.province +
          " · " +
          s.name +
          "（" +
          ({ province: "省级回退", city: "市级", county: "区县级" }[s.level] ??
            "匹配站点") +
          "，请核对适用性）",
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    clear();
    const form = new FormData(e.currentTarget);
    const value = (k: string) => String(form.get(k) ?? "").trim();
    try {
      const heights = value("heights")
        .split(/[，,\s、]+/)
        .map(Number);
      if (!heights.every((h) => Number.isFinite(h) && h > 0))
        throw new Error("请输入正数高度，多个高度用逗号分隔。");
      const series = station
        ? value("series")
            .split(/\r?\n/)
            .filter((s) => s.trim())
            .map((line) =>
              line
                .trim()
                .split(/[，,\s]+/)
                .map(Number),
            )
        : [];
      if (
        station &&
        (series.length < 10 ||
          series.some(
            (a) =>
              a.length !== 2 ||
              !Number.isInteger(a[0]) ||
              !Number.isFinite(a[1]) ||
              a[1] <= 0,
          ))
      )
        throw new Error("请按每行“年份 风速”输入至少 10 年数据。");
      setBusy(true);
      const estimate = await api<Estimate>("/feasibility/extremes", {
        heights,
        density: Number(value("density")),
        shear: Number(value("shear")),
        gust: value("gust") ? Number(value("gust")) : null,
        pressure: pressure ? Number(wind) : null,
        station: station
          ? {
              years: series.map((a) => a[0]),
              maxima: series.map((a) => a[1]),
              confirmed: form.has("confirmed"),
              interpolate: form.has("interpolate"),
              slope: Number(value("slope")),
              intercept: Number(value("intercept")),
              target_height: Number(value("target")),
            }
          : null,
      });
      save({
        fields: Object.fromEntries(
          Array.from(form.entries(), ([k, v]) => [k, String(v)]),
        ),
        pressure,
        station,
        place,
        wind,
        origin,
        result: estimate,
      });
      setResult(estimate);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="ww-feasibility" onSubmit={submit} onChange={clear}>
      <fieldset disabled={busy}>
        <legend>五十年极大风速 · 可研 2.12 · {tower} · 50 年一遇</legend>
        <div className="ww-fields">
          <label>
            目标高度（m）
            <input
              required
              name="heights"
              placeholder="多个高度用逗号分隔"
              defaultValue={fields?.heights ?? height}
            />
          </label>
          <label>
            场址空气密度（kg/m³）
            <input
              type="number"
              step="any"
              required
              name="density"
              defaultValue={
                fields?.density ?? (typeof density === "number" ? density : "")
              }
            />
          </label>
          <label>
            风切变指数 α
            <input
              name="shear"
              defaultValue={fields?.shear}
              type="number"
              step="any"
              required
            />
          </label>
          <label>
            阵风系数（选填）
            <input
              name="gust"
              defaultValue={fields?.gust}
              type="number"
              min="1"
              step="any"
              placeholder="留空仅估算 10 min 最大值"
            />
          </label>
        </div>
        <label>
          <input
            type="checkbox"
            checked={pressure}
            onChange={(e) => setPressure(e.target.checked)}
          />{" "}
          基本风压法
        </label>
        <div hidden={!pressure}>
          <p>
            按场址空气密度将基本风压换算为 10 m
            风速，再按风切变指数换算至目标高度。
          </p>
          <div className="ww-fields">
            <label>
              省市区县
              <input
                value={place}
                onChange={(e) => {
                  setPlace(e.target.value);
                  if (origin) setWind("");
                  setOrigin("");
                }}
              />
            </label>
            <button
              className="ww-button"
              type="button"
              disabled={!place.trim()}
              onClick={lookup}
            >
              查询风压库
            </button>
            <label>
              50 年基本风压（kN/m²）
              <input
                type="number"
                step="any"
                required={pressure}
                disabled={!pressure}
                value={wind}
                onChange={(e) => {
                  setOrigin("");
                  setWind(e.target.value);
                }}
              />
            </label>
          </div>
          {origin && <p>{origin}</p>}
        </div>
        <label>
          <input
            type="checkbox"
            checked={station}
            onChange={(e) => setStation(e.target.checked)}
          />{" "}
          极值Ⅰ型法 · 气象站大风相关换算
        </label>
        <fieldset hidden={!station} disabled={!station}>
          <label>
            订正后逐年最大 10 min 平均风速（m/s）
            <textarea
              name="series"
              defaultValue={fields?.series}
              rows={5}
              required
              placeholder="每行输入年份和风速，支持粘贴两列，至少连续 10 年"
            />
          </label>
          <p>
            大风相关方程 y = ax + b。x 为气象站原高度风速，y
            为测风塔相关高度风速。
          </p>
          <div className="ww-fields">
            <label>
              斜率 a
              <input
                required
                name="slope"
                defaultValue={fields?.slope}
                type="number"
                step="any"
              />
            </label>
            <label>
              截距 b（m/s）
              <input
                required
                name="intercept"
                defaultValue={fields?.intercept}
                type="number"
                step="any"
              />
            </label>
            <label>
              测风塔相关高度（m）
              <input
                required
                name="target"
                defaultValue={fields?.target}
                type="number"
                step="any"
              />
            </label>
          </div>
          <label>
            <input
              name="confirmed"
              defaultChecked={!!fields?.confirmed}
              required
              type="checkbox"
            />{" "}
            已核对年最大序列独立、同质、连续，回归系数适用于上述站点及高度
          </label>
          <label>
            <input
              name="interpolate"
              defaultChecked={!!fields?.interpolate}
              type="checkbox"
            />{" "}
            样本年数不在系数表时允许表内线性插值
          </label>
        </fieldset>
        <button
          className="ww-button primary"
          type="submit"
          disabled={!pressure && !station}
        >
          {busy ? "处理中…" : "计算并保存结果"}
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {result && (
        <section className="ww-panel" aria-live="polite">
          <h3>{tower} · 各高度估算结果（m/s）</h3>
          {result.station && (
            <p>
              气象站 {result.station.count} 年极值Ⅰ型拟合 ·{" "}
              {result.station.speed.toFixed(2)} m/s（
              {result.station.coefficient_policy === "exact-table"
                ? "查表"
                : "线性插值"}
              ）
            </p>
          )}
          {Object.entries(result.bases).map(([name, [v, h]]) => (
            <p key={name}>
              {name} · 场址 {h} m 高度 {v.toFixed(2)} m/s
            </p>
          ))}
          <button type="button" className="ww-button" onClick={open}>
            查看方法对比表 →
          </button>
          <p>
            同高度取已选方法中较大的 10 min
            最大风速，乘项目阵风系数估算极大风速。等级初筛使用标准密度下的 10
            min 最大风速，仅供复核。
          </p>
        </section>
      )}
    </form>
  );
}
