export function display(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "number")
    return Number.isInteger(value)
      ? String(value)
      : Math.abs(value) < 0.0001 && value !== 0
        ? value.toExponential(3)
        : value.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
export const numeric = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

export function regressionEquation(row: Record<string, unknown>) {
  if (!numeric(row.slope) || !numeric(row.intercept)) return "—";
  return `y = ${display(row.slope)}x ${row.intercept < 0 ? "−" : "+"} ${display(Math.abs(row.intercept))}`;
}
