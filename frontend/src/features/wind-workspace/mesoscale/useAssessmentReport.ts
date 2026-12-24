import { useChartColors } from "../../../app/chartReading";
import { useState, type Dispatch, type SetStateAction } from "react";
import { assessmentFiles } from "../assessmentHistory";
import { energyConfig, type EnergySettings } from "../energyResultModel";
import type { energySensitivity } from "../energySensitivity";
import { chooseSaveFile } from "../fileSave";
import type { Assessment, Source } from "./assessmentModel";

function reportReviewNotice(header: string | null) {
  if (!header) return "";
  try {
    const bytes = Uint8Array.from(atob(header), (char) => char.charCodeAt(0));
    const review = JSON.parse(new TextDecoder().decode(bytes));
    const notices = [];
    if (Array.isArray(review?.yellow)) {
      for (const item of review.yellow) {
        if (
          typeof item === "string" &&
          (item.includes("机组等级") || item.includes("第 3.1 节"))
        )
          notices.push(item + "。");
      }
    }
    if (review?.representative_year_needs_review === true) {
      notices.push("推荐代表年距报告编制年份已满 5 年，请复核代表年选取。");
    }
    if (review?.disaster_region_unmatched === true) {
      notices.push(
        "1.7 节未识别到项目所在省市，已按通用灾害表述生成，请核实。",
      );
    }
    return notices.length > 0 ? "。" + notices.join("") : "";
  } catch {
    return "";
  }
}

