import {
  buildZipBuffer,
  createStoredZipEntry,
  extractZipEntryBytes,
  isZipBuffer,
  readZipEntries,
  type ZipCentralEntry
} from '../../utils/zipArchive';
import type { StoredTrackStem, TabEngineBundleManifest } from '../types';

export const TABENGINE_BUNDLE_EXTENSION = '.tabengine';
export const TABENGINE_BUNDLE_MIME = 'application/vnd.tabengine.bundle+zip';
const MANIFEST_PATH = 'manifest.json';
const SCORE_PATH = 'score.gp';

const UTF8_DECODER = new TextDecoder('utf-8');

export interface PackBundleInput {
  title: string;
  artist: string;
  album: string;
  timelineHash: string;
  durationSec: number;
  gpScoreBytes: Uint8Array;
  stems: StoredTrackStem[];
}

export interface UnpackedTabEngineBundle {
  manifest: TabEngineBundleManifest;
  gpScoreBuffer: ArrayBuffer;
  stems: StoredTrackStem[];
}

export const packTabEngineBundle = (input: PackBundleInput): Uint8Array => {
  const now = Date.now();
  const entries: ZipCentralEntry[] = [];
  const manifestStems: TabEngineBundleManifest['stems'] = [];

  for (const stem of input.stems) {
    const ext = stem.meta.codec === 'audio/wav' ? 'wav' : 'ogg';
    const filePath = `stems/track-${stem.meta.trackIndex}.${ext}`;
    manifestStems.push({
      ...stem.meta,
      filePath
    });
    entries.push(createStoredZipEntry(filePath, stem.audioBytes));
  }

  const manifest: TabEngineBundleManifest = {
    format: 'tabengine-studio-bundle',
    version: 1,
    createdAt: now,
    updatedAt: now,
    song: {
      title: input.title,
      artist: input.artist,
      album: input.album,
      scorePath: SCORE_PATH,
      timelineHash: input.timelineHash,
      durationSec: input.durationSec
    },
    stems: manifestStems
  };

  entries.unshift(
    createStoredZipEntry(MANIFEST_PATH, JSON.stringify(manifest, null, 2)),
    createStoredZipEntry(SCORE_PATH, input.gpScoreBytes)
  );

  return new Uint8Array(buildZipBuffer(entries));
};

export const isTabEngineBundleBuffer = (buffer: ArrayBuffer): boolean => {
  const bytes = new Uint8Array(buffer);
  if (!isZipBuffer(bytes)) return false;
  const entries = readZipEntries(bytes);
  if (!entries) return false;
  return (
    entries.some(e => e.name === MANIFEST_PATH) &&
    entries.some(e => e.name === SCORE_PATH)
  );
};

export const unpackTabEngineBundle = async (
  buffer: ArrayBuffer
): Promise<UnpackedTabEngineBundle> => {
  const bytes = new Uint8Array(buffer);
  if (!isZipBuffer(bytes)) {
    throw new Error('Invalid .tabengine file (not a valid ZIP archive).');
  }

  const entries = readZipEntries(bytes);
  if (!entries) {
    throw new Error('Corrupted .tabengine archive.');
  }

  const byName = new Map(entries.map(e => [e.name, e]));
  const manifestEntry = byName.get(MANIFEST_PATH);
  if (!manifestEntry) {
    throw new Error('Missing manifest.json inside .tabengine bundle.');
  }

  const manifestBytes = await extractZipEntryBytes(manifestEntry);
  const manifest = JSON.parse(UTF8_DECODER.decode(manifestBytes)) as TabEngineBundleManifest;

  if (!manifest || manifest.format !== 'tabengine-studio-bundle' || manifest.version !== 1) {
    throw new Error('Unsupported .tabengine bundle version.');
  }

  const scorePath = manifest.song?.scorePath || SCORE_PATH;
  const scoreEntry = byName.get(scorePath);
  if (!scoreEntry) {
    throw new Error(`Missing "${scorePath}" inside .tabengine bundle.`);
  }

  const scoreBytes = await extractZipEntryBytes(scoreEntry);
  const gpScoreBuffer = scoreBytes.buffer.slice(
    scoreBytes.byteOffset,
    scoreBytes.byteOffset + scoreBytes.byteLength
  ) as ArrayBuffer;

  const stems: StoredTrackStem[] = [];
  for (const stemEntryMeta of manifest.stems ?? []) {
    const audioEntry = byName.get(stemEntryMeta.filePath);
    if (!audioEntry) continue;
    const audioBytes = await extractZipEntryBytes(audioEntry);
    const { filePath: _omitPath, ...meta } = stemEntryMeta;
    void _omitPath;
    stems.push({
      meta: {
        ...meta,
        byteLength: audioBytes.byteLength
      },
      audioBytes
    });
  }

  return {
    manifest,
    gpScoreBuffer,
    stems
  };
};
