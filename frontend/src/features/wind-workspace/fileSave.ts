type SaveFileHandle = {
  name: string;
  createWritable: () => Promise<
    WritableStream<Uint8Array> & { write: (data: Blob) => Promise<void> }
  >;
};

type SaveFileType = { description?: string; accept: Record<string, string[]> };

type SavePickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types?: SaveFileType[];
  }) => Promise<SaveFileHandle>;
};

export function saveFilePickerAvailable() {
  return typeof (window as SavePickerWindow).showSaveFilePicker === "function";
}

export function chooseSaveFile(suggestedName: string, types?: SaveFileType[]) {
  return (window as SavePickerWindow).showSaveFilePicker?.({
    suggestedName: suggestedName.replace(/[<>:"/\\|?*]/g, "_"),
    types,
  });
}
