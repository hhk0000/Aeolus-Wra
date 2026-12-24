import type { MesoscaleModel } from "./useMesoscale";

type Kind = "source" | "thunderstorm" | "energy" | "kmz";

export async function importDocuments(
  find: (kind: Kind) => File | undefined,
  upload: MesoscaleModel["upload"],
  uploadKMZ: MesoscaleModel["uploadEnergyKMZ"],
  complete: (kind: Kind) => void,
) {
  const kmz = find("kmz");
  for (const kind of ["source", "thunderstorm", "energy", "kmz"] as const) {
    const file = find(kind);
    if (!file || (kind === "kmz" && find("energy"))) continue;
    const ok =
      kind === "kmz"
        ? await uploadKMZ(file)
        : await upload(file, kind, kind === "energy" ? kmz : undefined);
    if (!ok) return false;
    complete(kind);
  }
  return true;
}
