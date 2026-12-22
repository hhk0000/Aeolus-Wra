import { expect, it } from "vitest";
import { engineeringGroups, suggestPairs } from "./engineeringFlow";
import { createWorkspace, type SourceFile } from "./model";
import { applySourceDefaults } from "./autoSetup";
function file(
  id: string,
  towerId: string | null,
  heights: number[],
  start = "2024-01-01T00:00:00Z",
) {
  return {
    id,
    towerId,
    kind: towerId ? "qc" : "reference",
    file: { name: id },
    preview: "Mast ID: T99",
    dataset: {
      start,
      end_exclusive: "2025-01-01T00:00:00Z",
      options: { timezone: "UTC", interval_minutes: 10 },
      channels: heights.map((height) => ({
        height,
        arm: "",
        quantity: "speed",
        statistic: "mean",
      })),
    },
  } as SourceFile;
}
it("offers optional single-mast comparison and guides distinct measured towers", () => {
  const state = createWorkspace();
  const steps = () =>
    engineeringGroups(state).flatMap((g) => g.steps.map((s) => s.id));
  state.files = [
    file("a", state.activeTowerId, [100, 80]),
    file("ref", null, [120, 80]),
  ];
  expect(steps()).toContain("concurrent");
  expect(guidedSteps(state)).not.toContain("concurrent");
  expect(suggestPairs(state, "reference")).toMatchObject([
    { x: "80", y: "80" },
  ]);
  expect(suggestPairs(state, "same-tower")).toMatchObject([{ x: "100,80" }]);
  state.files.push(file("b", "tower-2", [80]));
  expect(steps()).toContain("concurrent");
  expect(suggestPairs(state, "cross-tower")).toHaveLength(1);
});
it("omits disjoint and touching time ranges", () => {
  const state = createWorkspace();
  const b = file("b", null, [80], "2025-01-01T00:00:00Z");
  b.dataset!.end_exclusive = "2026-01-01T00:00:00Z";
  state.files = [file("a", state.activeTowerId, [100]), b];
  expect(suggestPairs(state, "reference")).toEqual([]);
});
it("retains an explicit manual name even if it resembles the default", () => {
  const state = createWorkspace(),
    id = state.activeTowerId;
  state.towers[0].name = "测风塔 05";
  state.towerOverrides = { [id]: { name: true } };
  const updated = applySourceDefaults(state, file("a", id, [100]));
  expect(updated.towers[0].name).toBe("测风塔 05");
  expect(updated.autoValues?.[id].name).toBe("T99");
});

import { guidedSteps, analysisKey } from "./engineeringFlow";
it("routes processed data directly through confirmation and statistics", () => {
  const state = createWorkspace();
  state.files = [
    { ...file("processed", state.activeTowerId, [115]), kind: "result" },
  ];
  expect(guidedSteps(state)).toEqual(["data", "period", "hub"]);
  state.files.push(file("era", null, [100]));
  expect(guidedSteps(state)).toContain("long-term");
  state.workflowByTower = { [state.activeTowerId]: "full" };
  expect(guidedSteps(state)).toContain("correlation");
  const key = analysisKey(state);
  state.towers[0].hubHeight = "110";
  expect(analysisKey(state)).not.toBe(key);
});

import { projectPath } from "./engineeringFlow";
it("selects independent site and reference chapters", () => {
  for (const scenario of ["single", "multi", "virtual"] as const)
    for (const useStation of [false, true]) {
      const state = { ...createWorkspace(), scenario, useStation };
      const path = projectPath(state);
      expect(path.site.split(" ")[0]).toBe(
        { single: "2.5", multi: "2.6", virtual: "2.7" }[scenario],
      );
      expect(path.hub.split(" ")[0]).toBe(
        { single: "2.9", multi: "2.10", virtual: "2.11" }[scenario],
      );
      expect(path.correction.startsWith(useStation ? "2.8.1" : "2.8.2")).toBe(
        true,
      );
      expect(guidedSteps(state).includes("concurrent")).toBe(
        scenario === "multi",
      );
      if (scenario === "virtual") {
        expect(guidedSteps(state)).not.toContain("quality");
        state.towers.push({ ...state.towers[0], id: "second" });
        expect(guidedSteps(state)).toContain("concurrent");
      }
    }
});

import { activateTower, initializeDefaults } from "./autoSetup";
it("retains overridden virtual hub height across point switches and reinitialization", () => {
  const state = createWorkspace();
  state.scenario = "virtual";
  const id = state.activeTowerId;
  state.towers[0].hubHeight = "115";
  state.towerOverrides = { [id]: { hubHeight: true } };
  state.towers.push({ ...state.towers[0], id: "other", hubHeight: "" });
  state.files = [{ ...file("virtual", id, [120]), kind: "result" }];
  const restored = initializeDefaults(
    activateTower(activateTower(state, "other"), id),
  );
  expect(restored.scenario).toBe("virtual");
  expect(restored.towers.map((t) => t.hubHeight)).toEqual(["115", ""]);
});
