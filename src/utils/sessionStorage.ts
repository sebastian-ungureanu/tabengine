import type { TrackSettings } from '../components/TimelineView';
import type { RenderedTrackStemMeta } from '../audio/types';
import type { ScoreLayoutMode, ScoreSurfaceMode } from './scoreStyling';

export type PersistedThemeMode = 'dark' | 'light';
export type PersistedDefaultTrackType = 'guitar' | 'bass' | 'drums';
export type PersistedTimelineMode = 'bars' | 'timeline';
export type PersistedSelectionMode = 'single' | 'multi';
export type PersistedLeftPanelTab = 'tabs' | 'chords' | 'lyrics';
export type PersistedRightPanelTab = 'song' | 'playlist';
export type PersistedSidebarSectionId =
  | 'display'
  | 'info'
  | 'instrument'
  | 'bar'
  | 'edit-note'
  | 'expression'
  | 'technique';

export const VALID_SIDEBAR_SECTION_IDS: readonly PersistedSidebarSectionId[] = [
  'display',
  'info',
  'instrument',
  'bar',
  'edit-note',
  'expression',
  'technique'
];

export interface PersistedUserPreferences {
  version: 1;
  themeMode: PersistedThemeMode;
  scoreSurfaceMode: ScoreSurfaceMode;
  scoreLayoutMode: ScoreLayoutMode;
  showStandardNotation: boolean;
  showTablature: boolean;
  showTabNoteDurations: boolean;
  showFretboard: boolean;
  defaultTrackType: PersistedDefaultTrackType;
  timelineMode: PersistedTimelineMode;
  snapToBarStart: boolean;
  selectionMode: PersistedSelectionMode;
  masterVolumePercent: number;
  zoom: number;
  isLeftPanelCollapsed: boolean;
  isRightPanelCollapsed: boolean;
  isTimelineCollapsed: boolean;
  hasPanelLayoutPreference: boolean;
  leftPanelTab: PersistedLeftPanelTab;
  rightPanelTab: PersistedRightPanelTab;
  collapsedSidebarSections: Partial<Record<PersistedSidebarSectionId, boolean>>;
}

export const DEFAULT_USER_PREFERENCES: PersistedUserPreferences = {
  version: 1,
  themeMode: 'dark',
  scoreSurfaceMode: 'paper',
  scoreLayoutMode: 'page',
  showStandardNotation: true,
  showTablature: true,
  showTabNoteDurations: false,
  showFretboard: false,
  defaultTrackType: 'guitar',
  timelineMode: 'bars',
  snapToBarStart: true,
  selectionMode: 'single',
  masterVolumePercent: 100,
  zoom: 1,
  isLeftPanelCollapsed: true,
  isRightPanelCollapsed: true,
  isTimelineCollapsed: true,
  hasPanelLayoutPreference: false,
  leftPanelTab: 'tabs',
  rightPanelTab: 'song',
  collapsedSidebarSections: {
    bar: true,
    expression: true
  }
};

const PREFERENCES_STORAGE_KEY = 'tabengine:preferences:v1';

const clampNumber = (value: unknown, min: number, max: number, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
};

