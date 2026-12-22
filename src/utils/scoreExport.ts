import * as alphaTab from '@coderline/alphatab';

interface SaveFilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}

interface WritableFileStreamLike {
  write: (data: Blob | Uint8Array | string) => Promise<void>;
  close: () => Promise<void>;
}

export interface FileSystemFileHandleLike {
  name: string;
  createWritable: () => Promise<WritableFileStreamLike>;
}

interface WindowWithSaveFilePicker extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: SaveFilePickerAcceptType[];
  }) => Promise<FileSystemFileHandleLike>;
}

export const supportsSaveFilePicker = (): boolean => {
  return typeof window !== 'undefined' && typeof (window as WindowWithSaveFilePicker).showSaveFilePicker === 'function';
};

export const sanitizeFileBaseName = (rawTitle: string): string => {
  const cleaned = rawTitle
    .replace(/[<>:"/\\|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  return cleaned || 'untitled-tab';
};

const toPlainUint8Array = (data: Uint8Array): Uint8Array<ArrayBuffer> => {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy;
};

export const exportScoreToGp7 = (
  score: alphaTab.model.Score,
  settings: alphaTab.Settings | null,
  temporarilyStripStyles?: () => () => void
): Uint8Array => {
  const restoreStyles = temporarilyStripStyles ? temporarilyStripStyles() : null;
  try {
    const exporter = new alphaTab.exporter.Gp7Exporter();
    return exporter.export(score, settings);
  } finally {
    restoreStyles?.();
  }
};

export const exportScoreToAlphaTex = (
  score: alphaTab.model.Score,
  settings: alphaTab.Settings | null,
  temporarilyStripStyles?: () => () => void
): string => {
  const restoreStyles = temporarilyStripStyles ? temporarilyStripStyles() : null;
  try {
    const exporter = new alphaTab.exporter.AlphaTexExporter();
    return exporter.exportToString(score, settings);
  } finally {
    restoreStyles?.();
  }
};

export const exportScoreToMidi = (
  score: alphaTab.model.Score,
  settings: alphaTab.Settings | null,
  temporarilyStripStyles?: () => () => void
): Uint8Array => {
  const restoreStyles = temporarilyStripStyles ? temporarilyStripStyles() : null;
  try {
    const midiFile = new alphaTab.midi.MidiFile();
    const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midiFile);
    const generator = new alphaTab.midi.MidiFileGenerator(score, settings, handler);
    generator.generate();
    return midiFile.toBinary();
  } finally {
    restoreStyles?.();
  }
};

export interface SaveToDiskOptions {
  useFilePicker?: boolean;
  existingHandle?: FileSystemFileHandleLike | null;
  pickerDescription?: string;
  extension?: string;
}

export interface SaveToDiskResult {
  status: 'saved' | 'cancelled';
  fileName: string;
  handle: FileSystemFileHandleLike | null;
}

const triggerBrowserDownload = (blob: Blob, fileName: string): void => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  window.setTimeout(() => {
    anchor.remove();
    URL.revokeObjectURL(url);
  }, 1500);
};

export const saveBytesToDisk = async (
  data: Uint8Array | string,
  suggestedFileName: string,
  mimeType: string,
  options: SaveToDiskOptions = {}
): Promise<SaveToDiskResult> => {
  const blob =
    typeof data === 'string'
      ? new Blob([data], { type: mimeType })
      : new Blob([toPlainUint8Array(data)], { type: mimeType });

  if (options.existingHandle && !options.useFilePicker) {
    const writable = await options.existingHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return {
      status: 'saved',
      fileName: options.existingHandle.name || suggestedFileName,
      handle: options.existingHandle
    };
  }

  const pickerWin = typeof window !== 'undefined' ? (window as WindowWithSaveFilePicker) : null;
  if (options.useFilePicker && pickerWin?.showSaveFilePicker) {
    const ext = options.extension ?? (suggestedFileName.includes('.') ? `.${suggestedFileName.split('.').pop()}` : '');
    try {
      const handle = await pickerWin.showSaveFilePicker({
        suggestedName: suggestedFileName,
        types: ext
          ? [
              {
                description: options.pickerDescription ?? 'Score file',
                accept: { [mimeType.split(';')[0] || 'application/octet-stream']: [ext] }
              }
            ]
          : undefined
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {
        status: 'saved',
        fileName: handle.name || suggestedFileName,
        handle
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return {
          status: 'cancelled',
          fileName: suggestedFileName,
          handle: options.existingHandle ?? null
        };
      }
      throw error;
    }
  }

  triggerBrowserDownload(blob, suggestedFileName);
  return {
    status: 'saved',
    fileName: suggestedFileName,
    handle: options.existingHandle ?? null
  };
};
