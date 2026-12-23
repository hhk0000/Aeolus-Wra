import CurvePanel from "./CurvePanel";
import EnergyResultTable from "../EnergyResultTable";
import EnergySensitivityTable from "../EnergySensitivityTable";
import type { MesoscaleModel } from "./useMesoscale";
import { DATA } from "./assessmentModel";
type Props = Pick<
  MesoscaleModel,
  | "hubDensityPreview"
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
  hubDensityPreview,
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
      <CurvePanel state={state} change={change} site={hubDensityPreview} />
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