export const loadUserPreferences = (): PersistedUserPreferences => {
  if (typeof window === 'undefined') return DEFAULT_USER_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return DEFAULT_USER_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<PersistedUserPreferences> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_USER_PREFERENCES;

    let showStandardNotation =
      typeof parsed.showStandardNotation === 'boolean'
        ? parsed.showStandardNotation
        : DEFAULT_USER_PREFERENCES.showStandardNotation;
    let showTablature =
      typeof parsed.showTablature === 'boolean'
        ? parsed.showTablature
        : DEFAULT_USER_PREFERENCES.showTablature;
    if (!showStandardNotation && !showTablature) {
      showStandardNotation = true;
      showTablature = true;
    }

    const collapsedSidebarSections: Partial<Record<PersistedSidebarSectionId, boolean>> = {
      ...DEFAULT_USER_PREFERENCES.collapsedSidebarSections
    };
    if (
      parsed.collapsedSidebarSections &&
      typeof parsed.collapsedSidebarSections === 'object'
    ) {
      const rawSections = parsed.collapsedSidebarSections as Record<string, unknown>;
      for (const sectionId of VALID_SIDEBAR_SECTION_IDS) {
        if (typeof rawSections[sectionId] === 'boolean') {
          collapsedSidebarSections[sectionId] = rawSections[sectionId] as boolean;
        }
      }
    }

    const hasCustomizedSidebarSections = VALID_SIDEBAR_SECTION_IDS.some(
      sectionId =>
        Boolean(collapsedSidebarSections[sectionId]) !==
        Boolean(DEFAULT_USER_PREFERENCES.collapsedSidebarSections[sectionId])
    );
    const hasPanelLayoutPreference =
      typeof parsed.hasPanelLayoutPreference === 'boolean'
        ? parsed.hasPanelLayoutPreference
        : parsed.isLeftPanelCollapsed === false ||
          parsed.isRightPanelCollapsed === false ||
          parsed.isTimelineCollapsed === false ||
          hasCustomizedSidebarSections;

    return {
      version: 1,
      themeMode: parsed.themeMode === 'light' ? 'light' : 'dark',
      scoreSurfaceMode: parsed.scoreSurfaceMode === 'dark' ? 'dark' : 'paper',
      scoreLayoutMode: parsed.scoreLayoutMode === 'horizontal' ? 'horizontal' : 'page',
      showStandardNotation,
      showTablature,
      showTabNoteDurations:
        typeof parsed.showTabNoteDurations === 'boolean'
          ? parsed.showTabNoteDurations
          : DEFAULT_USER_PREFERENCES.showTabNoteDurations,
      showFretboard:
        typeof parsed.showFretboard === 'boolean'
          ? parsed.showFretboard
          : DEFAULT_USER_PREFERENCES.showFretboard,
      defaultTrackType:
        parsed.defaultTrackType === 'bass' || parsed.defaultTrackType === 'drums'
          ? parsed.defaultTrackType
          : 'guitar',
      timelineMode: parsed.timelineMode === 'timeline' ? 'timeline' : 'bars',
      snapToBarStart:
        typeof parsed.snapToBarStart === 'boolean'
          ? parsed.snapToBarStart
          : DEFAULT_USER_PREFERENCES.snapToBarStart,
      selectionMode: parsed.selectionMode === 'multi' ? 'multi' : 'single',
      masterVolumePercent: Math.round(
        clampNumber(parsed.masterVolumePercent, 0, 100, DEFAULT_USER_PREFERENCES.masterVolumePercent)
      ),
      zoom: clampNumber(parsed.zoom, 0.5, 3, DEFAULT_USER_PREFERENCES.zoom),
      isLeftPanelCollapsed:
        hasPanelLayoutPreference && typeof parsed.isLeftPanelCollapsed === 'boolean'
          ? parsed.isLeftPanelCollapsed
          : DEFAULT_USER_PREFERENCES.isLeftPanelCollapsed,
      isRightPanelCollapsed:
        hasPanelLayoutPreference && typeof parsed.isRightPanelCollapsed === 'boolean'
          ? parsed.isRightPanelCollapsed
          : DEFAULT_USER_PREFERENCES.isRightPanelCollapsed,
      isTimelineCollapsed:
        hasPanelLayoutPreference && typeof parsed.isTimelineCollapsed === 'boolean'
          ? parsed.isTimelineCollapsed
          : DEFAULT_USER_PREFERENCES.isTimelineCollapsed,
      hasPanelLayoutPreference,
      leftPanelTab:
        parsed.leftPanelTab === 'chords' || parsed.leftPanelTab === 'lyrics'
          ? parsed.leftPanelTab
          : 'tabs',
      rightPanelTab: parsed.rightPanelTab === 'playlist' ? 'playlist' : 'song',
      collapsedSidebarSections
    };
  } catch {
    return DEFAULT_USER_PREFERENCES;
  }
};

export const saveUserPreferences = (prefs: PersistedUserPreferences): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota / private mode failures
  }
};

/* ---------------- IndexedDB Playlist & Dirty-Draft Session Storage ---------------- */

