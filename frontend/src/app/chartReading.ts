import { createContext } from "react";

export const readingKey = "aeolus.chartReading";
export const readingDefault = {
  chart: 100,
  axis: 125,
  table: 110,
  densityMinimum: 0.7,
  roseStyle: "line" as "line" | "filled",
};
export type ReadingSettings = typeof readingDefault;
export const RoseStyleContext = createContext(readingDefault.roseStyle);
export const readingControls = [
  ["chart", "图幅", 60, 160],
  ["axis", "坐标轴与图内字号", 75, 220],
  ["table", "表格字号", 80, 175],
] as const;

export function loadReadingSettings(): ReadingSettings {
  const settings = { ...readingDefault };
  try {
    const saved = JSON.parse(localStorage.getItem(readingKey) ?? "{}");
    if (
      typeof saved?.densityMinimum === "number" &&
      Number.isFinite(saved.densityMinimum) &&
      saved.densityMinimum >= 0
    )
      settings.densityMinimum = saved.densityMinimum;
    if (saved?.roseStyle === "line" || saved?.roseStyle === "filled")
      settings.roseStyle = saved.roseStyle;
    for (const [key, , min, max] of readingControls) {
      const value = saved?.[key];
      if (typeof value === "number" && Number.isFinite(value))
        settings[key] = Math.min(max, Math.max(min, value));
    }
  } catch {
    return settings;
  }
  return settings;
}
