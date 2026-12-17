import { expect, it } from "vitest";
import { mapImportQueue, sourceKindFromFilename } from "./batchImport";
it.each([
  ["0-原始数据-001156.txt", "raw"],
  ["2-删除标记-001156_原始数据.txt", "qc"],
  ["derived_extrapolation.txt", "result"],
  ["3_E106.50_N27.75_T20261019105602.csv", "reference"],
  ["质控_外推.txt", ""],
  ["unknown.dat", ""],
])("preselects %s without guessing ambiguous files", (name, expected) =>
  expect(sourceKindFromFilename(name)).toBe(expected),
);

it("bounds in-flight files and preserves input order on out-of-order completion", async () => {
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started: number[] = [];
  const pending = mapImportQueue([1, 2, 3], async (n) => {
    started.push(n);
    if (n === 1) await first;
    if (n === 3) release();
    return n * 10;
  });
  expect(started).toEqual([1, 2]);
  expect(await pending).toEqual([10, 20, 30]);
  expect(started).toEqual([1, 2, 3]);
});
