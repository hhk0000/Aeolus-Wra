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

  return (
    <section
      className="ww-assessment-rows ww-sensitivity-section"
      aria-labelledby="energy-sensitivity-title"
    >
      <h3 id="energy-sensitivity-title">发电量敏感性分析</h3>
      <div className="ww-reduction-table-wrap">
        <table className="ww-result-table ww-reduction-table">
          <thead>
            <tr>
              <th scope="col">项目</th>
              {energyCases.map(({ label }) => (
                <th key={label} scope="colgroup" colSpan={2}>
                  {label}
                </th>
              ))}
            </tr>
            <tr>
              <th scope="col">不确定因素</th>
              {energyCases.map(({ label }) => (
                <Fragment key={label}>
                  <th scope="col">损失值（%）</th>
                  <th scope="col">能量累计（%）</th>
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, name, loss, editable }) => {
              const average = lossValue(loss);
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
                      name
                    )}
                  </th>
                  <td>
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
                  </td>
                  <td>
                    {average === undefined
                      ? "—"
                      : formatEnergyPercent(100 - average)}
                  </td>
                  {energyCases.slice(1).map(({ label, change }) => (
                    <Fragment key={label}>
                      <td>
                        {average === undefined
                          ? "—"
                          : formatEnergyPercent(average + change)}
                      </td>
                      <td>
                        {average === undefined
                          ? "—"
                          : formatEnergyPercent(100 - (average + change))}
                      </td>
                    </Fragment>
                  ))}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="ww-reduction-total">
              <th scope="row" colSpan={2}>
                发电量占理论电量（%）
              </th>
              <td>{totals ? formatEnergyPercent(totals[0]) : "—"}</td>
              <td colSpan={2}>
                {totals ? formatEnergyPercent(totals[1]) : "—"}
              </td>
              <td colSpan={2}>
                {totals ? formatEnergyPercent(totals[2]) : "—"}
              </td>
            </tr>
            <tr className="ww-reduction-total">
              <th scope="row" colSpan={3}>
                不确定因素影响能量损失的范围
              </th>
              <td colSpan={4}>
                {totals ? energySensitivityRange(totals) : "—"}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="ww-report-actions">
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
      {!totals && (
        <p className="ww-inline-note ww-inline-warn" role="status">
          请填写折减项名称，平均损失值须大于或等于 0 且小于 100%。
        </p>
      )}
    </section>
  );
}
