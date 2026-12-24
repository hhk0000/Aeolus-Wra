import { describe, expect, it } from "vitest";
import {
  type Assessment,
  applyAssessmentChange,
  DATA,
  ENERGY,
  WIND,
  aggregateQuarterRoseRows,
  assessmentChartGroups,
  shiftAnniversaryDate,
  sourceExclusiveEndDate,
  tabs,
  validateCustomPeriodDraft,
  windSubTabs,
  type Source,
} from "./assessmentModel";

const sampleSource: Source = {
  id: "s1",
  name: "era5.txt",
  height: 100,
  first: "2006-11-02T00:00:00",
  last: "2026-11-01T23:00:00",
  interval_minutes: 60,
  coordinates: {},
};

describe("mesoscale assessment navigation and custom period helpers", () => {
  it("exposes three primary tabs and two wind sub-tabs", () => {
    expect(tabs).toEqual(["数据资料", "风资源分析", "发电量分析"]);
    expect([DATA, WIND, ENERGY]).toEqual([0, 1, 2]);
    expect(windSubTabs).toEqual([
      ["long-term", "2.1 长期分析"],
      ["representative", "2.2 代表年分析"],
    ]);
  });

  it("shifts rolling anniversary dates and preserves Feb 29 leap years", () => {
    expect(shiftAnniversaryDate("2008-11-02", 12)).toBe("2020-11-02");
    expect(shiftAnniversaryDate("2020-02-29", 1)).toBe("2021-02-28");
    expect(shiftAnniversaryDate("2020-02-29", 4)).toBe("2024-02-29");
  });

  it("computes exclusive end date from last sample and interval", () => {
    expect(sourceExclusiveEndDate(sampleSource)).toBe("2026-11-02");
  });

  it("validates custom rolling anniversary periods and suggests aligned end dates", () => {
    expect(
      validateCustomPeriodDraft("2008-11-02", "2020-11-02", sampleSource),
    ).toEqual({ valid: true, years: 12 });

    const nonAnniv = validateCustomPeriodDraft(
      "2008-11-02",
      "2020-06-01",
      sampleSource,
    );
    expect(nonAnniv.valid).toBe(false);
    expect(nonAnniv.suggestedEnd).toBe("2020-11-02");

    const tooShort = validateCustomPeriodDraft(
      "2008-11-02",
      "2009-04-01",
      sampleSource,
    );
    expect(tooShort.valid).toBe(false);
    expect(tooShort.suggestedEnd).toBe("2009-11-02");

    const reversed = validateCustomPeriodDraft(
      "2020-11-02",
      "2008-11-02",
      sampleSource,
    );
    expect(reversed.valid).toBe(false);

    const outOfRange = validateCustomPeriodDraft(
      "2005-11-02",
      "2015-11-02",
      sampleSource,
    );
    expect(outOfRange.valid).toBe(false);
    expect(outOfRange.error).toContain("超出资料可用范围");

    const wideSource: Source = {
      ...sampleSource,
      first: "2000-01-01T00:00:00",
      last: "2025-12-31T23:00:00",
    };
    const over20 = validateCustomPeriodDraft(
      "2000-01-01",
      "2022-01-01",
      wideSource,
    );
    expect(over20.valid).toBe(false);
    expect(over20.suggestedEnd).toBe("2020-01-01");
  });

  it("merges mesoscale chart directory into five aligned groups and aggregates quarterly roses", () => {
    expect(assessmentChartGroups.map((g) => g.title)).toEqual([
      "风速和风能变化",
      "风速与风能频率",
      "威布尔分布",
      "风向与风能频率",
      "五十年最大风速",
    ]);

    const monthly = [
      [
        { label: "N", degrees: 0, frequency: 10 },
        { label: "S", degrees: 180, frequency: 20 },
      ],
      [
        { label: "N", degrees: 0, frequency: 20 },
        { label: "S", degrees: 180, frequency: 40 },
      ],
      [], // missing 3rd month should be skipped without diluting
    ];
    const q1 = aggregateQuarterRoseRows(monthly, 0, "frequency");
    expect(q1).toEqual([
      { label: "N", degrees: 0, frequency: 15 },
      { label: "S", degrees: 180, frequency: 30 },
    ]);
    expect(aggregateQuarterRoseRows(monthly, 1, "frequency")).toEqual([]);
  });
});

it("换表、清空与同批更新曲线均清除过期关联和两项确认", () => {
  const current = {
    energy: { id: "old", name: "old" },
    curveEnergyId: "old",
    curves: [{ id: "a", binding: 1, confirmed: true, sizeConfirmed: true }],
  } as Assessment;
  for (const energy of [{ id: "new", name: "new" }, undefined]) {
    const next = applyAssessmentChange(current, { energy });
    expect(next.curveEnergyId).toBe(energy?.id);
    expect(next.curves?.[0]).toMatchObject({
      binding: undefined,
      confirmed: false,
      sizeConfirmed: false,
    });
  }
  const next = applyAssessmentChange(current, {
    energySettings: undefined,
    curves: [{ ...current.curves![0], id: "b" }],
  });
  expect(next.curveEnergyId).toBe("old");
  expect(next.curves?.[0]).toMatchObject({
    id: "b",
    binding: undefined,
    confirmed: false,
    sizeConfirmed: false,
  });
});
