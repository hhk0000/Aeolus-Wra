import { projectPath } from "./engineeringFlow";
import { useRef, useState } from "react";
import {
  mapImportQueue,
  sameFile,
  sourceKindFromFilename,
} from "./batchImport";

import { SOURCE_TYPES, newTower, suggestHeaderMetadata } from "./model";
import type {
  SourceFile,
  SourceKind,
  Tower,
  WorkspaceViewProps,
} from "./model";
import { api } from "./api";
import type { UploadedFile } from "./api";
import ChannelMapper from "./ChannelMapper";
import {
  activateTower,
  applySourceDefaults,
  autoParseSource,
  DEFAULT_TIMEZONE,
  forgetFile,
  useErrorFocus,
} from "./autoSetup";

type BatchEntry = {
  file: File;
  kind: SourceKind | "";
  id: string;
  error?: string;
  replaceId?: string;
  target: string;
};
type ImportEntry = Omit<BatchEntry, "kind"> & { kind: SourceKind };

export default function DataSources({
  state,
  onChange,
  onNotice,
  visible,
}: WorkspaceViewProps & { visible: boolean }) {
  const [busy, setBusy] = useState(false);
  const importing = useRef(false);
  const [batch, setBatch] = useState<BatchEntry[]>([]);
  const [phases, setPhases] = useState<
    Record<string, { label: string; rows?: number }>
  >({});
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const readyCount = batch.filter((entry) => entry.kind).length;
  const [previewId, setPreviewId] = useState("");
  const [error, setError] = useState("");
  const errorRef = useErrorFocus<HTMLParagraphElement>(error);
  const tower = state.towers.find((t) => t.id === state.activeTowerId)!;
  const preview = state.files.find(
    (f) =>
      f.id === previewId && (f.towerId === tower.id || f.kind === "reference"),
  );

  const review = state.activeTab === "review";
  const attached = state.files.filter((f) => f.towerId === tower.id);
  const identified = state.autoValues?.[tower.id] ?? {};
  const fields = {
    name: "塔号",
    latitude: "纬度",
    longitude: "经度",
    altitude: "海拔",
    speedHeights: "风速高度",
    directionHeights: "风向高度",
    temperatureHeights: "温度高度",
    pressureHeights: "气压高度",
    observedStart: "测风开始",
    observedEnd: "测风结束",
  };
  const keys = Object.keys(fields) as (keyof typeof fields)[];
  const missing = keys.filter(
    (k) =>
      !tower[k] ||
      (k === "name" &&
        !identified.name &&
        !state.towerOverrides?.[tower.id]?.name &&
        /^(?:测风塔|虚拟点)\s*\d+$/.test(tower.name)),
  );
  const headers = attached.map((f) => ({
    file: f.file.name,
    values: suggestHeaderMetadata(f.preview),
  }));
  const meta = ["name", "latitude", "longitude", "altitude"] as const;
  const conflicts = meta.filter(
    (k) =>
      new Set(
        headers
          .map((h) => h.values[k])
          .filter(Boolean)
          .map((v) => (k === "name" ? v : Number(v))),
      ).size > 1,
  );
  function setTower(key: keyof Tower, value: string, manual = true) {
    onChange((current) => ({
      ...current,
      towerOverrides: {
        ...current.towerOverrides,
        [tower.id]: { ...current.towerOverrides?.[tower.id], [key]: manual },
      },
      planSaved: false,
      towers: current.towers.map((t) =>
        t.id === tower.id ? { ...t, [key]: value } : t,
      ),
    }));
  }

  const [filter, setFilter] = useState("");
  const [issues, setIssues] = useState(false);
  const saved = state.files.filter(
    (f) => f.towerId === tower.id || f.kind === "reference",
  );
  const shown = saved
    .filter(
      (f) =>
        (!filter || f.kind === filter) && (!issues || !f.dataset || f.warning),
    )
    .sort((a, b) => Number(!!a.dataset) - Number(!!b.dataset));
  const { type, virtual } = projectPath(state);
  const locked = busy || batch.length > 0;
  const measured = state.files.some((f) => f.kind === "raw" || f.kind === "qc");
  const kinds = SOURCE_TYPES.filter(
    (k) => !virtual || k.id === "result" || k.id === "reference",
  ).map((k) => (
    <option key={k.id} value={k.id}>
      {virtual && k.id === "result" ? "虚拟点序列" : k.shortLabel}
    </option>
  ));
  const drawer = useRef<HTMLDialogElement>(null);
  async function reclassify(item: SourceFile, kind: SourceKind) {
    if (!item.server || busy || kind === item.kind) return;
    setBusy(true);
    importing.current = true;
    setError("");
    try {
      const response = await fetch(
        "/api/v1/files/" + encodeURIComponent(item.server.id) + "/download",
      );
      if (!response.ok) throw new Error("无法读取原文件，请检查本机服务。");
      const file = new File([await response.blob()], item.file.name, {
        lastModified: item.file.lastModified,
      });
      setBatch((prev) => [
        ...prev,
        {
          file,
          kind,
          id: crypto.randomUUID(),
          replaceId: item.id,
          target: tower.id,
        },
      ]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      importing.current = false;
    }
  }
  function addToBatch(files: File[]) {
    if (importing.current || !files.length) return;
    const queued = files.map((file) => ({
      file,
      id: crypto.randomUUID(),
      kind:
        virtual &&
        !["result", "reference"].includes(sourceKindFromFilename(file.name))
          ? ("" as const)
          : sourceKindFromFilename(file.name),
      target: tower.id,
    }));
    if (
      queued.some((e, i) =>
        [...batch, ...queued.slice(0, i)].some((x) => sameFile(x.file, e.file)),
      )
    )
      onNotice("已跳过队列中的重复文件。");
    setBatch((current) => {
      const next = [...current];
      for (const entry of queued)
        if (!next.some((item) => sameFile(item.file, entry.file)))
          next.push(entry);
      return next;
    });
  }

  async function importFiles(entries: ImportEntry[]) {
    if (importing.current || !entries.length) return;
    importing.current = true;
    setBusy(true);
    setError("");
    setProgress({ done: 0, total: entries.length });
    let done = 0;
    const reserved = [
      ...state.files.map(({ kind, towerId, file }) => ({
        kind,
        towerId,
        file,
      })),
    ];
    function phase(id: string, label: string, rows?: number) {
      setPhases((prev) => ({
        ...prev,
        [id]: { label, rows: rows ?? prev[id]?.rows },
      }));
    }
    const completed = new Set<string>();
    const errors = new Map<string, string>();
    let duplicates = 0;
    try {
      const results = await mapImportQueue(
        entries,
        async ({
          file,
          kind,
          id,
          replaceId,
          target,
        }): Promise<SourceFile | undefined> => {
          const towerId = kind === "reference" ? null : target;
          try {
            if (
              reserved.some(
                (item) =>
                  item.kind === kind &&
                  item.towerId === towerId &&
                  sameFile(item.file, file),
              )
            ) {
              duplicates++;
              completed.add(id);
              phase(id, "已跳过");
              return;
            }
            const allowed = kind === "raw" ? /\.txt$/i : /\.(txt|csv|dat)$/i;
            if (!allowed.test(file.name))
              throw new Error(
                kind === "raw"
                  ? "原始数据需使用 TXT 文件。"
                  : "请选择 TXT、CSV 或 DAT 文件。",
              );
            if (file.size > 32 * 1024 * 1024)
              throw new Error("文件超过 32 MB，请按时段拆分。");
            reserved.push({ kind, towerId, file });
            phase(id, "正在识别");
            const form = new FormData();
            form.set("file", file);
            form.set("stage", kind);
            form.set("tower_id", towerId ?? "reference");
            const server = await api<UploadedFile>("/files", form);
            phase(id, "解析中");
            const source: SourceFile = {
              id,
              kind,
              towerId,
              file: {
                name: file.name,
                size: file.size,
                lastModified: file.lastModified,
              },
              preview: server.text_preview,
              encoding: server.encoding,
              warning: "",
              server,
            };
            try {
              const parsed = await autoParseSource(
                source,
                state.towers.find((t) => t.id === towerId)?.timezone ||
                  DEFAULT_TIMEZONE,
              );
              phase(id, "已解析", parsed.dataset?.row_count);
              completed.add(id);
              return parsed;
            } catch (cause) {
              if (replaceId) throw cause;
              phase(id, "待核对");
              completed.add(id);
              return { ...source, warning: (cause as Error).message };
            }
          } catch (cause) {
            phase(id, "需重试");
            errors.set(id, (cause as Error).message);
            return undefined;
          } finally {
            setProgress({ done: ++done, total: entries.length });
          }
        },
      );
      const additions = results.filter((item): item is SourceFile => !!item);
      if (additions.length) {
        onChange((current) => {
          const fresh = additions.filter(
            (next) =>
              !current.files.some(
                (item) =>
                  item.kind === next.kind &&
                  item.towerId === next.towerId &&
                  sameFile(item.file, next.file),
              ),
          );
          if (!fresh.length) return current;
          const replaced = fresh.flatMap(
            (file) => entries.find((e) => e.id === file.id)?.replaceId ?? [],
          );
          const base = replaced.reduce(forgetFile, current);
          const next: typeof current = {
            ...base,
            files: [
              ...current.files.filter((f) => !replaced.includes(f.id)),
              ...fresh,
            ],
            planSaved: false,
          };
          return fresh.reduce(
            (value, file) => applySourceDefaults(value, file),
            next,
          );
        });
        setFilter("");
        setIssues(false);
      }
      setBatch((current) =>
        current
          .filter((entry) => !completed.has(entry.id))
          .map((entry) => ({ ...entry, error: errors.get(entry.id) })),
      );
      const pending = entries.length - additions.length - duplicates;
      onNotice(
        [
          ...(additions.length ? ["已导入 " + additions.length + " 份"] : []),
          ...(duplicates ? ["跳过 " + duplicates + " 份重复文件"] : []),
          ...(pending ? [pending + " 份待修正或重试"] : []),
          ...(additions.some((file) => !file.dataset)
            ? ["部分文件待确认通道映射"]
            : []),
        ].join("，") + "。",
      );
    } finally {
      importing.current = false;
      setBusy(false);
      setPhases({});
      setProgress(undefined);
    }
  }

  if (!visible) return null;
  return (
    <div className="ww-data-view">
      <div className="eng-scenario">
        <div role="group" aria-label="场区资料类型">
          {(["single", "multi", "virtual"] as const).map((id, i) => (
            <button
              key={id}
              disabled={
                locked ||
                (id === "single" && state.towers.length > 1) ||
                (id === "virtual" && measured)
              }
              title={
                id === "virtual" && measured ? "当前项目含实测资料" : undefined
              }
              aria-pressed={type === id}
              onClick={() => {
                setFilter("");
                onChange((prev) => ({
                  ...prev,
                  scenario: id,
                  planSaved: false,
                  towers: prev.towers.map((t) =>
                    prev.towerOverrides?.[t.id]?.name
                      ? t
                      : {
                          ...t,
                          name: t.name.replace(
                            /^(测风塔|虚拟点)(?= +[0-9]+$)/,
                            id === "virtual" ? "虚拟点" : "测风塔",
                          ),
                        },
                  ),
                }));
              }}
            >
              {["单塔", "多塔", "虚拟塔"][i]}
            </button>
          ))}
        </div>
        <label>
          长期参考{" "}
          <select
            disabled={locked}
            value={state.useStation ? "station" : "reanalysis"}
            onChange={(e) => {
              const useStation = e.target.value === "station";
              onChange((prev) => ({ ...prev, useStation, planSaved: false }));
            }}
          >
            <option value="reanalysis">再分析资料</option>
            <option value="station">气象站（外部订正）</option>
          </select>
        </label>
      </div>
      {virtual && (
        <small>
          每个虚拟点单独导入 10 分钟结果序列，长期参考文件全项目共享。
        </small>
      )}
      {type !== "single" && (
        <div className="ww-tower-strip">
          <label>
            {virtual ? "当前虚拟点" : "当前测风塔"}
            <select
              aria-label={virtual ? "当前虚拟点" : "当前测风塔"}
              disabled={busy || batch.length > 0}
              value={tower.id}
              onChange={(e) => {
                setPreviewId("");
                onChange((current) => activateTower(current, e.target.value));
              }}
            >
              {state.towers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name || "未命名测风塔"}
                </option>
              ))}
            </select>
          </label>
          <button
            className="ww-button"
            disabled={busy || batch.length > 0}
            onClick={() => {
              const next = newTower(
                crypto.randomUUID(),
                state.towers.length + 1,
              );
              if (virtual) next.name = next.name.replace("测风塔", "虚拟点");
              onChange((current) =>
                activateTower(
                  {
                    ...current,
                    towers: [...current.towers, next],
                    planSaved: false,
                  },
                  next.id,
                ),
              );
              setPreviewId("");
            }}
          >
            ＋ 添加{virtual ? "虚拟点" : "测风塔"}
          </button>
        </div>
      )}
      {error && (
        <p className="ww-error" role="alert" ref={errorRef} tabIndex={-1}>
          {error}
        </p>
      )}
      <div className="eng-upload">
        <section className="ww-panel eng-import" aria-label="文件导入">
          <label
            className={
              "ww-file-drop ww-batch-drop" +
              (saved.length || batch.length ? " compact" : "")
            }
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              addToBatch(Array.from(event.dataTransfer.files));
            }}
          >
            <input
              type="file"
              multiple
              accept=".txt,.csv,.dat"
              aria-label="选择一个或多个文件"
              disabled={busy}
              onChange={(event) => {
                addToBatch(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
            <span aria-hidden="true">↥</span>
            <strong>
              {saved.length || batch.length
                ? "追加文件或拖到这里"
                : "选择文件或拖到这里"}
            </strong>
            <small>支持多选 · TXT / CSV / DAT · 单份 ≤ 32 MB</small>
          </label>
          {(saved.length > 0 || batch.length > 0) && (
            <>
              <div className="eng-line">
                <strong>
                  已导入 {saved.length} 份
                  {batch.length > 0 && " · 待导入 " + batch.length + " 份"}
                </strong>
                <div>
                  <select
                    aria-label="筛选已导入类别"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="">全部类型</option>
                    {kinds}
                  </select>{" "}
                  <label>
                    <input
                      type="checkbox"
                      checked={issues}
                      onChange={(e) => setIssues(e.target.checked)}
                    />{" "}
                    仅看异常
                  </label>
                </div>
              </div>
              <div className="eng-table">
                <table>
                  <thead>
                    <tr>
                      {[
                        "文件名称",
                        "资料类型",
                        "归属",
                        "记录数",
                        "状态",
                        "操作",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {batch.map((entry) => (
                      <tr key={entry.id}>
                        <td>
                          <span title={entry.file.name}>{entry.file.name}</span>
                          <small>{formatSize(entry.file.size)}</small>
                          {entry.error && (
                            <p role="alert" className="ww-error">
                              {entry.error}
                            </p>
                          )}
                        </td>
                        <td>
                          <select
                            aria-label={"资料类别：" + entry.file.name}
                            value={entry.kind}
                            disabled={busy}
                            onChange={(e) => {
                              const kind = e.target.value as BatchEntry["kind"];
                              setBatch((prev) =>
                                prev.map((x) =>
                                  x.id === entry.id
                                    ? { ...x, kind, error: undefined }
                                    : x,
                                ),
                              );
                            }}
                          >
                            <option value="">请选择类别</option>
                            {kinds}
                          </select>
                        </td>
                        <td>
                          {entry.kind === "reference" ? (
                            "项目共享"
                          ) : entry.kind ? (
                            state.towers.length > 1 && !entry.replaceId ? (
                              <select
                                aria-label={"所属测风塔：" + entry.file.name}
                                value={entry.target}
                                disabled={busy}
                                onChange={(e) => {
                                  const target = e.target.value;
                                  setBatch((prev) =>
                                    prev.map((x) =>
                                      x.id === entry.id ? { ...x, target } : x,
                                    ),
                                  );
                                }}
                              >
                                {state.towers.map((t) => (
                                  <option key={t.id} value={t.id}>
                                    {t.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              tower.name
                            )
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {phases[entry.id]?.rows?.toLocaleString() ?? "—"}
                        </td>
                        <td>
                          {phases[entry.id]?.label ??
                            (entry.error
                              ? "需重试"
                              : !entry.kind
                                ? "待分类"
                                : entry.replaceId
                                  ? "待替换"
                                  : "待导入")}
                        </td>
                        <td>
                          <button
                            className="ww-text-button"
                            disabled={busy}
                            onClick={() =>
                              setBatch((prev) =>
                                prev.filter((x) => x.id !== entry.id),
                              )
                            }
                          >
                            取消
                          </button>
                        </td>
                      </tr>
                    ))}
                    {shown.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <button
                            className="ww-text-button"
                            title={item.file.name}
                            onClick={() => {
                              setPreviewId(item.id);
                              drawer.current?.showModal();
                            }}
                          >
                            {item.file.name}
                          </button>
                          <small>{formatSize(item.file.size)}</small>
                        </td>
                        <td>
                          <select
                            disabled={
                              busy ||
                              !item.server ||
                              batch.some((x) => x.replaceId === item.id)
                            }
                            aria-label={"修改类别：" + item.file.name}
                            value={item.kind}
                            onChange={(e) =>
                              void reclassify(
                                item,
                                e.target.value as SourceKind,
                              )
                            }
                          >
                            {kinds}
                          </select>
                        </td>
                        <td>
                          {item.kind === "reference" ? "项目共享" : tower.name}
                        </td>
                        <td>
                          {item.dataset?.row_count.toLocaleString() ?? "—"}
                        </td>
                        <td>
                          {!item.dataset || item.warning ? (
                            <button
                              className="ww-text-button"
                              onClick={() => {
                                setPreviewId(item.id);
                                drawer.current?.showModal();
                              }}
                            >
                              待核对
                            </button>
                          ) : (
                            "已解析"
                          )}
                        </td>
                        <td>
                          <button
                            className="ww-text-button"
                            disabled={
                              busy || batch.some((x) => x.replaceId === item.id)
                            }
                            aria-label={"移除 " + item.file.name}
                            onClick={() => {
                              onChange((prev) =>
                                forgetFile(
                                  {
                                    ...prev,
                                    files: prev.files.filter(
                                      (f) => f.id !== item.id,
                                    ),
                                  },
                                  item.id,
                                ),
                              );
                              if (previewId === item.id) setPreviewId("");
                            }}
                          >
                            移除
                          </button>
                        </td>
                      </tr>
                    ))}
                    {!shown.length && !batch.length && (
                      <tr>
                        <td colSpan={6}>没有符合条件的文件</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {batch.some((e) => e.replaceId) && (
                <p>
                  更改类别将重新解析原文件，成功后替换。请重新核对通道与关联计算。
                </p>
              )}
              {batch.length > 0 && (
                <div className="ww-chart-actions">
                  <button
                    type="button"
                    className="ww-button primary"
                    disabled={busy || !readyCount}
                    onClick={() =>
                      void importFiles(
                        batch.filter((entry): entry is ImportEntry =>
                          Boolean(entry.kind),
                        ),
                      )
                    }
                  >
                    导入已分类文件（{readyCount} 份）
                  </button>
                  <button
                    type="button"
                    className="ww-button"
                    disabled={busy}
                    onClick={() => setBatch([])}
                  >
                    清空待导入
                  </button>
                  <small role="status">
                    {progress
                      ? "已处理 " +
                        progress.done +
                        " / " +
                        progress.total +
                        " 份"
                      : batch.length > readyCount
                        ? batch.length - readyCount + " 份待选类别"
                        : "已分类 " + readyCount + " 份"}
                  </small>
                </div>
              )}
            </>
          )}
        </section>
        <dialog
          className="eng-drawer"
          ref={drawer}
          onClose={() => setPreviewId("")}
        >
          <div className="eng-line">
            <strong>文件与通道设置</strong>
            <button
              className="ww-button"
              onClick={() => drawer.current?.close()}
            >
              关闭
            </button>
          </div>
          {preview && (
            <details className="ww-panel" open>
              <summary>
                查看文件头与导入设置 ·{" "}
                {preview.dataset ? "已自动识别" : "需要补充识别信息"}
              </summary>
              <h3>{preview.file.name}</h3>
              {preview.warning && <p className="ww-error">{preview.warning}</p>}
              <p>
                {preview.dataset
                  ? `已导入 ${preview.dataset.row_count.toLocaleString()} 条记录，信息已自动填入。`
                  : "文件已保存，请补充下方未识别的信息。"}
              </p>
              <details>
                <summary>文件头原文</summary>
                <pre>{preview.preview}</pre>
              </details>
              {preview.server && (
                <ChannelMapper
                  key={preview.id}
                  source={preview}
                  state={state}
                  onChange={onChange}
                  onNotice={onNotice}
                />
              )}
            </details>
          )}
        </dialog>{" "}
      </div>
      {(attached.length > 0 || review) && (
        <details
          className="eng-settings"
          key={tower.id}
          open={review || !!conflicts.length}
        >
          <summary>
            {virtual ? "虚拟点" : "测风塔"}信息 · {tower.name}{" "}
            {conflicts.length
              ? ` · ${conflicts.length} 项冲突`
              : missing.length
                ? ` · ${missing.length} 项可补充`
                : ""}
          </summary>{" "}
          {conflicts.map((k) => (
            <div className="eng-row" key={k}>
              <strong>{fields[k]} · 文件记录不一致</strong>
              {headers.map(
                (h) =>
                  h.values[k] && (
                    <p key={h.file}>
                      {h.file} · {h.values[k]}
                    </p>
                  ),
              )}
              请在下方核实。
            </div>
          ))}
          {attached.length > 0 && missing.length > 0 && (
            <p role="status">
              未识别或待补充（按需填写）：
              {missing.map((k) => fields[k]).join("、")}
            </p>
          )}
          {keys
            .filter((k) => state.towerOverrides?.[tower.id]?.[k])
            .map((k) => (
              <div key={k}>
                {fields[k]} · 人工修改
                <button
                  className="ww-text-button"
                  onClick={() => setTower(k, identified[k] ?? "", false)}
                >
                  恢复识别值 {identified[k] || "（空）"}
                </button>
              </div>
            ))}
          <div className="ww-fields ww-fields-four">
            <label>
              编号 / 名称
              <input
                value={tower.name}
                onChange={(e) => setTower("name", e.target.value)}
                placeholder="填写原文件中的塔号"
              />
            </label>
            <label>
              纬度（十进制度）
              <input
                type="number"
                min="-90"
                max="90"
                step="any"
                value={tower.latitude}
                onChange={(e) => setTower("latitude", e.target.value)}
                placeholder="例如 28.2468"
              />
            </label>
            <label>
              经度（十进制度）
              <input
                type="number"
                min="-180"
                max="180"
                step="any"
                value={tower.longitude}
                onChange={(e) => setTower("longitude", e.target.value)}
                placeholder="例如 108.7398"
              />
            </label>
            <label>
              海拔（m）
              <input
                type="number"
                step="any"
                value={tower.altitude}
                onChange={(e) => setTower("altitude", e.target.value)}
                placeholder="填写塔基海拔"
              />
            </label>
            <label>
              风速仪配置高度（m）
              <input
                value={tower.speedHeights}
                onChange={(e) => setTower("speedHeights", e.target.value)}
                placeholder="例如 30, 50, 70, 100, 120"
              />
            </label>
            <label>
              风向仪配置高度（m）
              <input
                value={tower.directionHeights}
                onChange={(e) => setTower("directionHeights", e.target.value)}
                placeholder="例如 30, 120"
              />
            </label>
            <label>
              温度仪配置高度（m）
              <input
                value={tower.temperatureHeights}
                onChange={(e) => setTower("temperatureHeights", e.target.value)}
                placeholder="填写配置高度"
              />
            </label>
            <label>
              气压仪配置高度（m）
              <input
                value={tower.pressureHeights}
                onChange={(e) => setTower("pressureHeights", e.target.value)}
                placeholder="填写配置高度"
              />
            </label>
            <label>
              原始观测开始
              <input
                type="datetime-local"
                value={tower.observedStart}
                onChange={(e) => setTower("observedStart", e.target.value)}
              />
            </label>
            <label>
              原始观测结束（不含该时刻）
              <input
                type="datetime-local"
                value={tower.observedEnd}
                onChange={(e) => setTower("observedEnd", e.target.value)}
              />
            </label>
            <label>
              数据时间设置
              <input
                value={
                  tower.timezone === "Etc/GMT-8"
                    ? "北京时间 UTC+8（默认）"
                    : tower.timezone || "导入后自动识别"
                }
                readOnly
              />
            </label>
            <label>
              原始数据步长
              <input
                value={
                  tower.intervalMinutes
                    ? `${tower.intervalMinutes} 分钟`
                    : "导入数据后自动识别"
                }
                readOnly
              />
              <small>按文件中的实际时间间隔识别。</small>
            </label>
          </div>
        </details>
      )}
    </div>
  );
}

function formatSize(bytes: number) {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
