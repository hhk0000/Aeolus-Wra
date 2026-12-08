type SavedFile = { id: string; name: string };
export type ArchivedReport = SavedFile & { files?: SavedFile[] };

type AssessmentFiles = {
  source?: SavedFile;
  energy?: SavedFile;
  energyKMZ?: SavedFile;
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
  return [
    saved.source,
    saved.energy,
    saved.energyKMZ,
    saved.pressure,
    saved.thunderstormSource,
  ]
    .filter((file): file is SavedFile => !!file?.id && !!file.name)
    .map(({ id, name }) => ({ id, name }));
}

export function assessmentFileSlots(saved: AssessmentFiles) {
  const slot = (file?: SavedFile) =>
    file?.id && file.name ? { id: file.id, name: file.name } : null;
  return {
    source: slot(saved.source),
    energy: slot(saved.energy),
    kmz: slot(saved.energyKMZ),
    pressure: slot(saved.pressure),
    thunderstorm: slot(saved.thunderstormSource),
  };
}

export function loadAssessmentHistory(workspaceId: number | string) {
  try {
    const saved = JSON.parse(
      localStorage.getItem("aeolus.assessment.v1." + workspaceId) ?? "{}",
    ) as SavedAssessment;
    const reports = saved.reports ?? [];
    const currentFiles = assessmentFiles(saved);
    return {
      files: currentFiles,
      slots: assessmentFileSlots(saved),
      runId: saved.runId ?? saved.lastRunId,
      reports: reports.slice(0, 1),
    };
  } catch {
    return {
      files: [],
      slots: {
        source: null,
        energy: null,
        kmz: null,
        pressure: null,
        thunderstorm: null,
      },
      runId: undefined,
      reports: [],
    };
  }
}
