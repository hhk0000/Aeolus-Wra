import { expect, it, vi } from "vitest";
import { importDocuments } from "./importDocuments";

const files = {
  kmz: new File([], "map.kmz"),
  energy: new File([], "new.csv"),
  source: new File([], "wind.txt"),
  thunderstorm: new File([], "storm.txt"),
};

it("同批 KMZ 随新发电量表处理，测风主文件先于补充文件", async () => {
  const upload = vi.fn(async () => true as const);
  const alone = vi.fn();
  const done = vi.fn();
  expect(await importDocuments((k) => files[k], upload, alone, done)).toBe(
    true,
  );
  expect(upload.mock.calls).toEqual([
    [files.source, "source", undefined],
    [files.thunderstorm, "thunderstorm", undefined],
    [files.energy, "energy", files.kmz],
  ]);
  expect(alone).not.toHaveBeenCalled();
  expect(done.mock.calls).toEqual([["source"], ["thunderstorm"], ["energy"]]);
});
it("导入出错时仅移除已成功文件", async () => {
  const done = vi.fn();
  expect(
    await importDocuments(
      (k) => files[k],
      async (_, kind) => (kind === "source" ? true : undefined),
      vi.fn(),
      done,
    ),
  ).toBe(false);
  expect(done.mock.calls).toEqual([["source"]]);
});
it("单独上传 KMZ 使用当前方案", async () => {
  const alone = vi.fn(async () => true as const);
  expect(
    await importDocuments(
      (k) => (k === "kmz" ? files.kmz : undefined),
      vi.fn(),
      alone,
      vi.fn(),
    ),
  ).toBe(true);
  expect(alone).toHaveBeenCalledWith(files.kmz);
});
