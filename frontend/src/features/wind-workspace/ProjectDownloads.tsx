import { useState } from "react";
import { chooseSaveFile, saveFilePickerAvailable } from "./fileSave";

type DownloadItem = { name: string; href: string };

function DownloadList({
  label,
  empty,
  items,
  group,
}: {
  label: string;
  empty: string;
  items: DownloadItem[];
  group: string;
}) {
  const [saving, setSaving] = useState<string>();
  const [fallback, setFallback] = useState(!saveFilePickerAvailable());
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function save(item: DownloadItem) {
    if (saving) return;
    setSaving(item.href);
    setNotice("");
    setError("");
    try {
      const file = await chooseSaveFile(item.name);
      if (!file) {
        setFallback(true);
        return;
      }
      const response = await fetch(item.href);
      if (!response.ok || !response.body)
        throw new Error("文件无法读取，请稍后重试。");
      await response.body.pipeTo(await file.createWritable());
      setNotice("已保存 " + file.name);
    } catch (cause) {
      if (cause instanceof DOMException) {
        if (cause.name === "AbortError") return;
        if (
          cause.name === "SecurityError" ||
          cause.name === "NotSupportedError"
        ) {
          setFallback(true);
          return;
        }
      }
      setError(cause instanceof Error ? cause.message : "保存失败，请重试。");
    } finally {
      setSaving(undefined);
    }
  }

  return (
    <details className="project-downloads" name={group}>
      <summary className="ww-button">{label}</summary>
      {items.length ? (
        <div className="project-download-list">
          {fallback && (
            <p className="ww-inline-note">
              可在浏览器的下载设置中开启「下载前询问保存位置」，再下载文件。
            </p>
          )}
          <ul className="project-download-items">
            {items.map((item) => (
              <li key={item.href}>
                <span>{item.name}</span>
                {fallback ? (
                  <a
                    className="ww-button"
                    href={item.href}
                    download={item.name}
                  >
                    浏览器下载
                  </a>
                ) : (
                  <button
                    className="ww-button"
                    type="button"
                    disabled={!!saving}
                    aria-label={"另存为 " + item.name}
                    onClick={() => void save(item)}
                  >
                    {saving === item.href ? "正在保存…" : "另存为"}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {notice && (
            <p className="ww-inline-note" role="status">
              {notice}
            </p>
          )}
          {error && (
            <p className="ww-error" role="alert">
              {error}
            </p>
          )}
        </div>
      ) : (
        <p className="ww-inline-note project-download-list">{empty}</p>
      )}
    </details>
  );
}

export default function ProjectDownloads({
  projectId,
  files,
  reports,
}: {
  projectId: number;
  files: DownloadItem[];
  reports: DownloadItem[];
}) {
  const group = "project-downloads-" + projectId;
  return (
    <>
      <DownloadList
        group={group}
        label="下载资料"
        empty="暂无可下载资料。"
        items={files}
      />
      <DownloadList
        group={group}
        label="下载报告"
        empty="暂无已归档的报告。"
        items={reports}
      />
    </>
  );
}
