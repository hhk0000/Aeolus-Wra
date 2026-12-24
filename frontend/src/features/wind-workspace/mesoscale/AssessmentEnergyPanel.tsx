import EnergyResultTable from "../EnergyResultTable";
import EnergySensitivityTable from "../EnergySensitivityTable";
import type { MesoscaleModel } from "./useMesoscale";
import { DATA } from "./assessmentModel";
type Props = Pick<
  MesoscaleModel,
  | "change"
  | "combinedFactorNum"
  | "customEnergyLosses"
  | "energyLosses"
  | "energySettings"
  | "sensitivity"
  | "setTab"
  | "state"
>;
export default function AssessmentEnergyPanel({
  change,
  combinedFactorNum,
  customEnergyLosses,
  energyLosses,
  energySettings,
  sensitivity,
  setTab,
  state,
}: Props) {
  return (
    <>
      <EnergySensitivityTable
        losses={energyLosses}
        custom={customEnergyLosses}
        totals={sensitivity?.totals}
        onChange={(energyLosses) => change({ energyLosses })}
        onChangeCustom={(customEnergyLosses) => change({ customEnergyLosses })}
      />
      <EnergyResultTable
        file={state.energy}
        kmz={state.energyKMZ}
        match={state.energyMatch}
        settings={energySettings}
        factor={combinedFactorNum}
        onManageFiles={() => setTab(DATA)}
        onSettings={(energySettings) => change({ energySettings })}
      />
    </>
  );
}
