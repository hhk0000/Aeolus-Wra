import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import {
  hasCurrentEnergyCoordinates,
  type EnergyFile,
  type KMZFile,
  type KMZMatch,
} from "../energyResultModel";
import { updateArchivedProject } from "../projectArchiveApi";
import type { Assessment, Source } from "./assessmentModel";

export function useAssessmentFiles({
  state,
  setState,
  change,
  projectId,
  onProjectChanged,
  busy,
  setBusy,
  setError,
  clearResult,
}: {
  state: Assessment;
  setState: React.Dispatch<React.SetStateAction<Assessment>>;
  change: (values: Partial<Assessment>) => void;
  projectId?: string;
  onProjectChanged?: () => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (message: string) => void;
  clearResult: (clearError?: boolean) => void;
}) {
  const removeDialog = useRef<HTMLDialogElement>(null);
  const [uploadingKMZ, setUploadingKMZ] = useState(false);

  const energySettings = state.energySettings ?? {};
  const legacyEnergyId = hasCurrentEnergyCoordinates(state.energy)
    ? undefined
    : state.energy?.id;
  useEffect(() => {
    if (!legacyEnergyId) return;
    const abort = new AbortController();
    api<EnergyFile>(
      "/reports/mesoscale/energy/" + encodeURIComponent(legacyEnergyId),
      undefined,
      abort.signal,
    )
      .then((energy) => {
        if (!abort.signal.aborted)
          setState((current) =>
            current.energy?.id === energy.id ? { ...current, energy } : current,
          );
      })
      .catch((cause: Error) => {
        if (!abort.signal.aborted) setError(cause.message);
      });
    return () => abort.abort();
  }, [legacyEnergyId, setState, setError]);

  async function uploadEnergyKMZ(file?: File) {
    if (!file || busy) return;
    setBusy(true);
    setUploadingKMZ(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      if (projectId) form.set("project_id", projectId);
      if (state.energy) form.set("energy_id", state.energy.id);
      const response = await api<KMZFile | KMZMatch>(
        "/reports/mesoscale/energy/kmz",
        form,
      );
      const { id, name, points } = response;
      change({
        energyKMZ: { id, name, points },
        energyMatch: "statuses" in response ? response : undefined,
        energySettings: { ...energySettings, groups: undefined },
      });
      onProjectChanged?.();
      return true;
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setUploadingKMZ(false);
      setBusy(false);
    }
  }

  async function removeKMZ() {
    if (!state.energyKMZ || busy) return;
    setBusy(true);
    setError("");
    try {
      if (projectId) {
        await updateArchivedProject(projectId, { files: { kmz: null } });
      }
      change({
        energyKMZ: undefined,
        energyMatch: undefined,
        energySettings: { ...energySettings, groups: undefined },
      });
      onProjectChanged?.();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function removeSource() {
    removeDialog.current?.close();
    setError("");
    clearResult(true);
    change({
      source: undefined,
      runId: undefined,
      hasAnalyzed: false,
      analysisYear: undefined,
      periodStart: undefined,
      periodEnd: undefined,
      density: "",
      densityReferenceHeight: undefined,
      hubHeight: undefined,
      hubDensity: undefined,
      lat: "",
      lon: "",
      alt: "",
    });
  }

  async function upload(
    file: File | undefined,
    kind: "source" | "energy" | "thunderstorm",
    kmz?: File,
  ) {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      if (projectId) form.set("project_id", projectId);
      if (kind === "energy") {
        const energy = await api<EnergyFile>(
          "/reports/mesoscale/energy/parse",
          form,
        );
        let energyMatch: KMZMatch | undefined;
        if (kmz || state.energyKMZ) {
          const matchForm = new FormData();
          if (kmz) matchForm.set("file", kmz);
          else if (state.energyKMZ) matchForm.set("kmz_id", state.energyKMZ.id);
          if (projectId) matchForm.set("project_id", projectId);
          matchForm.set("energy_id", energy.id);
          energyMatch = await api<KMZMatch>(
            "/reports/mesoscale/energy/kmz",
            matchForm,
          );
        }
        change({
          energy,
          energyMatch,
          ...(kmz && energyMatch
            ? {
                energyKMZ: {
                  id: energyMatch.id,
                  name: energyMatch.name,
                  points: energyMatch.points,
                },
              }
            : {}),
          energySettings: {
            ...energySettings,
            groups: undefined,
            model_overrides: undefined,
          },
        });
      } else if (kind === "thunderstorm") {
        const next = await api<Source>(
          "/reports/assessment/files/thunderstorm",
          form,
        );
        change({
          thunderstormSource: next,
          thunderstormYear: undefined,
          runId: undefined,
        });
      } else {
        const next = await api<Source>(
          "/reports/assessment/files/source",
          form,
        );
        clearResult();
        change({
          source: next,
          thunderstormSource: undefined,
          thunderstormYear: undefined,
          density: "",
          densityReferenceHeight: undefined,
          hubHeight: String(next.height),
          hubDensity: undefined,
          runId: undefined,
          analysisYear: undefined,
          periodStart: undefined,
          periodEnd: undefined,
          lat:
            next.coordinates.lat !== undefined
              ? String(next.coordinates.lat)
              : "",
          lon:
            next.coordinates.lon !== undefined
              ? String(next.coordinates.lon)
              : "",
          alt: "",
        });
      }
      onProjectChanged?.();
      return true;
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return {
    energySettings,
    legacyEnergyId,
    removeDialog,
    removeKMZ,
    removeSource,
    upload,
    uploadEnergyKMZ,
    uploadingKMZ,
  };
}
