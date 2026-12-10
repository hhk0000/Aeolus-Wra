import { useRef, useState, type MouseEvent } from "react";
import "./energyResultTable.css";

import {
  curtailedEnergy,
  formatTurbineDisplayId,
  groupStatus,
  groupTurbines,
  netEnergy,
  summarizeEnergy,
  turbineSize,
  hasCurrentEnergyCoordinates,
  type EnergyFile,
  type EnergySettings,
  type KMZFile,
  type KMZMatch,
  type Status,
  type ModelSize,
  type Turbine,
} from "./energyResultModel";

function number(value: number | null | undefined) {
  if (value == null) return "";
  // Exact binary half-cent ties are rounded to even, as in the Word exporter.
  if (Number.isSafeInteger(value * 8) && Math.abs(value * 8) % 2 === 1) {
    const lower = Math.floor(Math.abs(value) * 100);
    return ((Math.sign(value) * (lower + (lower % 2))) / 100).toFixed(2);
  }
  return value.toFixed(2);
}

function cleanCapacity(value: number) {
  return value.toFixed(2).replace(/\.?0+$/, "");
}

function modelName(index: number, { diameter, capacity }: ModelSize) {
  const name = "WTG" + index;
  if (!(capacity && diameter)) return name;
  const power = number(capacity).replace(/0$/, "");
  return name + "-" + diameter.toFixed(0) + "-" + power;
}

const labels: Record<Status, string> = {
  primary: "正选",
  backup: "备选",
  exclude: "已删除",
};
const groupChoices = [
  {
    value: "primary",
    label: "正",
    ariaLabel: "正选",
    title: "设为正选（参与装机与电量汇总）",
  },
  {
    value: "backup",
    label: "备",
    ariaLabel: "备选",
    title: "设为备选（写入表 2.3-1 求和下方，不计入汇总）",
  },
  {
    value: "exclude",
    label: "删",
    ariaLabel: "删除",
    title: "删除（不纳入主表统计与 Word 报告，可在下方已删除机位恢复）",
  },
] as const;

