import { describe, expect, it } from "vitest";
import {
  convertLegacyAirDensity,
  convertLegacyEnergyLosses,
  energySensitivity,
  energySensitivityRange,
  standardEnergyLosses,
} from "./energySensitivity";

const neutralLosses = Object.fromEntries(
  standardEnergyLosses.map(({ key }) => [key, "0"]),
);

describe("energy sensitivity", () => {
  it("multiplies the retention of each standard loss", () => {
    const totals = energySensitivity(
      { ...neutralLosses, outage: "10", blade: "20" },
      [],
    )!.totals;
    expect(totals[0]).toBeCloseTo(72);
    expect(totals[1]).toBeCloseTo(100 * 0.89 * 0.79 * 0.99 ** 8);
    expect(totals[2]).toBeCloseTo(100 * 0.91 * 0.81 * 1.01 ** 8);
    expect(energySensitivityRange([80, 76, 84])).toBe("-5.00% ~ 5.00%");
  });

  it("includes named custom losses in every case", () => {
    const result = energySensitivity(neutralLosses, [
      { id: "extra", name: " 自定义 ", loss: "5" },
    ]);
    expect(result?.custom).toEqual([{ name: "自定义", loss: 5 }]);
    expect(result?.totals[0]).toBeCloseTo(95);
    expect(result?.totals[1]).toBeCloseTo(94 * 0.99 ** 10);
    expect(result?.totals[2]).toBeCloseTo(96 * 1.01 ** 10);
  });

  it.each(["", "-1", "100", "Infinity", "无效"])(
    "rejects invalid loss %s",
    (loss) => {
      expect(
        energySensitivity({ ...neutralLosses, outage: loss }, []),
      ).toBeUndefined();
      expect(
        energySensitivity(neutralLosses, [{ id: "extra", name: "修正", loss }]),
      ).toBeUndefined();
    },
  );

  it("converts saved retention percentages and rejects unnamed custom losses", () => {
    const saved = { outage: "95.89", air_density: "97" };
    expect(convertLegacyEnergyLosses(saved)).toEqual({ outage: "4.11" });
    expect(convertLegacyAirDensity(saved)).toEqual([
      { id: "legacy-air-density", name: "空气密度修正", loss: "3" },
    ]);
    expect(
      energySensitivity(neutralLosses, [{ id: "extra", name: " ", loss: "1" }]),
    ).toBeUndefined();
  });
});