export interface PersistedSongViewState {
  trackOrder: number[];
  activeTracks: number[];
  focusedTrackIndex: number | null;
  trackSettings: Record<number, TrackSettings>;
}

export type PersistedSongPayload =
  | { kind: 'binary'; buffer: ArrayBuffer }
  | { kind: 'json'; json: string };

export interface PersistedPlaylistSongRecord {
  id: string;
  title: string;
  artist: string;
  album: string;
  trackCount: number;
  loadedAt: number;
  isDirty: boolean;
  fileName?: string;
  payload: PersistedSongPayload;
  viewState?: PersistedSongViewState;
  updatedAt: number;
}

export interface PersistedSessionMeta {
  key: 'session';
  playlistIds: string[];
  activePlaylistId: string | null;
  updatedAt: number;
}

export interface LoadedPersistedSession {
  songs: PersistedPlaylistSongRecord[];
  activePlaylistId: string | null;
  updatedAt: number | null;
}

export interface LazyPersistedJsonSource {
  __persistedScoreJson: string;
}

export const isLazyPersistedJsonSource = (source: unknown): source is LazyPersistedJsonSource => {
  return Boolean(
    source &&
    typeof source === 'object' &&
    '__persistedScoreJson' in source &&
    typeof (source as LazyPersistedJsonSource).__persistedScoreJson === 'string'
  );
};

const DB_NAME = 'tabengine-session-db';
const DB_VERSION = 2;
const SONGS_STORE = 'songs';
const META_STORE = 'meta';
const STEMS_STORE = 'stems';

export interface PersistedTrackStemRecord {
  /** Composite key: `${songId}:${trackIndex}` */
  key: string;
  songId: string;
  trackIndex: number;
  meta: RenderedTrackStemMeta;
  audioBuffer: ArrayBuffer;
  updatedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

const openSessionDb = (): Promise<IDBDatabase> => {
  if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SONGS_STORE)) {
        db.createObjectStore(SONGS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STEMS_STORE)) {
        const stemStore = db.createObjectStore(STEMS_STORE, { keyPath: 'key' });
        stemStore.createIndex('songId', 'songId', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
};

const runTransaction = <T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  executor: (tx: IDBTransaction) => Promise<T> | T
): Promise<T> => {
  return openSessionDb().then(
    db =>
      new Promise<T>((resolve, reject) => {
        let resultValue: T | undefined;
        let executorFailed = false;
        const tx = db.transaction(storeNames, mode);

        tx.oncomplete = () => {
          if (!executorFailed) {
            resolve(resultValue as T);
          }
        };
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));

        Promise.resolve(executor(tx))
          .then(res => {
            resultValue = res;
          })
          .catch(err => {
            executorFailed = true;
            try {
              tx.abort();
            } catch {
              // Ignore abort errors
            }
            reject(err);
          });
      })
  );
};

const idbRequest = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });

export const loadPersistedSession = async (): Promise<LoadedPersistedSession> => {
  try {
    return await runTransaction([SONGS_STORE, META_STORE], 'readonly', async tx => {
      const songsStore = tx.objectStore(SONGS_STORE);
      const metaStore = tx.objectStore(META_STORE);

      const [allSongs, meta] = await Promise.all([
        idbRequest<PersistedPlaylistSongRecord[]>(songsStore.getAll()),
        idbRequest<PersistedSessionMeta | undefined>(metaStore.get('session'))
      ]);

      if (!allSongs || allSongs.length === 0) {
        return { songs: [], activePlaylistId: null, updatedAt: null };
      }

      const byId = new Map<string, PersistedPlaylistSongRecord>();
      for (const record of allSongs) {
        if (record && typeof record.id === 'string') {
          byId.set(record.id, record);
        }
      }

      const orderedSongs: PersistedPlaylistSongRecord[] = [];
      if (meta?.playlistIds?.length) {
        for (const id of meta.playlistIds) {
          const found = byId.get(id);
          if (found) {
            orderedSongs.push(found);
            byId.delete(id);
          }
        }
      }

      const remaining = Array.from(byId.values()).sort((a, b) => a.loadedAt - b.loadedAt);
      orderedSongs.push(...remaining);

      const activeId =
        meta?.activePlaylistId && orderedSongs.some(song => song.id === meta.activePlaylistId)
          ? meta.activePlaylistId
          : orderedSongs[orderedSongs.length - 1]?.id ?? null;

      return {
        songs: orderedSongs,
        activePlaylistId: activeId,
        updatedAt: meta?.updatedAt ?? null
      };
    });
  } catch {
    return { songs: [], activePlaylistId: null, updatedAt: null };
  }
};

