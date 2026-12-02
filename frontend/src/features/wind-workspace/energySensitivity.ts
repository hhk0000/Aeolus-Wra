export const standardEnergyLosses = [
  { key: "outage", label: "外界影响停机", loss: "4.11" },
  { key: "availability", label: "风机利用率", loss: "4" },
  { key: "power_curve", label: "功率曲线修正", loss: "4" },
  { key: "blade", label: "叶片污染影响", loss: "2" },
  { key: "turbulence", label: "控制和湍流强度的影响", loss: "3" },
  { key: "electrical", label: "风电场内能量损耗", loss: "3" },
  { key: "wake", label: "尾流折减修正", loss: "0" },
  { key: "neighbor", label: "周边风场", loss: "3" },
  { key: "other", label: "其他因素", loss: "3" },
  { key: "uncertainty", label: "风资源不确定性折减", loss: "2" },
];

export type CustomEnergyLoss = { id: string; name: string; loss: string };

export const energyCases = [
  { label: "平均损失", change: 0 },
  { label: "最大损失", change: 1 },
  { label: "最小损失", change: -1 },
];

export function lossValue(raw: string) {
  const value = Number(raw);
  return raw.trim() && Number.isFinite(value) && value >= 0 && value < 100
    ? value
    : undefined;
}

export function energySensitivity(
  losses: Record<string, string> | undefined,
  custom: CustomEnergyLoss[],
) {
  const standard = standardEnergyLosses.map((item) => ({
    name: item.label,
    loss: lossValue(losses?.[item.key] ?? item.loss),
  }));
  const customValues = custom.map((item) => ({
    name: item.name.trim(),
    loss: lossValue(item.loss),
  }));
  const values = [...standard, ...customValues];
  if (values.some(({ name, loss }) => !name || loss === undefined)) return;
  const totals = energyCases.map(
    ({ change }) =>
      100 *
      values.reduce(
        (product, { loss }) => product * ((100 - (loss! + change)) / 100),
        1,
      ),
  );
  if (!totals[0]) return;
  return { standard, custom: customValues, totals };
}

export function formatEnergyPercent(value: number) {
  return value.toFixed(2) + "%";
}

export function energySensitivityRange(totals: number[]) {
  return totals
    .slice(1)
    .map((total) => formatEnergyPercent((total / totals[0] - 1) * 100))
    .join(" ~ ");
}

function legacyLoss(retention: string) {
  return retention.trim()
    ? String(Number((100 - Number(retention)).toFixed(8)))
    : "";
}

export function convertLegacyEnergyLosses(reductions?: Record<string, string>) {
  return Object.fromEntries(
    standardEnergyLosses.flatMap(({ key }) =>
      reductions?.[key] !== undefined
        ? [[key, legacyLoss(reductions[key])]]
        : [],
    ),
  );
}

export function convertLegacyAirDensity(reductions?: Record<string, string>) {
  const retention = reductions?.air_density;
  return retention !== undefined && Number(retention) !== 100
    ? [
        {
          id: "legacy-air-density",
          name: "空气密度修正",
          loss: legacyLoss(retention),
        },
      ]
    : [];
}
