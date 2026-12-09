import { useEffect, useRef, useState } from "react";
import type { ArchivedProject } from "../features/wind-workspace/projectArchiveApi";

export default function DeleteProjectDialog({
  deleteCandidates,
  onDelete,
  onDismiss,
}: {
  deleteCandidates: ArchivedProject[];
  onDelete: (targets: ArchivedProject[]) => Promise<void>;
  onDismiss: () => void;
}) {
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleteError, setDeleteError] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  useEffect(() => {
    const dialog = deleteDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  async function confirmDeleteProject() {
    if (deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await onDelete(deleteCandidates);
      onDismiss();
    } catch (cause) {
      setDeleteError((cause as Error).message || "删除失败，请重试。");
    } finally {
      setDeleteBusy(false);
    }
  }
  return (
    <dialog
      ref={deleteDialog}
      className="modal project-delete-dialog"
      aria-labelledby="delete-project-title"
      aria-describedby="delete-project-description"
      onCancel={(event) => {
        if (deleteBusy) event.preventDefault();
      }}
      onClose={onDismiss}
    >
      <h2 id="delete-project-title">
        {deleteCandidates.length > 1
          ? `批量删除 ${deleteCandidates.length} 个归档项目？`
          : `删除项目「${deleteCandidates[0]?.name ?? ""}」？`}
      </h2>
      <p id="delete-project-description">
        删除后将移除项目归档目录与最新报告，原始测风文件与历史记录保留。
      </p>
      {deleteError && (
        <p className="ww-field-error" role="alert">
          {deleteError}
        </p>
      )}
      <div className="project-delete-actions">
        <button
          type="button"
          className="ww-button"
          disabled={deleteBusy}
          onClick={() => onDismiss()}
        >
          取消
        </button>
        <button
          type="button"
          className="ww-button project-delete-confirm"
          disabled={deleteBusy}
          onClick={() => void confirmDeleteProject()}
        >
          {deleteBusy ? "删除中…" : "确认删除"}
        </button>
      </div>
    </dialog>
  );
}
