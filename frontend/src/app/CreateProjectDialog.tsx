import { useEffect, useState } from "react";
import {
  createArchivedProject,
  type ArchivedProject,
} from "../features/wind-workspace/projectArchiveApi";
import Icon from "./Icon";
import {
  reportTypes,
  reportTypeFor,
  type AssessmentSource,
  type ReportType,
} from "./projectTypes";

export default function CreateProjectDialog({
  onCreated,
  onDismiss,
  setNotice,
}: {
  onCreated: (project: ArchivedProject) => Promise<void>;
  onDismiss: () => void;
  setNotice: (message: string) => void;
}) {
  const [createBusy, setCreateBusy] = useState(false);
  const [name, setName] = useState("");
  const [region, setRegion] = useState("");
  const [type, setType] = useState<ReportType>("风资源评估");
  const [assessmentSource, setAssessmentSource] =
    useState<AssessmentSource>("mesoscale");
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !createBusy) onDismiss();
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [createBusy, onDismiss]);
  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!createBusy) onDismiss();
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="close"
          aria-label="关闭"
          disabled={createBusy}
          onClick={onDismiss}
        >
          ×
        </button>
        <span className="stat-icon tint0">
          <Icon name="plus" size={24} />
        </span>
        <h2 id="modal-title">新建项目</h2>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (createBusy) return;
            setCreateBusy(true);
            try {
              const id = String(Date.now());
              const created = await createArchivedProject({
                id,
                name: name.trim(),
                region: region.trim(),
                type,
                assessment_source:
                  type === "风资源评估" ? assessmentSource : undefined,
              });
              await onCreated(created);
            } catch (cause) {
              setNotice((cause as Error).message || "创建项目失败，请重试");
            } finally {
              setCreateBusy(false);
            }
          }}
        >
          <label className="field">
            项目名称
            <input
              autoFocus
              required
              maxLength={60}
              pattern=".*\S.*"
              placeholder="例如：张北风电场风资源评估"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="field">
            项目地区
            <input
              maxLength={40}
              placeholder="例如：河北 · 张家口"
              value={region}
              onChange={(e) => setRegion(e.target.value)}
            />
          </label>
          <label className="field">
            项目类型
            <select
              value={type}
              onChange={(e) => setType(reportTypeFor(e.target.value))}
            >
              {reportTypes.map((choice) => (
                <option key={choice} value={choice}>
                  {choice === "风资源评估" ? "前期资源评估" : choice}
                </option>
              ))}
            </select>
          </label>
          {type === "风资源评估" && (
            <label className="field">
              评估数据来源
              <select
                value={assessmentSource}
                onChange={(e) =>
                  setAssessmentSource(
                    e.target.value === "mast" ? "mast" : "mesoscale",
                  )
                }
              >
                <option value="mesoscale">中尺度数据</option>
                <option value="mast">实际测风塔</option>
              </select>
            </label>
          )}
          <button className="primary wide" type="submit" disabled={createBusy}>
            {createBusy ? "正在创建…" : "创建项目"}{" "}
            <Icon name="arrow" size={17} />
          </button>
        </form>
      </section>
    </div>
  );
}
