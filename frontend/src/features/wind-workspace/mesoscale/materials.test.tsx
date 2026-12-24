import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import Panel from "./AssessmentDataPanel";
import type { ComponentProps } from "react";

it("资料按固定顺序展示，混排曲线独立成行，无整组确认框", () => {
  const props = {
    state: {
      curves: ["A", "B"].map((id) => ({
        id,
        name: id + ".wtg",
        model: id,
        rho: 1.225,
        cp: 0.4,
        notices: [],
      })),
      energy: { name: "energy.xlsx", models: [] },
    },
    source: { name: "wind.txt", first: "2020", last: "2021" },
    hubDensityPreview: 1.117,
  } as unknown as ComponentProps<typeof Panel>;
  const html = renderToStaticMarkup(<Panel {...props} />);
  const names = ["wind.txt", "机位分组", "A.wtg", "B.wtg", "energy.xlsx"];
  const order = names.map((n) => html.indexOf(n));
  expect(order.every((x, i) => x >= 0 && (!i || x > order[i - 1]))).toBe(true);
  expect(html).not.toContain('type="checkbox"');
  expect(html.match(/type="file"/g)).toHaveLength(1);
  expect(html).toContain("仅在报告展示");
  expect(html).toContain("1.117");
});
