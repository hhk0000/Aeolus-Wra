import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import AssessmentRoseComparison from "./AssessmentRoseComparison";
import type { Result } from "./assessmentModel";

function preview(withMonths: boolean) {
  const rows = [
    { label: "N", degrees: 0, frequency: 14.2, energy_frequency: 21.05 },
    { label: "S", degrees: 180, frequency: 10, energy_frequency: 8 },
  ];
  const result = {
    charts: ["风向频率玫瑰图", "风能频率玫瑰图"].map((title) => ({
      title,
      rows,
    })),
    monthly_roses: withMonths
      ? {
          frequency: Array(12).fill(rows),
          energy_frequency: Array(12).fill(rows),
        }
      : undefined,
  } as unknown as Result;
  return renderToStaticMarkup(
    <AssessmentRoseComparison result={result} heightMeters={100} />,
  );
}
it("shows the annual pair with a shared scale and matrix without stacking period charts", () => {
  const html = preview(true);
  expect(html.match(/<svg/g)).toHaveLength(2);
  expect(html).toContain("统一刻度 0–25%");
  expect(html).toContain("21.05%");
  expect(html).toContain("14.20%");
  expect(html).not.toContain("<select");
  expect(html).not.toContain("专注模式");
  expect(html).not.toContain("ww-assessment-meta");
});
it("keeps annual readings available when the source lacks monthly roses", () => {
  const html = preview(false);
  expect(html.match(/disabled=""/g)).toHaveLength(2);
  expect(html).toContain("全年扇区统计表");
});
