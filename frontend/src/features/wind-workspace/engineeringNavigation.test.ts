import { expect, it } from "vitest";
import {
  engineeringNavigation,
  engineeringStatus,
} from "./engineeringNavigation";
import { analysisKey } from "./engineeringFlow";
import { createWorkspace, type SourceFile } from "./model";

it("uses the selected tower's inputs and keeps optional steps accessible", () => {
  const s = createWorkspace();
  s.files = [
    {
      id: "f",
      kind: "result",
      towerId: s.activeTowerId,
      dataset: { id: "set" },
    } as SourceFile,
  ];
  expect(engineeringNavigation(s).next?.id).toBe("period");
  s.activeTab = "long-term";
  expect(engineeringNavigation(s).previous?.id).toBe("period");
  expect(engineeringNavigation(s).next?.id).toBe("hub");
  s.activeTab = "extreme";
  expect(engineeringNavigation(s).previous?.id).toBe("hub");
  expect(engineeringNavigation(s).next).toBeUndefined();
  s.towers.push({ ...s.towers[0], id: "other" });
  s.activeTowerId = "other";
  expect(engineeringStatus(s).data).toBe("待导入");
  expect(engineeringStatus(s).hub).toBe("缺结果数据");
});

it("distinguishes stale calculations from fresh hub statistics", () => {
  const s = createWorkspace();
  const id = s.activeTowerId;
  s.towers[0].hubHeight = "120";
  s.files = [
    {
      id: "f",
      kind: "result",
      towerId: id,
      dataset: { id: "set" },
    } as SourceFile,
  ];
  s.analysisRuns[id] = {
    id: "a",
    outputs: {
      monthly: { status: "ready", summary: { channels: [{ height: 120 }] } },
    },
  } as unknown as (typeof s.analysisRuns)[string];
  s.analysisKeys = { [id]: analysisKey(s) };
  expect(engineeringStatus(s).hub).toBe("已有月统计");
  s.towers[0].hubHeight = "130";
  expect(engineeringStatus(s).period).toBe("需重算");
  expect(engineeringStatus(s).hub).toBe("需重算");
  s.analysisKeys[id] = analysisKey(s);
  expect(engineeringStatus(s).hub).toBe("需核对");
});

it("retains station input and recovers when a conditional step disappears", () => {
  const s = createWorkspace();
  s.activeTab = "correlation";
  s.scenario = "virtual";
  expect(engineeringNavigation(s).current.id).toBe("period");
  s.useStation = true;
  expect(engineeringStatus(s)["long-term"]).toBe("待填写");
  s.stationBasis = "已有依据";
  expect(engineeringStatus(s)["long-term"]).toBe("已填写");
});
