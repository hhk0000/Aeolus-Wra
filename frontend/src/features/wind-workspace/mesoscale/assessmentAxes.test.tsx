import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { Plot } from "../InteractiveResultView";
import { alignedWindAxes } from "../chartTheme";

it.each([
  [4.96, 117],
  [3.68, 55],
  [0, 0],
  [8.5, 490],
  [12, 1380],
])(
  "uses paired integer ticks with headroom at %s m/s and %s W/m²",
  (mean_speed, power_density) => {
    const axes = alignedWindAxes([{ mean_speed, power_density }]);
    for (const key of ["mean_speed", "power_density"] as const) {
      const step = axes[key] / axes.count;
      expect(Number.isInteger(step)).toBe(true);
      expect(axes[key]).toBeGreaterThan(
        key === "mean_speed" ? mean_speed : power_density,
      );
    }
  },
);
it("aligns both screen axes while retaining the original noncompact plot", () => {
  const rows = [{ period: 1, mean_speed: 4.96, power_density: 117 }];
  const render = (compactLayout: boolean) =>
    renderToStaticMarkup(
      <Plot
        title="月变化图"
        outputId="monthly"
        fields={["mean_speed", "power_density"]}
        rows={rows}
        compactLayout={compactLayout}
      />,
    );
  const html = render(true);
  const ticks = (key: string) => [
    ...html.matchAll(
      new RegExp(
        'data-axis-tick="' +
          key +
          '"><line[^>]+y1="([^"]+)"[^>]*></line><text[^>]*>([0-9]+)</text>',
        "g",
      ),
    ),
  ];
  const left = ticks("mean_speed"),
    right = ticks("power_density");
  expect(left.map((m) => Number(m[2]))).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(right.map((m) => Number(m[2]))).toEqual([
    0, 25, 50, 75, 100, 125, 150,
  ]);
  expect(left.map((m) => m[1])).toEqual(right.map((m) => m[1]));
  expect(html).not.toContain("<figcaption");
  expect(render(false)).toContain("<figcaption");
});
