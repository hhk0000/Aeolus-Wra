import { createContext, useContext } from "react";

export const classicColors = {
  windSpeed: "#4F81BD",
  windPower: "#C0504D",
  windDirection: "#266CB9",
  windEnergyRose: "#C96310",
  fitLine: "#B68400",
  compareSeries: "#C36116",
  meanLine: "#C0392B",
  ti: "#4F81BD",
  iecA: "#C0504D",
  iecB: "#9BBB59",
  iecC: "#8064A2",
  tiMean: "#4BACC6",
  tiStd: "#F79646",
  tiCharacteristic: "#595959",
};
export type ChartColors = typeof classicColors;
export const colorKeys = Object.keys(classicColors) as (keyof ChartColors)[];
function scheme(
  windSpeed: string,
  windPower: string,
  windDirection: string,
  windEnergyRose: string,
  fitLine: string,
  compareSeries: string,
  meanLine: string,
): ChartColors {
  return {
    windSpeed,
    windPower,
    windDirection,
    windEnergyRose,
    fitLine,
    compareSeries,
    meanLine,
    ti: windSpeed,
    iecA: windPower,
    iecB: windDirection,
    iecC: fitLine,
    tiMean: compareSeries,
    tiStd: windEnergyRose,
    tiCharacteristic: meanLine,
  };
}
export const palettes = {
  classic: classicColors,
  tech: scheme(
    "#2563EB",
    "#0891B2",
    "#4F46E5",
    "#EA580C",
    "#D97706",
    "#E11D48",
    "#BE123C",
  ),
  research: scheme(
    "#3B6EA5",
    "#C45A47",
    "#4D8B6F",
    "#C97A2B",
    "#7A639E",
    "#A55938",
    "#97465F",
  ),
  colorblind: scheme(
    "#0072B2",
    "#D55E00",
    "#009E73",
    "#E69F00",
    "#CC79A7",
    "#D55E00",
    "#000000",
  ),
};
export const ChartPaletteContext = createContext(classicColors);
export function useChartColors() {
  return useContext(ChartPaletteContext);
}
export const readingKey = "aeolus.chartReading";
export const readingDefault = {
  paletteId: "classic" as keyof typeof palettes | "custom",
  colors: classicColors,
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
    if (saved?.colors && typeof saved.colors === "object") {
      const id = saved.paletteId;
      settings.paletteId =
        typeof id === "string" && Object.hasOwn(palettes, id)
          ? (id as keyof typeof palettes)
          : "custom";
      settings.colors = { ...classicColors };
      for (const key of colorKeys) {
        const value = saved.colors[key];
        if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value))
          settings.colors[key] = value.toUpperCase();
      }
    }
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
