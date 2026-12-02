type SavedFile = { id: string; name: string };
export type ArchivedReport = SavedFile & { files?: SavedFile[] };

type AssessmentFiles = {
  source?: SavedFile;
  energy?: SavedFile;
  pressure?: SavedFile;
  thunderstormSource?: SavedFile;
};

type SavedAssessment = AssessmentFiles & {
  runId?: string;
  lastRunId?: string;
  runFiles?: SavedFile[];
  reports?: ArchivedReport[];
};

export function assessmentFiles(saved: AssessmentFiles): SavedFile[] {
  return [saved.source, saved.energy, saved.pressure, saved.thunderstormSource]
    .filter((file): file is SavedFile => !!file?.id && !!file.name)
    .map(({ id, name }) => ({ id, name }));
}

export function loadAssessmentHistory(workspaceId: number) {
  try {
    const saved = JSON.parse(
      localStorage.getItem("aeolus.assessment.v1." + workspaceId) ?? "{}",
    ) as SavedAssessment;
    const reports = saved.reports ?? [];
    const files = [
      ...assessmentFiles(saved),
      ...(saved.runFiles ?? []),
      ...reports.flatMap((report) => report.files ?? []),
    ];
    return {
      files: [...new Map(files.map((file) => [file.id, file])).values()],
      runId: saved.runId ?? saved.lastRunId,
      reports,
    };
  } catch {
    return { files: [], reports: [] };
  }
}
