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

export function groupTurbines(
  rows: readonly Turbine[],
  settings: EnergySettings,
  kmz?: KMZFile,
  match?: KMZMatch,
) {
  const groups: Record<Status, Turbine[]> = {
    primary: [],
    backup: [],
    exclude: [],
  };
  for (const row of rows) {
    groups[groupStatus(row.id, settings, kmz, match)].push(row);
  }
  return groups;
}

export function turbineSize(
  row: Turbine,
  overrides: Record<number, ModelSize>,
) {
  return {
    capacity: overrides[row.index]?.capacity ?? row.capacity ?? undefined,
    diameter: overrides[row.index]?.diameter ?? row.diameter ?? undefined,
  };
}

export function netEnergy(row: Turbine, factor?: number) {
  return factor === undefined ? undefined : row.energy * (factor / 100);
}

export function curtailedEnergy(
  row: Turbine,
  factor: number | undefined,
  settings: EnergySettings,
) {
  const net = netEnergy(row, factor);
  const retention = settings.consider_curtailment
    ? 1 - (settings.curtailment_percent ?? 7) / 100
    : 1;
  return net === undefined ? undefined : net * retention;
}

export function summarizeEnergy(
  primary: readonly Turbine[],
  settings: EnergySettings,
  factor?: number,
) {
  const size = (row: Turbine) =>
    turbineSize(row, settings.model_overrides ?? {});
  const sum = (get: (row: Turbine) => number | undefined) =>
    primary.reduce((total, row) => total + (get(row) ?? 0), 0);
  const capacity = primary.every((row) => size(row).capacity)
    ? sum((row) => size(row).capacity)
    : 0;
  const wakes = primary.flatMap((row) => (row.wake == null ? [] : [row.wake]));
  const totalNet =
    factor === undefined ? undefined : sum((row) => netEnergy(row, factor));
  const totalFinal =
    factor === undefined
      ? undefined
      : sum((row) => curtailedEnergy(row, factor, settings));
  return {
    capacity,
    avgHours:
      capacity > 0 && totalFinal !== undefined
        ? totalFinal / capacity
        : undefined,
    avgWake: wakes.length
      ? wakes.reduce((total, wake) => total + wake, 0) / wakes.length
      : undefined,
    totalFinal,
    totalNet,
    totalEnergy: sum((row) => row.energy),
  };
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
