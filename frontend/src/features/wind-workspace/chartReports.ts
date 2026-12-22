import {
  classicColors,
  palettes,
  colorKeys,
  type ChartColors,
} from "../../app/chartReading";
export type SavedChart = {
  id: string;
  title: string;
  html: string;
  colors?: ChartColors;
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
  return charts.map((chart) =>
    chart.colors ? chart : { ...chart, colors: legacyPalette(chart.html) },
  );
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
    const signature = JSON.stringify([c.title, c.config, c.html, c.colors]);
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
const previews = new WeakMap<
  Run,
  Map<string, { section: ReportSection; colors: ChartColors }>
>();
export function rememberPreview(
  run: Run,
  id: string,
  section: ReportSection,
  colors = classicColors,
) {
  let items = previews.get(run);
  if (!items) {
    items = new Map();
    previews.set(run, items);
  }
  items.set(id, { section, colors });
}
export function previewFor(run: Run, id: string, target?: ChartColors) {
  const item = previews.get(run)?.get(id);
  if (!item || !target) return item?.section;
  return {
    ...item.section,
    html: recolorSnapshot(item.section.html, item.colors, target),
  };
}

export function recolorSnapshot(
  html: string,
  from: ChartColors,
  to: ChartColors,
  preferred: (keyof ChartColors)[] = [],
) {
  // Only untagged legacy snapshots need the source palette.
  const legacy = new Map<string, string>();

  for (const key of [...preferred, ...colorKeys]) {
    const hex = from[key];
    if (typeof hex !== "string" || !/^#[0-9a-f]{6}$/i.test(hex)) continue;
    const rgb =
      "rgb(" +
      [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ") +
      ")";
    const variants = [hex.toLowerCase(), rgb];

    for (const color of variants) {
      if (!legacy.has(color)) legacy.set(color, to[key]);
    }
  }
  const tagged = html.includes('data-color-key="');
  return html.replace(/<[a-z][^<>]*>/gi, (tag) => {
    const name = tag.match(/\sdata-color-key="(\w+)"/)?.[1];
    const key =
      name && Object.hasOwn(to, name) ? (name as keyof ChartColors) : undefined;
    if (!key && tagged) return tag;
    // Keep contrasting marker outlines and the selected-year border.
    const fill = tag.match(/\sfill="(#[0-9a-f]{6}|rgb\([0-9, ]+\))"/i)?.[1];
    return tag.replace(
      /(\s(?:fill|stroke)=")(#[0-9a-f]{6}|rgb\([0-9, ]+\))"/gi,
      (attr, prefix, color) => {
        if (key && fill && fill !== color) return attr;
        const replacement = key ? to[key] : legacy.get(color.toLowerCase());
        return replacement ? prefix + replacement + '"' : attr;
      },
    );
  });
}

export function savedSnapshot(chart: SavedChart, target: ChartColors) {
  // Old local snapshots may predate palette metadata. Recognize built-in presets
  // by their series colors, then prefer keys used by the original chart type.
  const output = String(chart.config.outputId);
  const preferred: (keyof ChartColors)[] = output.startsWith("turbulence")
    ? ["ti", "iecA", "iecB", "iecC", "tiMean", "tiStd", "tiCharacteristic"]
    : output.includes("concurrent")
      ? ["windSpeed", "compareSeries"]
      : [];
  return recolorSnapshot(
    chart.html,
    chart.colors ?? legacyPalette(chart.html),
    target,
    preferred,
  );
}

function legacyPalette(html: string) {
  const paints = new Set(
    Array.from(html.matchAll(/(?:fill|stroke)="(#[0-9a-f]{6})"/gi), (m) =>
      m[1].toUpperCase(),
    ),
  );
  return (
    Object.values(palettes).find((p) =>
      Object.values(p).some((hex) => paints.has(hex)),
    ) ?? classicColors
  );
}
