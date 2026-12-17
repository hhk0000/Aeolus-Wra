import { expect, it } from "vitest";
import { sourceKindFromFilename } from "./batchImport";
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
