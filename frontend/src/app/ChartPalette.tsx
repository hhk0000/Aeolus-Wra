import {
  palettes,
  colorKeys,
  type ReadingSettings,
  type ChartColors,
} from "./chartReading";
const labels: Record<keyof ChartColors, string> = {
  windSpeed: "风速",
  windPower: "风功率 / 风能",
  windDirection: "风向",
  windEnergyRose: "风能玫瑰",
  fitLine: "拟合线",
  compareSeries: "对比参考线 B",
  meanLine: "均值线",
  ti: "代表湍流",
  iecA: "IEC A",
  iecB: "IEC B",
  iecC: "IEC C",
  tiMean: "平均湍流",
  tiStd: "标准差",
  tiCharacteristic: "特征湍流",
};
const hints = [
  "主曲线与数据 A",
  "双轴虚线与频率柱",
  "风向频率",
  "风能占比",
  "Weibull 分布",
  "叠加曲线与同期柱",
];
const names = {
  classic: "经典工程（默认）",
  tech: "清冷科技",
  research: "柔和科研",
  colorblind: "高对比色盲友好",
};
export function PaletteEditor({
  value,
  change,
}: {
  value: ReadingSettings;
  change: (v: ReadingSettings) => void;
}) {
  const c = value.colors;
  function apply(id: keyof typeof palettes) {
    change({ ...value, paletteId: id, colors: palettes[id] });
  }
  function picker(key: keyof ChartColors, i: number) {
    return (
      <label key={key}>
        <span>
          {labels[key]}
          {i < 6 && <small>{hints[i]}</small>}
        </span>
        <input
          aria-label={labels[key]}
          type="color"
          value={c[key]}
          onChange={(e) =>
            change({
              ...value,
              paletteId: "custom",
              colors: { ...c, [key]: e.target.value.toUpperCase() },
            })
          }
        />
        <code>{c[key]}</code>
      </label>
    );
  }
  return (
    <div className="palette-editor">
      <div className="palette-grid">
        {(Object.keys(names) as (keyof typeof names)[]).map((id) => (
          <button
            type="button"
            key={id}
            aria-pressed={value.paletteId === id}
            onClick={() => apply(id)}
          >
            {names[id]}
            <span>
              {colorKeys.slice(0, 6).map((k) => (
                <i key={k} style={{ background: palettes[id][k] }} />
              ))}
            </span>
          </button>
        ))}
      </div>
      <svg
        viewBox="0 0 480 76"
        role="img"
        aria-label="图表配色预览"
        fill="none"
        strokeWidth="2.5"
      >
        {[18, 38, 58].map((y) => (
          <path key={y} stroke="#e2e8f0" strokeWidth="1" d={`M10 ${y}H365`} />
        ))}
        <path
          stroke={c.windSpeed}
          d="M10 55L75 30 130 38 200 12 250 26 305 19 365 40"
        />
        <path
          stroke={c.windPower}
          strokeDasharray="7 4"
          d="M10 36L75 46 130 16 200 35 250 17 305 43 365 28"
        />
        <path
          stroke={c.compareSeries}
          d="M10 60L75 54 130 59 200 43 250 51 305 32 365 53"
        />
        <path stroke={c.fitLine} strokeDasharray="2 4" d="M10 49L365 14" />
        <path
          stroke={c.windDirection}
          fill={c.windDirection}
          fillOpacity=".12"
          d="M420 8L432 23 455 36 429 51 420 68 413 49 390 38 412 25Z"
        />
        <path
          stroke={c.windEnergyRose}
          d="M420 22L445 14 434 39 446 55 420 48 404 60 410 35Z"
        />
      </svg>
      <div className="palette-grid">{colorKeys.slice(0, 6).map(picker)}</div>
      <details>
        <summary>更多系列色</summary>
        <div className="palette-grid">
          {colorKeys.slice(6).map((k) => picker(k, 6))}
        </div>
      </details>
      <button
        className="ww-button"
        type="button"
        onClick={() => apply("classic")}
      >
        恢复默认配色
      </button>
    </div>
  );
}
export function ExportPalette({
  classic,
  change,
}: {
  classic: boolean;
  change: (v: boolean) => void;
}) {
  return (
    <label className="export-palette">
      导出图表配色
      <select
        value={classic ? "classic" : "current"}
        onChange={(e) => change(e.target.value === "classic")}
      >
        <option value="current">使用当前自定义配色</option>
        <option value="classic">使用经典工程默认配色</option>
      </select>
    </label>
  );
}
