export type SavedChart = {
  id: string;
  title: string;
  html: string;
  config: Record<string, unknown>;
};
const key = "aeolus.report-charts.v1";
function validCharts(value: unknown): SavedChart[] {
  const charts: SavedChart[] = Array.isArray(value)
    ? value.filter(
        (c) =>
          c &&
          typeof c.id === "string" &&
          typeof c.title === "string" &&
          typeof c.html === "string" &&
          c.html.trim() &&
          c.config &&
          typeof c.config === "object",
      )
    : [];
  return charts;
}
export function readCharts(): SavedChart[] {
  try {
    return validCharts(JSON.parse(localStorage.getItem(key) ?? "[]"));
  } catch {
    return [];
  }
}

// Keep historical user selections. Collapse only identical snapshots of the same run.
export function uniqueCharts(charts: SavedChart[]) {
  const seen = new Set<string>();
  return charts.filter((c) => {
    const signature = JSON.stringify([c.title, c.config, c.html]);
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}
export function cleanCharts() {
  const raw = localStorage.getItem(key);
  if (!raw) return;
  const items: unknown = JSON.parse(raw);
  if (!Array.isArray(items)) return;
  const valid = uniqueCharts(validCharts(items));
  if (valid.length !== items.length) {
    if (valid.length) localStorage.setItem(key, JSON.stringify(valid));
    else localStorage.removeItem(key);
  }
}
export function removeReportChart(id: string) {
  const next = readCharts().filter((c) => c.id !== id);
  if (next.length) localStorage.setItem(key, JSON.stringify(next));
  else localStorage.removeItem(key);
  return next;
}

import type { Run } from "./api";
import type { ReportSection } from "./reportSnapshot";
// Release previews with the originating calculation, never match on a tower name.
const previews = new WeakMap<Run, Map<string, ReportSection>>();
export function rememberPreview(run: Run, id: string, section: ReportSection) {
  let items = previews.get(run);
  if (!items) {
    items = new Map();
    previews.set(run, items);
  }
  items.set(id, section);
}
export function previewFor(run: Run, id: string) {
  return previews.get(run)?.get(id);
}
