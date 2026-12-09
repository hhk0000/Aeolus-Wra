import { describe, expect, it } from "vitest";
import {
  energyConfig,
  groupTurbines,
  summarizeEnergy,
  type EnergySettings,
  type KMZMatch,
  type Turbine,
} from "./energyResultModel";

function turbine(
  id: string,
  index: number,
  energy: number,
  capacity: number | null,
  wake: number | null,
): Turbine {
  return {
    id,
    index,
    energy,
    capacity,
    wake,
    x: "",
    y: "",
    hub: "",
    diameter: null,
    wind: null,
    wake_wind: null,
  };
}

describe("energy results", () => {
  const first = turbine("A1", 1, 20_000, 5, 4);
  const second = turbine("A2", 2, 12_000, 4, null);
  const third = turbine("A3", 1, 30_000, 5, 8);
  const rows = [first, second, third];

  it("groups overrides before KMZ matches and excludes unmatched turbines", () => {
    const match: KMZMatch = {
      id: "kmz",
      name: "points.kmz",
      points: [],
      statuses: { A1: "backup", A2: "backup" },
      unmatched_ids: ["A3"],
      missing_points: [],
    };
    const settings: EnergySettings = { groups: { A1: "primary" } };
    expect(groupTurbines(rows, settings, match, match)).toEqual({
      primary: [first],
      backup: [second],
      exclude: [third],
    });
    expect(groupTurbines(rows, {})).toEqual({
      primary: rows,
      backup: [],
      exclude: [],
    });
    expect(
      energyConfig(
        { id: "file", name: "energy.csv", turbines: rows },
        settings,
        match,
        match,
      ),
    ).toMatchObject({
      primary_ids: ["A1"],
      excluded_ids: ["A3"],
      consider_curtailment: false,
      curtailment_percent: 7,
    });
  });

  it("summarizes primary turbines with capacity overrides and curtailment", () => {
    const settings: EnergySettings = {
      groups: { A3: "backup" },
      model_overrides: { 1: { capacity: 6 } },
      consider_curtailment: true,
      curtailment_percent: 10,
    };
    const { primary } = groupTurbines(rows, settings);
    expect(summarizeEnergy(primary, settings, 80)).toEqual({
      capacity: 10,
      totalEnergy: 32_000,
      totalNet: 25_600,
      totalFinal: 23_040,
      avgHours: 2_304,
      avgWake: 4,
    });
    expect(
      summarizeEnergy(
        primary,
        { ...settings, consider_curtailment: false },
        80,
      ),
    ).toMatchObject({
      totalFinal: 25_600,
      avgHours: 2_560,
    });
  });

  it("keeps missing correction factors and incomplete capacity distinct from zero energy", () => {
    const missingCapacity = turbine("A4", 3, 100, null, null);
    expect(summarizeEnergy([first, missingCapacity], {}, 80)).toMatchObject({
      capacity: 0,
      avgHours: undefined,
    });
    expect(summarizeEnergy([first], {}, undefined)).toMatchObject({
      totalEnergy: 20_000,
      totalNet: undefined,
      totalFinal: undefined,
      avgHours: undefined,
    });
    expect(summarizeEnergy([], {}, 80)).toMatchObject({
      totalEnergy: 0,
      totalNet: 0,
      totalFinal: 0,
      avgHours: undefined,
    });
  });
});
