import * as alphaTab from '@coderline/alphatab';
import {
  TABENGINE_BUNDLE_EXTENSION,
  unpackTabEngineBundle
} from '../audio/storage/tabengineBundle';
import type { StoredTrackStem } from '../audio/types';

export const SUPPORTED_IMPORT_EXTENSIONS: ReadonlySet<string> = new Set([
  TABENGINE_BUNDLE_EXTENSION,
  '.gp',
  '.gp3',
  '.gp4',
  '.gp5',
  '.gpx',
  '.gp7',
  '.gp8',
  '.xml',
  '.musicxml',
  '.mxl',
  '.atex',
  '.alphatex',
  '.capx'
]);

export const SUPPORTED_IMPORT_ACCEPT =
  '.tabengine,.gp,.gp3,.gp4,.gp5,.gpx,.gp7,.gp8,.xml,.musicxml,.mxl,.atex,.alphatex,.capx';

export const SUPPORTED_IMPORT_SUMMARY =
  'Tab Engine Studio (.tabengine), Guitar Pro (.gp, .gp3–.gp8, .gpx), MusicXML (.xml, .musicxml, .mxl), AlphaTex (.atex), Capella (.capx)';

const ALPHATEX_EXTENSIONS: ReadonlySet<string> = new Set(['.atex', '.alphatex']);

export const getFileExtension = (fileName: string): string => {
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx < 0) return '';
  return fileName.slice(dotIdx).toLowerCase();
};

export const isSupportedScoreFileName = (fileName: string): boolean => {
  return SUPPORTED_IMPORT_EXTENSIONS.has(getFileExtension(fileName));
};

export const stripFileExtension = (fileName: string): string => {
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx <= 0) return fileName;
  return fileName.slice(0, dotIdx);
};

export interface PreparedImportedFile {
  source: unknown;
  fallbackTitle: string;
  fileName: string;
  /** Pre-rendered realistic audio stems loaded from a .tabengine Studio Bundle */
  bundleStems?: StoredTrackStem[];
}

export const prepareImportedFile = async (
  file: File,
  settings?: alphaTab.Settings
): Promise<PreparedImportedFile> => {
  const ext = getFileExtension(file.name);
  if (!SUPPORTED_IMPORT_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file format "${ext || file.name}". Supported formats: ${SUPPORTED_IMPORT_SUMMARY}.`
    );
  }

  const fallbackTitle = stripFileExtension(file.name);

  if (ALPHATEX_EXTENSIONS.has(ext)) {
    const texText = await file.text();
    const parsedScore = alphaTab.importer.ScoreLoader.loadAlphaTex(texText, settings);
    return {
      source: parsedScore,
      fallbackTitle,
      fileName: file.name
    };
  }

  const data = await file.arrayBuffer();
  if (data.byteLength === 0) {
    throw new Error(`"${file.name}" is empty.`);
  }

  if (ext === TABENGINE_BUNDLE_EXTENSION) {
    const unpacked = await unpackTabEngineBundle(data);
    const { repairGpBufferIfNeeded } = await import('./gpFileRepair');
    const preparedGp = await repairGpBufferIfNeeded(unpacked.gpScoreBuffer);
    return {
      source: preparedGp,
      fallbackTitle: unpacked.manifest.song.title || fallbackTitle,
      fileName: file.name,
      bundleStems: unpacked.stems
    };
  }

  const header = new Uint8Array(data, 0, Math.min(4, data.byteLength));
  const isZip =
    header.length === 4 &&
    header[0] === 0x50 &&
    header[1] === 0x4b &&
    header[2] === 0x03 &&
    header[3] === 0x04;

  if (isZip) {
    const { repairGpBufferIfNeeded } = await import('./gpFileRepair');
    const prepared = await repairGpBufferIfNeeded(data);
    return {
      source: prepared,
      fallbackTitle,
      fileName: file.name
    };
  }

  return {
    source: data,
    fallbackTitle,
    fileName: file.name
  };
};
