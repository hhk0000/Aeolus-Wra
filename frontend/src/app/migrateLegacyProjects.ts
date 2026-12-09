import { loadAssessmentHistory } from "../features/wind-workspace/assessmentHistory";
import { loadWorkspaceCache } from "../features/wind-workspace/cache";
import { syncLegacyProjects } from "../features/wind-workspace/projectArchiveApi";
import {
  reportTypeFor,
  type AssessmentSource,
  type EngineeringSource,
} from "./projectTypes";

type LegacyBrowserProject = {
  id: number;
  name: string;
  region: string;
  type: string;
  demo?: boolean;
  engineeringSource?: EngineeringSource;
  assessmentSource?: AssessmentSource;
};

export async function migrateLegacyProjects() {
  const cachedWorkspaces = loadWorkspaceCache();
  let legacyList: LegacyBrowserProject[] = [];
  try {
    const saved = JSON.parse(
      localStorage.getItem("aeolus.projects.v1") ?? "null",
    );
    if (
      Array.isArray(saved) &&
      saved.every(
        (p) =>
          typeof p?.name === "string" &&
          typeof p.region === "string" &&
          typeof p.type === "string",
      )
    ) {
      legacyList = saved
        .map((p, index): LegacyBrowserProject => ({
          ...p,
          id: Number.isSafeInteger(p.id) ? p.id : index,
          type: reportTypeFor(p.type),
          assessmentSource:
            p.assessmentSource === "mast" ? "mast" : "mesoscale",
          engineeringSource:
            p.engineeringSource === "initial" || p.type === "初设"
              ? "initial"
              : "feasibility",
        }))
        .filter((p) => {
          if (!p.demo) return true;
          const assessment = loadAssessmentHistory(p.id);
          return !!(
            assessment.files.length ||
            assessment.runId ||
            assessment.reports.length ||
            cachedWorkspaces[p.id]?.files.length ||
            cachedWorkspaces[-p.id - 10]?.files.length
          );
        });
    }
  } catch {
    /* Ignore corrupt localStorage */
  }

  if (legacyList.length > 0) {
    try {
      const migrationPayload = legacyList.map((p) => {
        const assessment = loadAssessmentHistory(p.id);
        const latest = assessment.reports[0];
        const engFiles = [
          cachedWorkspaces[p.id],
          cachedWorkspaces[-p.id - 10],
        ].flatMap(
          (ws) =>
            ws?.files.flatMap((file) =>
              file.server ? [{ id: file.server.id, name: file.file.name }] : [],
            ) ?? [],
        );
        return {
          id: String(p.id),
          name: p.name,
          type: p.type,
          assessment_source:
            p.type === "风资源评估"
              ? (p.assessmentSource ?? "mesoscale")
              : undefined,
          region: p.region,
          status: "active" as const,
          files: assessment.slots,
          engineering_files: engFiles,
          latest_report_id:
            latest?.id && /^[0-9a-f]{32}$/.test(latest.id)
              ? latest.id
              : undefined,
          latest_report_filename: latest?.name,
        };
      });
      await syncLegacyProjects(migrationPayload);
      try {
        localStorage.removeItem("aeolus.projects.v1");
      } catch {
        /* Ignore */
      }
    } catch {
      /* Ignore if backend unavailable */
    }
  }
}