export function useAssessmentReport({
  templateUrl,
  source,
  state,
  busy,
  sensitivity,
  legacyEnergyId,
  energySettings,
  setError,
  project,
  setBusy,
  density,
  densityReferenceHeight,
  hubHeight,
  hubDensity,
  windShear,
  selectedAnalysisYear,
  combinedFactorText,
  projectId,
  region,
  extremeOptions,
  latText,
  lonText,
  setState,
  onProjectChanged,
}: {
  templateUrl?: string;
  source?: Source;
  state: Assessment;
  busy: boolean;
  sensitivity: ReturnType<typeof energySensitivity>;
  legacyEnergyId?: string;
  energySettings: EnergySettings;
  setError: (message: string) => void;
  project: string;
  setBusy: (busy: boolean) => void;
  density: number;
  densityReferenceHeight?: number;
  hubHeight?: number;
  hubDensity?: number;
  windShear?: number;
  selectedAnalysisYear?: number;
  combinedFactorText: string;
  projectId?: string;
  region: string;
  extremeOptions: object;
  latText: string;
  lonText: string;
  setState: Dispatch<SetStateAction<Assessment>>;
  onProjectChanged?: () => void;
}) {
  const [savedNotice, setSavedNotice] = useState("");
  const colors = useChartColors();
  async function download(classic = false) {
    if (!templateUrl || !source || !state.runId || busy || !sensitivity) return;
    if (legacyEnergyId) {
      setError("请在发电量分析中确认机位坐标已更新后再导出。");
      return;
    }
    if (state.energyKMZ && !state.energyMatch) {
      setError("请补传发电量表，完成 KMZ 机位匹配后再导出。");
      return;
    }
    const config = state.energy?.turbines
      ? energyConfig(
          state.energy,
          energySettings,
          state.energyKMZ,
          state.energyMatch,
        )
      : undefined;
    if (config && !config.primary_ids.length) {
      setError("请至少纳入一台正选机组后再导出。");
      return;
    }
    const exportDate = new Date();
    const safeProject = Array.from(project.trim())
      .slice(0, 120)
      .join("")
      .replace(/[<>:"/\\|?*]|\p{Cc}/gu, "_");
    const defaultName = `${safeProject}风资源评估报告${exportDate.getFullYear()}年${exportDate.getMonth() + 1}月.docx`;
    let fileHandle;
    try {
      fileHandle = await chooseSaveFile(defaultName, [
        {
          description: "Word 文档",
          accept: {
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
              [".docx"],
          },
        },
      ]);
    } catch (cause) {
      if ((cause as DOMException)?.name === "AbortError") return;
    }
    setBusy(true);
    setError("");
    setSavedNotice("");
    try {
      const form = new FormData();
      if (!classic) form.set("chart_colors", JSON.stringify(colors));
      form.set("source_id", source.id);
      form.set("run_id", state.runId);
      form.set("density", String(density));
      if (densityReferenceHeight !== undefined)
        form.set("density_reference_height_m", String(densityReferenceHeight));
      if (hubHeight !== undefined) form.set("hub_height_m", String(hubHeight));
      if (hubDensity !== undefined) form.set("hub_density", String(hubDensity));
      if (windShear !== undefined)
        form.set("wind_shear_exponent", String(windShear));
      if (selectedAnalysisYear !== undefined) {
        form.set("analysis_year", String(selectedAnalysisYear));
      }
      if (state.periodStart && state.periodEnd) {
        form.set("period_start", state.periodStart);
        form.set("period_end", state.periodEnd);
      }
      form.set("factor", combinedFactorText);
      form.set(
        "energy_sensitivity",
        JSON.stringify({
          standard: Object.fromEntries(
            sensitivity.standard.map(({ name, loss }) => [name, loss]),
          ),
          custom: sensitivity.custom,
        }),
      );
      form.set("project", project);
      if (projectId) form.set("project_id", projectId);
      if (region.trim()) form.set("region", region.trim());
      if (state.weibullMethod && state.weibullMethod !== "mle") {
        form.set("weibull_method", state.weibullMethod);
      }
      form.set("extreme", JSON.stringify(extremeOptions));
      if (state.energy) form.set("energy_id", state.energy.id);
      if (state.curves?.length)
        form.set(
          "turbine_curves",
          JSON.stringify(
            state.curves.map((c) => ({
              id: c.id,
              table: c.table,
              rho: c.rho,
              diameter: c.diameter,
              capacity: c.capacity,
              cut_out: c.cut_out,
              energy_id: state.energy?.id,
              size_confirmed:
                state.curveEnergyId === state.energy?.id && c.sizeConfirmed,
              binding:
                state.curveEnergyId === state.energy?.id
                  ? c.binding
                  : undefined,
              confirmed:
                state.curveEnergyId === state.energy?.id && c.confirmed,
            })),
          ),
        );
      if (config) form.set("energy_config", JSON.stringify(config));
      if (latText.trim()) form.set("lat", latText.trim());
      if (lonText.trim()) form.set("lon", lonText.trim());
      if (state.alt.trim()) form.set("alt", state.alt.trim());
      const response = await fetch(templateUrl + "/export?review=1", {
        method: "POST",
        body: form,
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(
          typeof body?.detail === "string"
            ? body.detail
            : "无法生成报告，请检查分析配置。",
        );
      }
      const file = await response.blob();
      const encodedName = response.headers
        .get("Content-Disposition")
        ?.match(/filename\*=UTF-8''([^;\s]+)/i)?.[1];
      const filename =
        fileHandle?.name ??
        (encodedName ? decodeURIComponent(encodedName) : defaultName);
      const reviewNotice = reportReviewNotice(
        response.headers.get("X-Assessment-Review"),
      );
      const reportId = response.headers.get("X-Assessment-Report-Id");
      if (reportId) {
        setState((current) => ({
          ...current,
          reports: [
            { id: reportId, name: filename, files: assessmentFiles(state) },
          ],
        }));
      }
      onProjectChanged?.();
      if (fileHandle) {
        const writable = await fileHandle.createWritable();
        await writable.write(file);
        await writable.close();
        setSavedNotice(`已保存：${fileHandle.name}${reviewNotice}`);
      } else {
        const href = URL.createObjectURL(file);
        const anchor = document.createElement("a");
        anchor.href = href;
        anchor.download = filename;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(href), 30000);
        setSavedNotice(`已导出：${filename}${reviewNotice}`);
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return { download, savedNotice };
}