export const savePersistedSongAndMeta = async (
  song: PersistedPlaylistSongRecord,
  meta: Omit<PersistedSessionMeta, 'key'>
): Promise<void> => {
  try {
    await runTransaction([SONGS_STORE, META_STORE], 'readwrite', tx => {
      tx.objectStore(SONGS_STORE).put(song);
      tx.objectStore(META_STORE).put({
        key: 'session',
        ...meta
      } satisfies PersistedSessionMeta);
    });
  } catch {
    // Ignore IndexedDB quota / private browsing errors
  }
};

export const savePersistedSessionMeta = async (
  meta: Omit<PersistedSessionMeta, 'key'>
): Promise<void> => {
  try {
    await runTransaction([META_STORE], 'readwrite', tx => {
      tx.objectStore(META_STORE).put({
        key: 'session',
        ...meta
      } satisfies PersistedSessionMeta);
    });
  } catch {
    // Ignore errors
  }
};

export const deletePersistedSong = async (
  songId: string,
  meta: Omit<PersistedSessionMeta, 'key'>
): Promise<void> => {
  try {
    await runTransaction([SONGS_STORE, META_STORE, STEMS_STORE], 'readwrite', async tx => {
      tx.objectStore(SONGS_STORE).delete(songId);
      tx.objectStore(META_STORE).put({
        key: 'session',
        ...meta
      } satisfies PersistedSessionMeta);
      const stemsStore = tx.objectStore(STEMS_STORE);
      const songIdx = stemsStore.index('songId');
      const keys = await idbRequest<IDBValidKey[]>(songIdx.getAllKeys(songId));
      for (const k of keys) {
        stemsStore.delete(k);
      }
    });
  } catch {
    // Ignore errors
  }
};

export const clearPersistedSession = async (): Promise<void> => {
  try {
    await runTransaction([SONGS_STORE, META_STORE, STEMS_STORE], 'readwrite', tx => {
      tx.objectStore(SONGS_STORE).clear();
      tx.objectStore(META_STORE).clear();
      tx.objectStore(STEMS_STORE).clear();
    });
  } catch {
    // Ignore errors
  }
};

export const savePersistedTrackStem = async (
  record: PersistedTrackStemRecord
): Promise<void> => {
  try {
    await runTransaction([STEMS_STORE], 'readwrite', tx => {
      tx.objectStore(STEMS_STORE).put(record);
    });
  } catch {
    // Ignore IndexedDB quota / private browsing errors
  }
};

export const loadPersistedSongStems = async (
  songId: string
): Promise<PersistedTrackStemRecord[]> => {
  try {
    return await runTransaction([STEMS_STORE], 'readonly', async tx => {
      const index = tx.objectStore(STEMS_STORE).index('songId');
      const records = await idbRequest<PersistedTrackStemRecord[]>(index.getAll(songId));
      return records ?? [];
    });
  } catch {
    return [];
  }
};

export const deletePersistedTrackStem = async (
  songId: string,
  trackIndex: number
): Promise<void> => {
  try {
    await runTransaction([STEMS_STORE], 'readwrite', tx => {
      tx.objectStore(STEMS_STORE).delete(`${songId}:${trackIndex}`);
    });
  } catch {
    // Ignore errors
  }
};

export const deleteAllPersistedSongStems = async (songId: string): Promise<void> => {
  try {
    await runTransaction([STEMS_STORE], 'readwrite', async tx => {
      const store = tx.objectStore(STEMS_STORE);
      const keys = await idbRequest<IDBValidKey[]>(store.index('songId').getAllKeys(songId));
      for (const k of keys) {
        store.delete(k);
      }
    });
  } catch {
    // Ignore errors
  }
};
