import { Fragment } from "react";
import {
  energyCases,
  energySensitivityRange,
  formatEnergyPercent,
  lossValue,
  standardEnergyLosses,
  type CustomEnergyLoss,
} from "./energySensitivity";

export default function EnergySensitivityTable({
  losses,
  custom,
  totals,
  onChange,
  onChangeCustom,
}: {
  losses: Record<string, string>;
  custom: CustomEnergyLoss[];
  totals?: number[];
  onChange: (losses: Record<string, string>) => void;
  onChangeCustom: (custom: CustomEnergyLoss[]) => void;
}) {
  function updateCustom(id: string, values: Partial<CustomEnergyLoss>) {
    onChangeCustom(
      custom.map((item) => (item.id === id ? { ...item, ...values } : item)),
    );
  }

  const rows = [
    ...standardEnergyLosses.map((item) => ({
      id: item.key,
      name: item.label,
      loss: losses[item.key] ?? item.loss,
      editable: false,
    })),
    ...custom.map((item) => ({ ...item, editable: true })),
  ];

  const maxLoss = Math.max(5, ...rows.map((row) => lossValue(row.loss) ?? 0));

  return (
    <section
      className="ww-assessment-rows ww-sensitivity-section"
      aria-labelledby="energy-sensitivity-title"
    >
      <div className="ww-sensitivity-head">
        <div>
          <h3 id="energy-sensitivity-title">发电量敏感性分析</h3>
          <p className="ww-inline-note">
            调整各项平均损失值（%），最大/最小损失与综合折减系数实时联算。
          </p>
        </div>
        <button
          className="ww-button"
          type="button"
          onClick={() =>
            onChangeCustom([
              ...custom,
              { id: crypto.randomUUID(), name: "", loss: "" },
            ])
          }
        >
          ＋ 添加自定义折减项
        </button>
      </div>

      <div className="ww-sensitivity-kpis" aria-label="敏感性分析核心结论">
        <div className="ww-sens-kpi is-primary">
          <span>综合折减系数（平均损失）</span>
          <strong>{totals ? formatEnergyPercent(totals[0]) : "—"}</strong>
        </div>
        <div className="ww-sens-kpi">
          <span>最保守 ～ 最乐观区间</span>
          <strong>
            {totals
              ? `${formatEnergyPercent(totals[1])} ~ ${formatEnergyPercent(totals[2])}`
              : "—"}
          </strong>
        </div>
        <div className="ww-sens-kpi is-range">
          <span>不确定因素影响范围</span>
          <strong>{totals ? energySensitivityRange(totals) : "—"}</strong>
        </div>
      </div>

      <div className="ww-reduction-table-wrap ww-sensitivity-table-wrap">
        <table className="ww-result-table ww-reduction-table ww-sensitivity-table">
          <thead>
            <tr>
              <th scope="col" rowSpan={2}>
                不确定因素
              </th>
              {energyCases.map(({ label }, index) => (
                <th
                  key={label}
                  scope="colgroup"
                  colSpan={2}
                  className={
                    index === 0
                      ? "ww-sens-col-avg"
                      : index === 1
                        ? "ww-sens-col-max"
                        : "ww-sens-col-min"
                  }
                >
                  {label}
                </th>
              ))}
            </tr>
            <tr>
              {energyCases.map(({ label }, index) => {
                const cls =
                  index === 0
                    ? "ww-sens-col-avg"
                    : index === 1
                      ? "ww-sens-col-max"
                      : "ww-sens-col-min";
                return (
                  <Fragment key={label}>
                    <th scope="col" className={cls}>
                      损失值（%）
                    </th>
                    <th scope="col" className={cls}>
                      能量累计（%）
                    </th>
                  </Fragment>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, name, loss, editable }) => {
              const average = lossValue(loss);
              const barPct =
                average !== undefined
                  ? Math.min(100, Math.max(0, (average / maxLoss) * 100))
                  : 0;
              return (
                <tr key={id}>
                  <th scope="row">
                    {editable ? (
                      <div className="ww-custom-loss">
                        <input
                          type="text"
                          aria-label="自定义折减项名称"
                          placeholder="输入名称"
                          maxLength={80}
                          value={name}
                          onChange={(event) =>
                            updateCustom(id, { name: event.target.value })
                          }
                        />
                        <button
                          className="ww-button"
                          type="button"
                          aria-label={"删除自定义折减项 " + (name || "未命名")}
                          onClick={() =>
                            onChangeCustom(
                              custom.filter((item) => item.id !== id),
                            )
                          }
                        >
                          删除
                        </button>
                      </div>
                    ) : (
                      <div className="ww-sens-factor">
                        <span>{name}</span>
                        <span className="ww-loss-track" aria-hidden="true">
                          <i style={{ width: `${barPct}%` }} />
                        </span>
                      </div>
                    )}
                  </th>
                  <td className="ww-sens-col-avg">
                    <span className="ww-sens-input">
                      <input
                        type="number"
                        min="0"
                        max="99.99"
                        step="0.01"
                        aria-label={(name || "自定义折减项") + "平均损失值"}
                        aria-invalid={average === undefined || undefined}
                        value={loss}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (editable) updateCustom(id, { loss: value });
                          else onChange({ ...losses, [id]: value });
                        }}
                      />
                      <span aria-hidden="true">%</span>
                    </span>
                  </td>
                  <td className="ww-sens-col-avg">
                    {average === undefined
                      ? "—"
                      : formatEnergyPercent(100 - average)}
                  </td>
                  {energyCases.slice(1).map(({ label, change }, idx) => {
                    const cls =
                      idx === 0 ? "ww-sens-col-max" : "ww-sens-col-min";
                    return (
                      <Fragment key={label}>
                        <td className={cls}>
                          {average === undefined
                            ? "—"
                            : formatEnergyPercent(average + change)}
                        </td>
                        <td className={cls}>
                          {average === undefined
                            ? "—"
                            : formatEnergyPercent(100 - (average + change))}
                        </td>
                      </Fragment>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="ww-reduction-total">
              <th scope="row">发电量占理论电量（%）</th>
              <td colSpan={2} className="ww-sens-col-avg">
                {totals ? formatEnergyPercent(totals[0]) : "—"}
              </td>
              <td colSpan={2} className="ww-sens-col-max">
                {totals ? formatEnergyPercent(totals[1]) : "—"}
              </td>
              <td colSpan={2} className="ww-sens-col-min">
                {totals ? formatEnergyPercent(totals[2]) : "—"}
              </td>
            </tr>
            <tr className="ww-reduction-total">
              <th scope="row">不确定因素影响能量损失的范围</th>
              <td colSpan={6}>
                {totals ? energySensitivityRange(totals) : "—"}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {!totals && (
        <p className="ww-inline-note ww-inline-warn" role="status">
          请填写折减项名称，平均损失值须大于或等于 0 且小于 100%。
        </p>
      )}
    </section>
  );
}
