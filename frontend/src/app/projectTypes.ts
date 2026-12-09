export const engineeringReport = "可研 / 初设";
export const reportTypes = [engineeringReport, "风资源评估"] as const;
export type ReportType = (typeof reportTypes)[number];
export type EngineeringSource = "feasibility" | "initial";
export type AssessmentSource = "mesoscale" | "mast";

export function reportTypeFor(value?: string): ReportType {
  return value === "风资源评估" ? value : engineeringReport;
}
