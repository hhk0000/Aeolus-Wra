export type Turbine = {
  id: string;
  x: string;
  y: string;
  hub: string;
  index: number;
  diameter: number | null;
  capacity: number | null;
  wind: number | null;
  wake_wind: number | null;
  energy: number;
  wake: number | null;
};
export type EnergyFile = {
  id: string;
  name: string;
  source?: "wt" | "greenwich" | "standard";
  parse_version?: number;
  coordinate_system?:
    "CGCS2000_3deg" | "source_projected" | "mixed" | "unavailable";
  coordinate_zone?: number | null;
  turbines?: Turbine[];
  models?: {
    index: number;
    original: string;
    name: string;
    diameter: number | null;
    capacity: number | null;
  }[];
};
// Keep this version aligned with the energy parsing API.
export function hasCurrentEnergyCoordinates(file?: EnergyFile) {
  return (
    file?.parse_version === 2 &&
    !!file.turbines &&
    !!file.coordinate_system &&
    file.coordinate_zone !== undefined
  );
}

export type KMZFile = { id: string; name: string; points: Point[] };
type Point = {
  name: string;
  status: "primary" | "backup";
  lat: number;
  lon: number;
};
export type KMZMatch = KMZFile & {
  statuses: Record<string, "primary" | "backup">;
  unmatched_ids: string[];
  missing_points: Point[];
};
export type Status = "primary" | "backup" | "exclude";
export type Groups = Record<string, Status>;
export type ModelSize = { capacity?: number; diameter?: number };
export type EnergySettings = {
  groups?: Groups;
  consider_curtailment?: boolean;
  curtailment_percent?: number;
  model_overrides?: Record<number, ModelSize>;
};

export function groupStatus(
  id: string,
  settings: EnergySettings,
  kmz?: KMZFile,
  match?: KMZMatch,
): Status {
  if (settings.groups && Object.hasOwn(settings.groups, id)) {
    return settings.groups[id];
  }
  if (match && Object.hasOwn(match.statuses, id)) return match.statuses[id];
  return kmz ? "exclude" : "primary";
}

export function energyConfig(
  file: EnergyFile,
  settings: EnergySettings,
  kmz?: KMZFile,
  match?: KMZMatch,
) {
  const status = (row: Turbine) => groupStatus(row.id, settings, kmz, match);
  const list = (group: Status) =>
    (file.turbines ?? [])
      .filter((row) => status(row) === group)
      .map((row) => row.id);
  return {
    primary_ids: list("primary"),
    excluded_ids: list("exclude"),
    consider_curtailment: settings.consider_curtailment ?? false,
    curtailment_percent: settings.curtailment_percent ?? 7,
    model_overrides: settings.model_overrides ?? {},
  };
}
