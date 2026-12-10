import EnergyResultTable from "../EnergyResultTable";
import EnergySensitivityTable from "../EnergySensitivityTable";
import type { MesoscaleModel } from "./useMesoscale";
import { DATA } from "./assessmentModel";
type Props = Pick<
  MesoscaleModel,
  | "busy"
  | "change"
  | "combinedFactorNum"
  | "customEnergyLosses"
  | "energyLosses"
  | "energySettings"
  | "removeKMZ"
  | "sensitivity"
  | "setTab"
  | "state"
  | "uploadEnergyKMZ"
  | "uploadingKMZ"
>;
export default function AssessmentEnergyPanel({
  busy,
  change,
  combinedFactorNum,
  customEnergyLosses,
  energyLosses,
  energySettings,
  removeKMZ,
  sensitivity,
  setTab,
  state,
  uploadEnergyKMZ,
  uploadingKMZ,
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
        busy={busy}
        uploadingKMZ={uploadingKMZ}
        onUploadKMZ={uploadEnergyKMZ}
        onRemoveKMZ={removeKMZ}
        onManageFiles={() => setTab(DATA)}
        onSettings={(energySettings) => change({ energySettings })}
      />
    </>
  );
}
