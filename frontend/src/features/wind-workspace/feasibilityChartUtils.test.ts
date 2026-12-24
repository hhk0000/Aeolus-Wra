import { describe, expect, it } from "vitest";
import {
  buildFeasibilityKpis,
  buildFeasibilityMatrix,
  classifyIecTurbulence,
  computeTightDensityRange,
  computeZeroBasedRange,
  matrixToCsv,
} from "./feasibilityChartUtils";

describe("feasibilityChartUtils", () => {
  it("computes tight nice bounds for air density so curves are not flattened", () => {
    const range = computeTightDensityRange([
      1.088, 1.079, 1.052, 1.024, 1.018, 1.002, 0.985, 0.991, 1.012, 1.045,
      1.064, 1.089,
    ]);
    expect(range.lower).toBeGreaterThanOrEqual(0.9);
    expect(range.lower).toBeLessThan(0.985);
    expect(range.upper).toBeGreaterThan(1.089);
    expect(range.upper - range.lower).toBeLessThanOrEqual(0.3);
  });

  it("builds KPI strip and horizontal matrix for monthly wind speed & power density", () => {
    const rows = [
      { period: 1, mean_speed: 6.1, power_density: 210.4 },
      { period: 2, mean_speed: 7.4, power_density: 320.8 },
      { period: 3, mean_speed: 5.2, power_density: 140.2 },
    ];
    const kpis = buildFeasibilityKpis("monthly", rows);
    expect(kpis).toHaveLength(4);
    expect(kpis[0].value).toBe("6.23");
    expect(kpis[2].value).toBe("2 月");
    expect(kpis[3].value).toBe("3 月");

    const matrix = buildFeasibilityMatrix("monthly", rows)!;
    expect(matrix.dataCount).toBe(3);
    expect(matrix.columns.map((c) => c.label)).toEqual([
      "1月",
      "2月",
      "3月",
      "全年平均",
    ]);
    expect(matrix.rows[0].values).toEqual(["6.10", "7.40", "5.20", "6.23"]);

    const csv = matrixToCsv(matrix);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("月份,1月,2月,3月,全年平均");
  });

  it("builds Weibull KPIs and deviation row in horizontal matrix", () => {
    const rows = [
      { bin: 3, frequency: 12.5, fitted_frequency: 12.1 },
      { bin: 4, frequency: 15.0, fitted_frequency: 15.4 },
    ];
    const kpis = buildFeasibilityKpis("weibull", rows, {
      k: 2.185,
      c: 7.245,
      positive_count: 8760,
      zero_fraction: 0.0042,
    });
    expect(kpis.map((item) => item.value)).toEqual([
      "2.185",
      "7.245",
      "8,760",
      "0.42%",
    ]);
    const matrix = buildFeasibilityMatrix("weibull", rows)!;
    expect(matrix.rows[2].label).toBe("拟合偏差");
    expect(matrix.rows[2].values).toEqual(["+0.40%", "-0.40%"]);
  });

  it("computes clean zero-based ticks for density, annual speed, and wind profile", () => {
    const densityAxis = computeZeroBasedRange([1.0818, 0.9975], 4, 1.08);
    expect(densityAxis.lower).toBe(0);
    expect(densityAxis.upper).toBe(1.2);
    expect(densityAxis.ticks).toEqual([0, 0.3, 0.6, 0.9, 1.2]);

    const annualAxis = computeZeroBasedRange([3.51, 3.238], 4, 1.1);
    expect(annualAxis.lower).toBe(0);
    expect(annualAxis.upper).toBe(4);
    expect(annualAxis.ticks).toEqual([0, 1, 2, 3, 4]);
  });

  it("builds KPIs and horizontal matrices for turbulence and air density", () => {
    expect(classifyIecTurbulence(0.116)).toContain("IEC C");
    expect(classifyIecTurbulence(0.135)).toContain("IEC B");
    expect(classifyIecTurbulence(0.155)).toContain("IEC A");

    const tiRows = [
      { bin: 14, representative: 0.12, mean: 0.09, std: 0.02, count: 100 },
      {
        bin: 15,
        representative: 0.116,
        mean: 0.088,
        std: 0.019,
        count: 428,
        sufficient_samples: true,
      },
    ];
    const tiKpis = buildFeasibilityKpis("turbulence", tiRows);
    expect(tiKpis[0].value).toBe("0.116");
    expect(tiKpis[1].value).toContain("IEC C");
    const tiMatrix = buildFeasibilityMatrix("turbulence", tiRows)!;
    expect(tiMatrix.columns[1].isKey).toBe(true);
    expect(tiMatrix.rows.map((r) => r.label)).toContain("TI 标准差");
  });
});