function CountField({
  label,
  count,
  max,
  onCount,
}: {
  label: string;
  count: number;
  max: number;
  onCount: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  return (
    <label className="ww-energy-field">
      <span>{label}</span>
      <input
        type="number"
        min="0"
        max={max}
        step="1"
        value={draft ?? String(count)}
        onBlur={() => {
          if (draft === "" && count !== 0) onCount(0);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onChange={(e) => {
          const raw = e.currentTarget.value.trim();
          if (raw === "" && !e.currentTarget.validity.badInput) {
            setDraft("");
            return;
          }
          if (!/^\d+$/.test(raw)) return;
          const next = Math.min(max, Number(raw));
          setDraft(String(next));
          if (next !== count) onCount(next);
        }}
      />
    </label>
  );
}

const sourceLabels = { wt: "WT", greenwich: "格林威治", standard: "兼容表" };

type SortKey =
  "wind" | "wake_wind" | "energy" | "net" | "curtailed" | "hours" | "wake";

type ColumnDef = {
  key: string;
  label: string;
  lines?: string[];
  unit?: string;
  title: string;
  align?: "left" | "center" | "right";
  sortKey?: SortKey;
};

export default function EnergyResultTable({
  file,
  kmz,
  match,
  settings,
  factor,
  busy,
  uploadingKMZ,
  onUploadKMZ,
  onRemoveKMZ,
  onManageFiles,
  onSettings,
}: {
  file?: EnergyFile;
  kmz?: KMZFile;
  match?: KMZMatch;
  settings: EnergySettings;
  factor?: number;
  busy: boolean;
  uploadingKMZ: boolean;
  onUploadKMZ: (file: File) => Promise<void>;
  onRemoveKMZ: () => Promise<void>;
  onManageFiles: () => void;
  onSettings: (value: EnergySettings) => void;
}) {
  const limited = settings.consider_curtailment ?? false;
  const kmzInput = useRef<HTMLInputElement>(null);
  const percent = settings.curtailment_percent ?? 7;
  const [curtailmentDraft, setCurtailmentDraft] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [copied, setCopied] = useState(false);
  const overrides = settings.model_overrides ?? {};
  const update = (patch: EnergySettings) =>
    onSettings({ ...settings, ...patch });
  const coordinatesReady = hasCurrentEnergyCoordinates(file);
  const allRows = [...(coordinatesReady ? (file?.turbines ?? []) : [])].sort(
    (a, b) => b.energy - a.energy,
  );
  const status = (row: Turbine) => groupStatus(row, settings, kmz, match);
  const {
    primary: selected,
    backup: reserve,
    exclude: excluded,
  } = groupTurbines(allRows, settings, kmz, match);
  const unmatched = new Set(match?.unmatched_ids ?? []);

  function setStatus(row: Turbine, group: Status) {
    if (status(row) === group) return;
    update({ groups: { ...settings.groups, [row.id]: group } });
  }

  function setPrimaryCount(count: number) {
    const keepExcluded = Math.min(excluded.length, allRows.length - count);
    const candidates =
      keepExcluded === excluded.length
        ? allRows.filter((row) => status(row) !== "exclude")
        : allRows;
    const includedCount = allRows.length - keepExcluded;
    update({
      groups: {
        ...settings.groups,
        ...Object.fromEntries(
          candidates.map((row, index) => [
            row.id,
            index < count
              ? "primary"
              : index < includedCount
                ? "backup"
                : "exclude",
          ]),
        ),
      },
    });
  }

  function setBackupCount(count: number) {
    update({
      groups: {
        ...settings.groups,
        ...Object.fromEntries(
          allRows
            .filter((row) => status(row) !== "primary")
            .map((row, index) => [
              row.id,
              index < count ? "backup" : "exclude",
            ]),
        ),
      },
    });
  }

  function restoreExcluded(
    event: MouseEvent<HTMLButtonElement>,
    group: "primary" | "backup",
  ) {
    event.preventDefault();
    event.stopPropagation();
    update({
      groups: {
        ...settings.groups,
        ...Object.fromEntries(excluded.map((row) => [row.id, group])),
      },
    });
  }

  const size = (row: Turbine) => turbineSize(row, overrides);
  const net = (row: Turbine) => netEnergy(row, factor);
  const final = (row: Turbine) => curtailedEnergy(row, factor, settings);
  const { capacity, avgHours, avgWake, totalFinal, totalNet, totalEnergy } =
    summarizeEnergy(selected, settings, factor);

  function sortValue(row: Turbine, key: SortKey): number | undefined {
    if (key === "wind") return row.wind ?? undefined;
    if (key === "wake_wind") return row.wake_wind ?? undefined;
    if (key === "energy") return row.energy;
    if (key === "net") return net(row);
    if (key === "curtailed") return final(row);
    if (key === "wake") return row.wake ?? undefined;
    const model = size(row);
    const energy = final(row);
    return model.capacity && energy !== undefined
      ? energy / model.capacity
      : undefined;
  }

  function sortRows(rows: Turbine[]): Turbine[] {
    if (!sortKey) return rows;
    const dir = sortDir === "desc" ? -1 : 1;
    return [...rows].sort((a, b) => {
      const av = sortValue(a, sortKey);
      const bv = sortValue(b, sortKey);
      if (av === undefined && bv === undefined) return 0;
      if (av === undefined) return 1;
      if (bv === undefined) return -1;
      return (av - bv) * dir;
    });
  }

  function toggleSort(key: SortKey) {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("desc");
    } else if (sortDir === "desc") {
      setSortDir("asc");
    } else {
      setSortKey(null);
    }
  }

  const displayedSelected = sortRows(selected);
  const displayedReserve = sortRows(reserve);

  async function copyTableTsv() {
    const header = [
      "编号",
      "X(m)",
      "Y(m)",
      "轮毂(m)",
      "机型系列",
      "平均风速(m/s)",
      "尾流后风速(m/s)",
      "尾流后电量(MWh/y)",
      "年上网电量(MWh/y)",
      ...(limited ? [`限电${percent}%后的年上网电量(MWh/y)`] : []),
      limited ? "限电后等效小时数(h)" : "年等效小时数(h)",
      "尾流(%)",
      "分组",
    ];
    const rowToCells = (row: Turbine, tag: string) => {
      const model = size(row);
      const energy = final(row);
      const hours =
        model.capacity && energy !== undefined
          ? energy / model.capacity
          : undefined;
      return [
        formatTurbineDisplayId(row.id),
        row.x,
        row.y,
        row.hub.replace(/\.0+$/, ""),
        modelName(row.index, model),
        number(row.wind),
        number(row.wake_wind),
        number(row.energy),
        number(net(row)),
        ...(limited ? [number(energy)] : []),
        number(hours),
        number(row.wake),
        tag,
      ];
    };
    const avgCells = [
      "平均值",
      ...Array(limited ? 9 : 8).fill(""),
      number(avgHours),
      number(avgWake),
      `正选 ${selected.length} 台`,
    ];
    const sumCells = [
      "求和",
      ...Array(6).fill(""),
      number(totalEnergy),
      number(totalNet),
      ...(limited ? [number(totalFinal)] : []),
      "",
      "",
      reserve.length > 0 ? `备选 ${reserve.length} 台` : "",
    ];
    const lines = [
      header,
      ...displayedSelected.map((r) => rowToCells(r, "正选")),
      avgCells,
      sumCells,
      ...displayedReserve.map((r) => rowToCells(r, "备选")),
    ].map((cells) => cells.join("\t"));
    const tsv = lines.join("\n");
    try {
      await navigator.clipboard.writeText(tsv);
    } catch {
      const area = document.createElement("textarea");
      area.value = tsv;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  const coordinateTag =
    file?.coordinate_system === "CGCS2000_3deg"
      ? `CGCS2000 3°带 · 第 ${file.coordinate_zone} 带`
      : file?.coordinate_system === "mixed"
        ? `CGCS2000 第 ${file.coordinate_zone} 带 / 原表坐标`
        : file?.coordinate_system === "source_projected"
          ? "原表平面坐标 (m)"
          : undefined;

  const columns: ColumnDef[] = [
    { key: "id", label: "编号", title: "风机编号", align: "center" },
    {
      key: "x",
      label: "X",
      unit: "(m)",
      title: "X (m) — 东坐标",
      align: "right",
    },
    {
      key: "y",
      label: "Y",
      unit: "(m)",
      title: "Y (m) — 北坐标",
      align: "right",
    },
    {
      key: "hub",
      label: "轮毂",
      unit: "(m)",
      title: "轮毂高度 (m)",
      align: "center",
    },
    { key: "model", label: "机型系列", title: "机型系列", align: "center" },
    {
      key: "wind",
      label: "平均风速",
      unit: "(m/s)",
      title: "点击按平均风速排序",
      align: "right",
      sortKey: "wind",
    },
    {
      key: "wake_wind",
      label: "尾流后风速",
      unit: "(m/s)",
      title: "点击按尾流后风速排序",
      align: "right",
      sortKey: "wake_wind",
    },
    {
      key: "energy",
      label: "尾流后电量",
      unit: "(MWh/y)",
      title: "点击按尾流后电量排序",
      align: "right",
      sortKey: "energy",
    },
    {
      key: "net",
      label: "年上网电量",
      unit: "(MWh/y)",
      title: "点击按年上网电量排序",
      align: "right",
      sortKey: "net",
    },
    ...(limited
      ? [
          {
            key: "curtailed",
            label: `限电${percent}%后的年上网电量`,
            lines: [`限电${percent}%后的`, "年上网电量"],
            unit: "(MWh/y)",
            title: `点击按限电${percent}%后的年上网电量排序`,
            align: "right" as const,
            sortKey: "curtailed" as const,
          },
        ]
      : []),
    {
      key: "hours",
      label: limited ? "限电后等效小时数" : "年等效小时数",
      lines: limited ? ["限电后等效", "小时数"] : ["年等效", "小时数"],
      unit: "(h)",
      title: limited ? "点击按限电后等效小时数排序" : "点击按年等效小时数排序",
      align: "right",
      sortKey: "hours",
    },
    {
      key: "wake",
      label: "尾流",
      unit: "(%)",
      title: "点击按尾流排序",
      align: "right",
      sortKey: "wake",
    },
    {
      key: "remark",
      label: "分组",
      title: "独立设置每台机位为正选、备选或删除（不纳入统计与 Word 报告）",
      align: "center",
    },
  ];

  function detail(row: Turbine, isBackup: boolean) {
    const model = size(row);
    const energy = final(row);
    const rowStatus = status(row);
    return (
      <tr
        key={row.id}
        className={isBackup ? "ww-energy-backup-row" : undefined}
      >
        <th scope="row">{formatTurbineDisplayId(row.id)}</th>
        <td className="is-num">{row.x}</td>
        <td className="is-num">{row.y}</td>
        <td className="is-center">{row.hub.replace(/\.0+$/, "")}</td>
        <td className="is-center">{modelName(row.index, model)}</td>
        <td className="is-num">{number(row.wind)}</td>
        <td className="is-num">{number(row.wake_wind)}</td>
        <td className="is-num">{number(row.energy)}</td>
        <td className="is-num">{number(net(row))}</td>
        {limited && <td className="is-num">{number(energy)}</td>}
        <td className="is-num">
          {number(
            model.capacity && energy !== undefined
              ? energy / model.capacity
              : undefined,
          )}
        </td>
        <td className="is-num">{number(row.wake)}</td>
        <td className="ww-energy-cell-actions">
          <div
            className="ww-energy-seg"
            role="group"
            aria-label={"机位 " + formatTurbineDisplayId(row.id) + " 分组"}
          >
            {groupChoices.map(({ value, label, ariaLabel, title }) => (
              <button
                key={value}
                type="button"
                data-group={value}
                aria-label={ariaLabel}
                aria-pressed={rowStatus === value}
                title={title}
                onClick={() => setStatus(row, value)}
              >
                {label}
              </button>
            ))}
          </div>
        </td>
      </tr>
    );
  }

  const kmzControls = (
    <div className="ww-energy-kmz-controls">
      <button
        type="button"
        className="ww-energy-file-chip"
        disabled={busy}
        title={
          kmz ? `${kmz.name}（点击替换 KMZ/KML 分组）` : "导入 KMZ 或 KML 分组"
        }
        onClick={() => kmzInput.current?.click()}
      >
        {uploadingKMZ ? (
          "导入中…"
        ) : kmz ? (
          <>
            <span>KMZ ·</span>
            <strong>{kmz.name}</strong>
          </>
        ) : (
          "导入 KMZ 分组"
        )}
      </button>
      {kmz && (
        <button
          type="button"
          className="ww-energy-file-chip"
          aria-label="移除 KMZ 分组"
          disabled={busy}
          onClick={() => void onRemoveKMZ()}
        >
          移除
        </button>
      )}
    </div>
  );
  const showTable = !!file?.turbines && coordinatesReady;

  return (
    <section
      className="ww-assessment-rows ww-energy-section"
      aria-label="发电量结果表"
    >
      <input
        ref={kmzInput}
        type="file"
        accept=".kmz,.kml"
        hidden
        disabled={busy}
        aria-label="选择 KMZ 或 KML 分组文件"
        onChange={(event) => {
          const selectedFile = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (selectedFile) void onUploadKMZ(selectedFile);
        }}
      />
      <div className="ww-energy-header">
        <div className="ww-energy-heading">
          <h3>发电量结果表</h3>
          {coordinatesReady && coordinateTag && (
            <span
              className="ww-energy-coord-badge"
              title="X 为东坐标，Y 为北坐标，与 Word 报告表 2.3-1 口径一致"
            >
              {coordinateTag}
            </span>
          )}
        </div>
        <div className="ww-energy-source-bar">
          {file && (
            <button
              type="button"
              className="ww-energy-file-chip"
              title={file.name + "（点击前往「1. 数据资料」管理或更换文件）"}
              onClick={onManageFiles}
            >
              <strong>{file.name}</strong>
              {coordinatesReady && file.source && (
                <span>
                  {sourceLabels[file.source]} · {allRows.length} 台
                </span>
              )}
            </button>
          )}
          {!showTable && kmzControls}
        </div>
      </div>

      {!file && (
        <div className="ww-energy-empty">
          <p>
            {kmz
              ? `已保存机位分组「${kmz.name}」（${kmz.points.length} 个点位），请前往「1. 数据资料」补传 WT、格林威治或兼容格式发电量表，上传后自动匹配。`
              : "尚未上传发电量计算表。请在「1. 数据资料」中上传逐台发电量表。"}
          </p>
          <button
            className="ww-button primary"
            type="button"
            onClick={onManageFiles}
          >
            前往数据资料上传
          </button>
        </div>
      )}

      {file && !coordinatesReady && (
        <p className="ww-inline-note" role="status">
          正在读取原始表并更新 CGCS2000 机位坐标…
        </p>
      )}

      {file?.turbines && coordinatesReady && (
        <>
          <div className="ww-energy-metrics" aria-label="正选机位核心指标汇总">
            <div className="ww-energy-metric">
              <span className="ww-energy-metric-label">
                正选装机 · 备选 {reserve.length}
                {excluded.length > 0 && ` · 已删 ${excluded.length}`}
              </span>
              <strong className="ww-energy-metric-value">
                {selected.length} 台
                {capacity > 0 && ` · ${cleanCapacity(capacity)} MW`}
              </strong>
            </div>
            <div className="ww-energy-metric">
              <span className="ww-energy-metric-label">综合修正系数</span>
              <strong
                className={`ww-energy-metric-value${factor === undefined ? " ww-inline-warn" : ""}`}
                title={
                  factor === undefined
                    ? "请先补齐上方敏感性分析的平均损失"
                    : undefined
                }
              >
                {factor !== undefined ? `${number(factor)}%` : "待补齐"}
              </strong>
            </div>
            <div className="ww-energy-metric">
              <span className="ww-energy-metric-label">
                {limited ? `限电后年上网电量（${percent}%）` : "年上网电量"}
              </span>
              <strong className="ww-energy-metric-value">
                {totalFinal !== undefined ? `${number(totalFinal)} MWh/y` : "—"}
              </strong>
            </div>
            <div className="ww-energy-metric">
              <span className="ww-energy-metric-label">
                {limited ? "限电后等效满负荷小时数" : "年等效满负荷小时数"}
              </span>
              <strong className="ww-energy-metric-value">
                {avgHours !== undefined ? `${number(avgHours)} h` : "—"}
              </strong>
            </div>
            <div className="ww-energy-metric">
              <span className="ww-energy-metric-label">平均尾流折减</span>
              <strong className="ww-energy-metric-value">
                {avgWake !== undefined ? `${number(avgWake)}%` : "—"}
              </strong>
            </div>
          </div>

          <div className="ww-energy-controls">
            <label className="ww-energy-check">
              <input
                type="checkbox"
                checked={limited}
                onChange={(e) =>
                  update({ consider_curtailment: e.currentTarget.checked })
                }
              />
              <span>考虑限电</span>
            </label>
            {limited && (
              <label className="ww-energy-field">
                <span>限电率 (%)</span>
                <input
                  type="number"
                  min="0"
                  max="99.99"
                  step="0.01"
                  value={curtailmentDraft ?? String(percent)}
                  onBlur={() => {
                    if (
                      curtailmentDraft !== null &&
                      curtailmentDraft.trim() === ""
                    ) {
                      update({ curtailment_percent: 0 });
                    }
                    setCurtailmentDraft(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  onChange={(e) => {
                    const { value, valueAsNumber } = e.currentTarget;
                    if (value.trim() === "") {
                      setCurtailmentDraft("");
                      return;
                    }
                    if (!Number.isFinite(valueAsNumber)) {
                      setCurtailmentDraft(value);
                      return;
                    }
                    const clamped = Math.min(99.99, Math.max(0, valueAsNumber));
                    setCurtailmentDraft(
                      clamped === valueAsNumber ? value : String(clamped),
                    );
                    update({ curtailment_percent: clamped });
                  }}
                />
              </label>
            )}
            <CountField
              label="正选台数"
              count={selected.length}
              max={allRows.length}
              onCount={setPrimaryCount}
            />
            <CountField
              label="备选台数"
              count={reserve.length}
              max={allRows.length - selected.length}
              onCount={setBackupCount}
            />
            {excluded.length > 0 && (
              <span className="ww-energy-muted-tag">
                已删 {excluded.length} 台
              </span>
            )}
            <div className="ww-energy-factor-note">
              {kmzControls}
              <button
                type="button"
                className="ww-button ww-energy-copy-btn"
                title="复制为制表符格式，可直接粘贴到 Excel"
                onClick={() => void copyTableTsv()}
              >
                {copied ? "已复制" : "复制表格"}
              </button>
            </div>
          </div>

          {file.models?.some(
            (item) => item.capacity === null || item.diameter === null,
          ) && (
            <details className="ww-energy-pending-models" open>
              <summary>
                待核对机型参数（补齐后即可计算等效小时数与装机）
              </summary>
              <div className="ww-energy-pending-list">
                {file.models
                  .filter(
                    (item) => item.capacity === null || item.diameter === null,
                  )
                  .map((item) => (
                    <div className="ww-energy-pending-row" key={item.index}>
                      <span className="ww-energy-pending-name">
                        {item.original || "未识别机型"} →{" "}
                        <strong>
                          {modelName(item.index, {
                            capacity:
                              overrides[item.index]?.capacity ??
                              item.capacity ??
                              undefined,
                            diameter:
                              overrides[item.index]?.diameter ??
                              item.diameter ??
                              undefined,
                          })}
                        </strong>
                      </span>
                      {(["diameter", "capacity"] as const).map((key) => (
                        <label className="ww-energy-field" key={key}>
                          <span>
                            {key === "capacity"
                              ? "单机容量 (MW)"
                              : "叶轮直径 (m)"}
                          </span>
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={
                              overrides[item.index]?.[key] ?? item[key] ?? ""
                            }
                            onChange={(e) => {
                              const value = e.currentTarget.valueAsNumber;
                              update({
                                model_overrides: {
                                  ...overrides,
                                  [item.index]: {
                                    ...overrides[item.index],
                                    [key]: value > 0 ? value : undefined,
                                  },
                                },
                              });
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  ))}
              </div>
            </details>
          )}

          <div className="ww-energy-scroll">
            <table className="ww-result-table ww-energy-table">
              <thead>
                <tr>
                  {columns.map((col) => {
                    const activeSort = col.sortKey && sortKey === col.sortKey;
                    const ariaSort = activeSort
                      ? sortDir === "desc"
                        ? "descending"
                        : "ascending"
                      : col.sortKey
                        ? "none"
                        : undefined;
                    const content = (
                      <>
                        {col.lines ? (
                          col.lines.map((line) => (
                            <span key={line} className="ww-energy-head-line">
                              {line}
                            </span>
                          ))
                        ) : (
                          <span>{col.label}</span>
                        )}
                        {col.unit && (
                          <span className="ww-energy-unit">
                            {col.unit}
                            {activeSort
                              ? sortDir === "desc"
                                ? " ↓"
                                : " ↑"
                              : ""}
                          </span>
                        )}
                      </>
                    );
                    return (
                      <th
                        key={col.key}
                        scope="col"
                        title={col.title}
                        aria-sort={ariaSort}
                        className={
                          col.align === "right"
                            ? "is-num"
                            : col.align === "center"
                              ? "is-center"
                              : undefined
                        }
                      >
                        {col.sortKey ? (
                          <button
                            type="button"
                            className={`ww-energy-sort-btn${activeSort ? " is-sorted" : ""}`}
                            onClick={() => toggleSort(col.sortKey!)}
                          >
                            {content}
                          </button>
                        ) : (
                          content
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {displayedSelected.map((row) => detail(row, false))}
                <tr className="ww-energy-summary ww-energy-summary-first">
                  <th scope="row">平均值</th>
                  <td colSpan={limited ? 9 : 8} />
                  <td className="is-num">{number(avgHours)}</td>
                  <td className="is-num">{number(avgWake)}</td>
                  <td className="is-center">
                    <span className="ww-energy-summary-tag">
                      正选 {selected.length} 台
                    </span>
                  </td>
                </tr>
                <tr className="ww-energy-summary ww-energy-summary-last">
                  <th scope="row">求和</th>
                  <td colSpan={6} />
                  <td className="is-num">{number(totalEnergy)}</td>
                  <td className="is-num">{number(totalNet)}</td>
                  {limited && <td className="is-num">{number(totalFinal)}</td>}
                  <td colSpan={2} />
                  <td className="is-center">
                    {reserve.length > 0 && (
                      <span className="ww-energy-summary-tag">
                        备选 {reserve.length} 台
                      </span>
                    )}
                  </td>
                </tr>
                {displayedReserve.map((row) => detail(row, true))}
              </tbody>
            </table>
          </div>

          {excluded.length > 0 && (
            <details className="ww-energy-excluded">
              <summary>
                <span>
                  已删除机位（{excluded.length} 台，不纳入统计与 Word 表 2.3-1）
                </span>
                <span className="ww-energy-excluded-actions">
                  <button
                    type="button"
                    className="ww-energy-pill is-backup"
                    onClick={(event) => restoreExcluded(event, "backup")}
                  >
                    全部恢复为备选
                  </button>
                  <button
                    type="button"
                    className="ww-energy-pill is-primary"
                    onClick={(event) => restoreExcluded(event, "primary")}
                  >
                    全部纳入正选
                  </button>
                </span>
              </summary>
              <ul className="ww-energy-excluded-list">
                {excluded.map((row) => (
                  <li key={row.id}>
                    <span>
                      <strong>{formatTurbineDisplayId(row.id)}</strong> ·{" "}
                      {number(row.energy)} MWh/y
                    </span>
                    <span className="ww-energy-excluded-actions">
                      {groupChoices
                        .slice(0, 2)
                        .map(({ value, label, ariaLabel, title }) => (
                          <button
                            key={value}
                            className={"ww-energy-pill is-" + value}
                            type="button"
                            title={title}
                            aria-label={
                              formatTurbineDisplayId(row.id) + " " + ariaLabel
                            }
                            onClick={() => setStatus(row, value)}
                          >
                            {label}
                          </button>
                        ))}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {match && (unmatched.size > 0 || match.missing_points.length > 0) && (
            <div className="ww-energy-exceptions">
              {unmatched.size > 0 && (
                <section
                  className="ww-energy-exception-card"
                  aria-label="发电量表未匹配机位"
                >
                  <h4>发电量表未匹配机位（{unmatched.size}）</h4>
                  <ul>
                    {allRows
                      .filter((row) => unmatched.has(row.id))
                      .map((row) => (
                        <li key={row.id}>
                          <span className="ww-energy-exception-label">
                            <strong>{formatTurbineDisplayId(row.id)}</strong> ·{" "}
                            {labels[status(row)]}
                          </span>
                          <span className="ww-energy-exception-actions">
                            <button
                              className="ww-energy-pill is-primary"
                              type="button"
                              onClick={() => setStatus(row, "primary")}
                            >
                              正选
                            </button>
                            <button
                              className="ww-energy-pill is-backup"
                              type="button"
                              onClick={() => setStatus(row, "backup")}
                            >
                              备选
                            </button>
                            <button
                              className="ww-energy-ignore-button"
                              type="button"
                              onClick={() => setStatus(row, "exclude")}
                            >
                              删除
                            </button>
                          </span>
                        </li>
                      ))}
                  </ul>
                </section>
              )}
              {match.missing_points.length > 0 && (
                <section
                  className="ww-energy-exception-card"
                  aria-label="KMZ 未匹配点位"
                >
                  <h4>
                    KMZ 中找不到发电量记录的点位（
                    {match.missing_points.length}）
                  </h4>
                  <ul>
                    {match.missing_points.map((point, index) => (
                      <li key={index}>
                        <span className="ww-energy-exception-label">
                          <strong>{formatTurbineDisplayId(point.name)}</strong>{" "}
                          · {labels[point.status]}
                        </span>
                        <span className="ww-energy-exception-coords">
                          {point.lon}, {point.lat}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
