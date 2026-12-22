import { projectPath } from "./engineeringFlow";
import type { WorkspaceState, SourceFile } from "./model";
import type { Dataset } from "./api";

export type Quantity = "speed" | "direction";
export type Choice = { fileId?: string; speed?: string; direction?: string };
export const quantities: Quantity[] = ["speed", "direction"];
export function channels(dataset: Dataset | undefined, quantity: Quantity) {
  return (dataset?.channels ?? [])
    .filter((c) => c.quantity === quantity && c.statistic === "mean")
    .sort((a, b) => b.height - a.height);
}
function overlaps(a: SourceFile, b: SourceFile) {
  return (
    Date.parse(a.dataset!.start) < Date.parse(b.dataset!.end_exclusive) &&
    Date.parse(b.dataset!.start) < Date.parse(a.dataset!.end_exclusive)
  );
}
export function concurrentSources(state: WorkspaceState, a: Choice, b: Choice) {
  const { compare, virtual } = projectPath(state);
  const parsed = state.files.filter(
    (f) => f.dataset && quantities.some((q) => channels(f.dataset, q).length),
  );
  const first = parsed.filter(
    (f) =>
      f.towerId &&
      f.kind !== "reference" &&
      (compare || f.towerId === state.activeTowerId) &&
      (!virtual || f.kind === "result"),
  );
  const rank = (f: SourceFile) =>
    ["reference", "qc", "raw", "result"].indexOf(f.kind);
  const left =
    first.find((f) => f.id === a.fileId) ??
    first
      .filter((f) => f.towerId === state.activeTowerId)
      .sort((x, y) => rank(x) - rank(y))[0] ??
    first[0];
  const second = left
    ? (compare
        ? first.filter((f) => f.towerId !== left.towerId)
        : [...parsed.filter((f) => f.kind === "reference"), ...first]
      ).sort((x, y) => {
        const score = (f: SourceFile) =>
          (overlaps(left, f) ? 0 : 20) +
          (left.dataset!.id === f.dataset!.id ? 10 : 0) +
          rank(f);
        return score(x) - score(y);
      })
    : [];
  const right = second.find((f) => f.id === b.fileId) ?? second[0];
  const common = quantities.flatMap((q) => {
    const x = channels(left?.dataset, q),
      y = channels(right?.dataset, q);
    const height = x.find((c) => y.some((d) => c.height === d.height))?.height;
    const id = (
      list: typeof x,
      preferred: string | undefined,
      h: number | undefined,
    ) =>
      preferred === "" || list.some((c) => c.id === preferred)
        ? preferred!
        : ((list.find((c) => c.height === h) ?? list[0])?.id ?? "");
    const ax = id(x, a[q], height);
    const by = id(
      y.filter((c) => left?.dataset?.id !== right?.dataset?.id || c.id !== ax),
      b[q],
      x.find((c) => c.id === ax)?.height,
    );
    return [[q, { a: ax, b: by }] as const];
  });
  const chosen = Object.fromEntries(common) as Record<
    Quantity,
    { a: string; b: string }
  >;
  return { first, second, left, right, chosen, compare };
}
