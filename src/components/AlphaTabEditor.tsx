import { useCallback, useEffect, useLayoutEffect, useRef, useImperativeHandle, forwardRef, memo } from 'react';
import * as alphaTab from '@coderline/alphatab';
import type { AudioPlaybackMode } from '../audio/types';
import { assetPath } from '../utils/assetPaths';
import {
  applyModernScoreLayout,
  applyModernScoreStyle,
  applyScoreSurfaceColors,
  type ScoreLayoutMode,
  type ScoreSurfaceMode
} from '../utils/scoreStyling';
import { computeBarTiming, findBarIndexAtTick, getBeatPlaybackTick } from '../utils/scoreUtils';

export interface TabCellSelection {
  beat: alphaTab.model.Beat;
  string: number;
}

export interface TabCellClickEvent {
  beat: alphaTab.model.Beat;
  string: number | null;
  note: alphaTab.model.Note | null;
}

export interface AlphaTabEditorProps {
  scoreTheme?: ScoreSurfaceMode;
  layoutMode?: ScoreLayoutMode;
  initialZoom?: number;
  initialMasterVolume?: number;
  selectedTabCell?: TabCellSelection | null;
  isMultiDigitPending?: boolean;
  onScoreLoaded?: (score: alphaTab.model.Score) => void;
  onPlaybackStatusChanged?: (isPlaying: boolean) => void;
  onBeatClick?: (beat: alphaTab.model.Beat) => void;
  onTabCellSelect?: (event: TabCellClickEvent) => void;
  onPositionChanged?: (args: alphaTab.synth.PositionChangedEventArgs) => void;
  onActiveBeatsChanged?: (beats: alphaTab.model.Beat[]) => void;
  onPlayerFinished?: () => void;
  onSheetPlaybackRangeSelected?: (range: { startTick: number; endTick: number } | null) => void;
  onError?: (error: unknown) => void;
}

export interface DisplaySettingsOptions {
  showStandardNotation?: boolean;
  showTablature?: boolean;
  rhythmMode?: alphaTab.TabRhythmMode;
  tracks?: alphaTab.model.Track[];
  render?: boolean;
}

export interface AlphaTabEditorRef {
  loadScore: (data: unknown, trackIndices?: number[]) => void;
  clearScore: () => void;
  playPause: () => void;
  stop: () => void;
  renderTracks: (tracks: alphaTab.model.Track[]) => void;
  applyDisplaySettings: (options: DisplaySettingsOptions) => void;
  setNotationVisibility: (showStandardNotation: boolean, showTablature: boolean, tracks?: alphaTab.model.Track[]) => void;
  setTabRhythmMode: (rhythmMode: alphaTab.TabRhythmMode, tracks?: alphaTab.model.Track[]) => void;
  setScoreTheme: (mode: ScoreSurfaceMode, render?: boolean) => void;
  setLayoutMode: (mode: ScoreLayoutMode, render?: boolean) => void;
  setZoom: (zoom: number) => void;
  setPlaybackSpeed: (speed: number) => void;
  setMasterVolume: (volume: number) => void;
  setGlobalTranspose: (semitones: number) => void;
  setLoopRange: (range: { startTick: number; endTick: number } | null, isLooping: boolean) => void;
  setMetronomeVolume: (volume: number) => void;
  setCountInVolume: (volume: number) => void;
  seekToTick: (tick: number, options?: { scrollToCursor?: boolean; waitForRender?: boolean }) => void;
  reloadMidi: (preserveTick?: boolean, immediate?: boolean) => void;
  refreshBarTiming: (barStartTicks?: number[]) => void;
  setAudioPlaybackMode: (
    mode: AudioPlaybackMode,
    externalMediaHandler?: alphaTab.synth.IExternalMediaHandler
  ) => void;
  updateExternalMediaPosition: (timeMs: number) => void;
  api: alphaTab.AlphaTabApi | null;
}

const isEditableStringedStaff = (staff: alphaTab.model.Staff | null | undefined) => {
  return Boolean(staff && staff.isStringed && !staff.isPercussion && staff.tuning.length > 0);
};

const rangesEqual = (
  a: { startTick: number; endTick: number } | null,
  b: { startTick: number; endTick: number } | null
) => {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.startTick === b.startTick && a.endTick === b.endTick;
};

const getTabBarBoundsList = (masterBar: alphaTab.rendering.MasterBarBounds) => {
  const byBar = new Map<alphaTab.model.Bar, alphaTab.rendering.BarBounds[]>();
  for (const barBounds of masterBar.bars) {
    if (!barBounds.bar) continue;
    const list = byBar.get(barBounds.bar);
    if (list) {
      list.push(barBounds);
    } else {
      byBar.set(barBounds.bar, [barBounds]);
    }
  }

  const tabBars: alphaTab.rendering.BarBounds[] = [];
  for (const [bar, list] of byBar) {
    const staff = bar.staff;
    if (!isEditableStringedStaff(staff) || !staff.showTablature) continue;
    // MasterBarBounds sorts bars top-down by realBounds.y; when both standard notation
    // and tablature are rendered, tablature is the lower bar (largest realBounds.y).
    let tabBarBounds = list[0];
    for (let i = 1; i < list.length; i++) {
      if (list[i].realBounds.y > tabBarBounds.realBounds.y) {
        tabBarBounds = list[i];
      }
    }
    tabBars.push(tabBarBounds);
  }

  return tabBars;
};

const getTabBeatBounds = (
  boundsLookup: alphaTab.rendering.BoundsLookup | null | undefined,
  beat: alphaTab.model.Beat
): alphaTab.rendering.BeatBounds | null => {
  if (!boundsLookup) return null;
  const staff = beat.voice.bar.staff;
  if (!isEditableStringedStaff(staff) || !staff.showTablature) return null;

  const allBeatBounds = boundsLookup.findBeats(beat);
  if (!allBeatBounds || allBeatBounds.length === 0) return null;

  let best = allBeatBounds[0];
  for (let i = 1; i < allBeatBounds.length; i++) {
    if (allBeatBounds[i].barBounds.realBounds.y > best.barBounds.realBounds.y) {
      best = allBeatBounds[i];
    }
  }

  return best;
};

const getTabFirstLineOffsetY = (api: alphaTab.AlphaTabApi): number => {
  const scale = api.settings.display.scale || 1;
  const staffLineThickness = api.settings.display.resources.engravingSettings.staffLineThickness || 1.05;
  return -(staffLineThickness / 2) * scale;
};

const resolvePointerToTabCell = (
  boundsLookup: alphaTab.rendering.BoundsLookup | null | undefined,
  relX: number,
  relY: number,
  firstLineOffsetY = 0
): TabCellClickEvent | null => {
  if (!boundsLookup || boundsLookup.staffSystems.length === 0) return null;

  let system: alphaTab.rendering.StaffSystemBounds | null = null;
  for (const candidate of boundsLookup.staffSystems) {
    if (relY >= candidate.realBounds.y && relY <= candidate.realBounds.y + candidate.realBounds.h) {
      system = candidate;
      break;
    }
  }
  if (!system) return null;

  const masterBar = system.findBarAtPos(relX);
  if (!masterBar || masterBar.bars.length === 0) return null;
  if (relX < masterBar.realBounds.x || relX > masterBar.realBounds.x + masterBar.realBounds.w) {
    return null;
  }

  // 1. Prefer direct hit on a tablature staff so we resolve the exact string line.
  const tabBars = getTabBarBoundsList(masterBar);
  let bestTabHit: { barBounds: alphaTab.rendering.BarBounds; distance: number; step: number } | null = null;

  for (const barBounds of tabBars) {
    const stringCount = barBounds.bar.staff.tuning.length;
    const step = stringCount > 1 ? barBounds.realBounds.h / (stringCount - 1) : 14;
    const firstLineY = barBounds.realBounds.y + firstLineOffsetY;
    const lastLineY = firstLineY + barBounds.realBounds.h;
    const hitMargin = Math.max(8, step * 0.65);
    const top = firstLineY - hitMargin;
    const bottom = lastLineY + hitMargin;
    if (relY < top || relY > bottom) continue;

    const clampedY = Math.max(firstLineY, Math.min(lastLineY, relY));
    const distance = Math.abs(relY - clampedY);
    if (!bestTabHit || distance < bestTabHit.distance) {
      bestTabHit = { barBounds, distance, step };
    }
  }

  if (bestTabHit) {
    const { barBounds, step } = bestTabHit;
    const beatBounds = barBounds.findBeatAtPos(relX);
    if (beatBounds) {
      const staff = beatBounds.beat.voice.bar.staff;
      const stringCount = staff.tuning.length;
      const directNote = beatBounds.findNoteAtPos(relX, relY);
      if (directNote && directNote.string >= 1 && directNote.string <= stringCount) {
        return {
          beat: beatBounds.beat,
          string: directNote.string,
          note: directNote
        };
      }

      const firstLineY = barBounds.realBounds.y + firstLineOffsetY;
      const lineIndex = stringCount > 1
        ? Math.max(0, Math.min(stringCount - 1, Math.round((relY - firstLineY) / step)))
        : 0;
      const clickedString = stringCount - lineIndex;
      const existingNote = beatBounds.beat.notes.find(n => n.string === clickedString) ?? null;
      return {
        beat: beatBounds.beat,
        string: clickedString,
        note: existingNote
      };
    }
  }

  // 2. Fallback: clicked standard notation or non-stringed/percussion bar.
  let closestBar: alphaTab.rendering.BarBounds | null = null;
  let closestDistance = Number.POSITIVE_INFINITY;
  for (const barBounds of masterBar.bars) {
    const top = barBounds.realBounds.y;
    const bottom = top + barBounds.realBounds.h;
    const distance = relY < top ? top - relY : relY > bottom ? relY - bottom : 0;
    if (distance < closestDistance) {
      closestDistance = distance;
      closestBar = barBounds;
    }
  }

  const beatBounds = closestBar?.findBeatAtPos(relX) ?? null;
  if (!beatBounds) return null;

  const beat = beatBounds.beat;
  const staff = beat.voice.bar.staff;
  const editableStringed = isEditableStringedStaff(staff);
  const directNote = boundsLookup.getNoteAtPos(beat, relX, relY) ?? beatBounds.findNoteAtPos(relX, relY);

  if (directNote) {
    return {
      beat,
      string: editableStringed ? directNote.string : null,
      note: directNote
    };
  }

  const firstNote = beat.notes[0] ?? null;
  return {
    beat,
    string: editableStringed ? (firstNote ? firstNote.string : staff.tuning.length) : null,
    note: firstNote
  };
};

const AlphaTabEditor = memo(forwardRef<AlphaTabEditorRef, AlphaTabEditorProps>((props, ref) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const tabCursorRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLElement | null>(null);
  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);
  const barStartTicksRef = useRef<number[]>([]);
  const lastScrolledMasterBarRef = useRef<alphaTab.rendering.MasterBarBounds | null>(null);
  const isPointerDownOnSurfaceRef = useRef(false);
  const midiReloadTimerRef = useRef<number | null>(null);
  const pendingMidiPreserveTickRef = useRef(true);
  const pendingSeekScrollTickRef = useRef<number | null>(null);
  const pendingPostRenderScrollRef = useRef(false);
  const pendingRestoreTickRef = useRef<number | null>(null);
  const pendingRestoreTimeMsRef = useRef<number | null>(null);
  const pendingResumePlaybackRef = useRef(false);
  const pendingSuppressCountInRef = useRef(false);
  const seamlessSwitchInProgressRef = useRef(false);
  const seamlessSwitchTimeoutRef = useRef<number | null>(null);
  const lastKnownTickRef = useRef(0);
  const lastKnownTimeMsRef = useRef(0);
  const midiLoadedSeqRef = useRef(0);
  const seekScrollTimerRef = useRef<number | null>(null);
  const suppressCursorScrollUntilRef = useRef(0);
  const masterVolumeRef = useRef(1);
  const playbackSpeedRef = useRef(1);
  const metronomeVolumeRef = useRef(0);
  const countInVolumeRef = useRef(0);
  const globalTransposeRef = useRef(0);
  const audioModeRef = useRef<AudioPlaybackMode>('classic');
  const externalMediaHandlerRef = useRef<alphaTab.synth.IExternalMediaHandler | null>(null);
  const loopStateRef = useRef<{
    range: { startTick: number; endTick: number } | null;
    isLooping: boolean;
  }>({ range: null, isLooping: false });
  const appliedLoopRangeRef = useRef<{ startTick: number; endTick: number } | null>(null);
  const appliedIsLoopingRef = useRef(false);
  const appliedScoreThemeRef = useRef<ScoreSurfaceMode>(props.scoreTheme ?? 'paper');
  const appliedLayoutModeRef = useRef<ScoreLayoutMode>(props.layoutMode ?? 'page');
  const propsRef = useRef(props);
  useLayoutEffect(() => {
    propsRef.current = props;
  });

  const getCachedSurface = useCallback((container: HTMLDivElement): HTMLElement | null => {
    const cached = surfaceRef.current;
    if (cached && cached.isConnected && container.contains(cached)) {
      return cached;
    }
    const found = container.querySelector('.at-surface') as HTMLElement | null;
    surfaceRef.current = found;
    return found;
  }, []);

  const syncSheetLoopHighlight = useCallback((
    api: alphaTab.AlphaTabApi,
    range: { startTick: number; endTick: number } | null
  ) => {
    if (!range || range.endTick <= range.startTick) {
      api.clearPlaybackRangeHighlight();
      return;
    }

    const barStartTicks = barStartTicksRef.current;
    const primaryTrack = api.tracks[0] ?? api.score?.tracks[0];
    const staff = primaryTrack?.staves[0];
    if (!staff || staff.bars.length === 0 || barStartTicks.length === 0) return;

    const startBar = findBarIndexAtTick(barStartTicks, range.startTick);
    const endBar = Math.max(startBar, findBarIndexAtTick(barStartTicks, Math.max(range.startTick, range.endTick - 1)));
    const startBeats = staff.bars[startBar]?.voices[0]?.beats;
    const endBeats = staff.bars[endBar]?.voices[0]?.beats;
    const startBeat = startBeats?.[0] ?? null;
    const endBeat = endBeats && endBeats.length > 0 ? endBeats[endBeats.length - 1] : null;

    if (startBeat && endBeat && startBeat !== endBeat) {
      api.highlightPlaybackRange(startBeat, endBeat);
    }
  }, []);

  const executeMidiReload = useCallback((preserveTick: boolean, resumePlayback = false) => {
    if (midiReloadTimerRef.current !== null) {
      window.clearTimeout(midiReloadTimerRef.current);
      midiReloadTimerRef.current = null;
    }
    const api = apiRef.current;
    if (!api?.score) return;

    barStartTicksRef.current = computeBarTiming(api.score).barStartTicks;
    const wasPlaying = api.playerState === alphaTab.synth.PlayerState.Playing;
    if (preserveTick) {
      pendingRestoreTickRef.current = api.tickPosition;
    }
    pendingResumePlaybackRef.current = resumePlayback || wasPlaying;
    api.loadMidiForScore();
  }, []);

  const updateTabCursorOverlay = useRef(() => {
    const cursorEl = tabCursorRef.current;
    const api = apiRef.current;
    const container = containerRef.current;
    const selection = propsRef.current.selectedTabCell;

    if (!cursorEl || !api || !container || !selection) {
      if (cursorEl) cursorEl.style.display = 'none';
      return;
    }

    const staff = selection.beat.voice.bar.staff;
    const isTrackRendered = api.tracks.some(track => track === staff.track);
    if (!isTrackRendered || !isEditableStringedStaff(staff) || !staff.showTablature) {
      cursorEl.style.display = 'none';
      return;
    }

    const tabBeatBounds = getTabBeatBounds(api.renderer.boundsLookup, selection.beat);
    if (!tabBeatBounds) {
      cursorEl.style.display = 'none';
      return;
    }

    const barBounds = tabBeatBounds.barBounds;
    const stringCount = staff.tuning.length;
    const scale = api.settings.display.scale || 1;
    const step = stringCount > 1 ? barBounds.realBounds.h / (stringCount - 1) : 14 * scale;
    const lineIndex = Math.max(0, Math.min(stringCount - 1, stringCount - selection.string));
    const firstLineY = barBounds.realBounds.y + getTabFirstLineOffsetY(api);

    const noteBounds = tabBeatBounds.notes?.find(nb => nb.note.string === selection.string) ?? null;
    const centerY =
      noteBounds && noteBounds.noteHeadBounds.h > 0
        ? noteBounds.noteHeadBounds.y + noteBounds.noteHeadBounds.h / 2
        : firstLineY + lineIndex * step;

    const minW = Math.max(20, 22 * scale);
    const boxH = Math.max(15, Math.min(step * 0.96, 18 * scale));

    let centerX = tabBeatBounds.onNotesX;
    let boxW = minW;

    let chordColumnLeft = Number.POSITIVE_INFINITY;
    let chordColumnWidth = 0;
    if (tabBeatBounds.notes && tabBeatBounds.notes.length > 0) {
      for (const nb of tabBeatBounds.notes) {
        if (nb.noteHeadBounds.w > 0) {
          if (nb.noteHeadBounds.x < chordColumnLeft) {
            chordColumnLeft = nb.noteHeadBounds.x;
          }
          if (nb.noteHeadBounds.w > chordColumnWidth) {
            chordColumnWidth = nb.noteHeadBounds.w;
          }
        }
      }
    }

    if (chordColumnWidth > 0 && Number.isFinite(chordColumnLeft)) {
      centerX = chordColumnLeft + chordColumnWidth / 2;
      if (noteBounds && noteBounds.noteHeadBounds.w > 0) {
        boxW = Math.max(minW, noteBounds.noteHeadBounds.w + 10 * scale);
      }
    } else if (selection.beat.isEmpty && tabBeatBounds.onNotesX <= tabBeatBounds.realBounds.x + 2) {
      centerX = tabBeatBounds.realBounds.x + Math.min(26 * scale, tabBeatBounds.realBounds.w / 2);
    }

    const surface = getCachedSurface(container);
    const outerEl = container.parentElement;
    const outerRect = outerEl?.getBoundingClientRect();
    const surfaceRect = surface?.getBoundingClientRect();
    // position: absolute on .tab-edit-cursor is anchored to outerEl's padding box (inside its border).
    const offsetX = surfaceRect && outerRect && outerEl
      ? surfaceRect.left - (outerRect.left + outerEl.clientLeft)
      : 0;
    const offsetY = surfaceRect && outerRect && outerEl
      ? surfaceRect.top - (outerRect.top + outerEl.clientTop)
      : 0;

    cursorEl.style.display = 'block';
    cursorEl.style.transform = `translate3d(${offsetX + centerX - boxW / 2}px, ${offsetY + centerY - boxH / 2}px, 0)`;
    cursorEl.style.width = `${boxW}px`;
    cursorEl.style.height = `${boxH}px`;
  });

  useLayoutEffect(() => {
    updateTabCursorOverlay.current();
  }, [props.selectedTabCell, props.isMultiDigitPending]);

  useEffect(() => {
    const container = containerRef.current;
    const tabCursorEl = tabCursorRef.current;
    if (!container) return;

    let isDisposed = false;
    const scrollElement = container.closest('.editor-container') as HTMLElement | null;
    const surfaceContainer = container.parentElement;

    const settings = new alphaTab.Settings();
    settings.core.fontDirectory = assetPath('alphatab/font/');
    settings.core.includeNoteBounds = true;
    settings.core.logLevel = import.meta.env.DEV ? alphaTab.LogLevel.Warning : alphaTab.LogLevel.Error;

    settings.player.playerMode = alphaTab.PlayerMode.EnabledAutomatic;
    settings.player.soundFont = assetPath('alphatab/soundfont/sonivox.sf3');
    settings.player.enableCursor = true;
    settings.player.enableAnimatedBeatCursor = false;
    settings.player.enableElementHighlighting = true;
    settings.player.enablePlaybackRangeSelection = true;
    settings.player.resetPlaybackRangeOnClick = false;
    if (scrollElement) {
      settings.player.scrollElement = scrollElement;
    }
    settings.player.scrollMode = alphaTab.ScrollMode.OffScreen;
    settings.player.scrollOffsetY = -56;
    settings.player.scrollSpeed = 180;
    settings.player.nativeBrowserSmoothScroll = true;
    settings.player.positionUpdateIntervalInMilliseconds = 16;

    settings.importer.beatTextAsLyrics = true;

    const initialScoreTheme: ScoreSurfaceMode = propsRef.current.scoreTheme ?? 'paper';
    const initialLayoutMode: ScoreLayoutMode = propsRef.current.layoutMode ?? 'page';
    appliedScoreThemeRef.current = initialScoreTheme;
    appliedLayoutModeRef.current = initialLayoutMode;
    applyModernScoreStyle(settings, initialScoreTheme, initialLayoutMode);
    if (propsRef.current.initialZoom && propsRef.current.initialZoom !== 1) {
      settings.display.scale = propsRef.current.initialZoom;
    }
    if (propsRef.current.initialMasterVolume !== undefined) {
      masterVolumeRef.current = Math.max(0, Math.min(1, propsRef.current.initialMasterVolume));
    }

    const api = new alphaTab.AlphaTabApi(container, settings);

    api.customCursorHandler = {
      onAttach: () => undefined,
      onDetach: () => undefined,
      placeBarCursor: (barCursor, beatBounds) => {
        const barBounds = beatBounds.barBounds.masterBarBounds.visualBounds;
        barCursor.stopAnimation();
        barCursor.setBounds(barBounds.x, barBounds.y, barBounds.w, barBounds.h);
      },
      placeBeatCursor: (beatCursor, beatBounds, startBeatX) => {
        const barBounds = beatBounds.barBounds.masterBarBounds.visualBounds;
        beatCursor.stopAnimation();
        beatCursor.transitionToX(0, startBeatX);
        beatCursor.setBounds(startBeatX, barBounds.y, 4, barBounds.h);
      },
      transitionBeatCursor: (beatCursor, beatBounds, startBeatX) => {
        const barBounds = beatBounds.barBounds.masterBarBounds.visualBounds;
        beatCursor.stopAnimation();
        beatCursor.transitionToX(0, startBeatX);
        beatCursor.setBounds(startBeatX, barBounds.y, 4, barBounds.h);
      }
    };

    const shouldIgnoreCursorScroll = (beatBounds: alphaTab.rendering.BeatBounds) => {
      if (pendingPostRenderScrollRef.current) return true;
      if (performance.now() < suppressCursorScrollUntilRef.current) return true;

      const pendingTick = pendingSeekScrollTickRef.current;
      if (pendingTick === null) return false;

      const beatTick = getBeatPlaybackTick(beatBounds.beat, barStartTicksRef.current);
      const beatEndTick = beatTick + Math.max(1, beatBounds.beat.playbackDuration || 1);
      return pendingTick < beatTick || pendingTick >= beatEndTick;
    };

    const scrollBeatIntoView = (beatBounds: alphaTab.rendering.BeatBounds, force = false) => {
      if (shouldIgnoreCursorScroll(beatBounds)) return;
      if (!scrollElement || !surfaceContainer) return;

      const isHorizontal = appliedLayoutModeRef.current === 'horizontal';
      const masterBarBounds = beatBounds.barBounds.masterBarBounds;
      const barBounds = masterBarBounds.realBounds;

      if (isHorizontal) {
        const leadAnchor = Math.min(200, Math.max(48, scrollElement.clientWidth * 0.24));
        const barLeft = surfaceContainer.offsetLeft + barBounds.x;
        const beatX = surfaceContainer.offsetLeft + beatBounds.onNotesX;
        const visibleLeft = scrollElement.scrollLeft;
        const visibleRight = visibleLeft + scrollElement.clientWidth;
        const isNewBar = lastScrolledMasterBarRef.current !== masterBarBounds;
        const isWideBarBeatOutOfView =
          barBounds.w > scrollElement.clientWidth * 0.65 &&
          (beatX < visibleLeft + 40 || beatX > visibleRight - 72);

        if (!force && !isNewBar && !isWideBarBeatOutOfView) {
          pendingSeekScrollTickRef.current = null;
          return;
        }
        lastScrolledMasterBarRef.current = masterBarBounds;

        const targetAnchorX = isWideBarBeatOutOfView && !isNewBar && !force ? beatX : barLeft;
        const nextLeft = Math.max(0, targetAnchorX - leadAnchor);

        const barTop = surfaceContainer.offsetTop + barBounds.y;
        const barBottom = barTop + barBounds.h;
        const visibleTop = scrollElement.scrollTop;
        const visibleBottom = visibleTop + scrollElement.clientHeight;
        const nextTop =
          force || (barBounds.h < scrollElement.clientHeight && (barTop < visibleTop + 20 || barBottom > visibleBottom - 20))
            ? Math.max(0, barTop - 20)
            : scrollElement.scrollTop;

        if (nextTop !== scrollElement.scrollTop || nextLeft !== scrollElement.scrollLeft) {
          scrollElement.scrollTo({
            top: nextTop,
            left: nextLeft,
            behavior: force ? 'auto' : 'smooth'
          });
        }

        pendingSeekScrollTickRef.current = null;
        return;
      }

      if (!force && lastScrolledMasterBarRef.current === masterBarBounds) {
        pendingSeekScrollTickRef.current = null;
        return;
      }
      lastScrolledMasterBarRef.current = masterBarBounds;

      const verticalPadding = 56;
      const horizontalPadding = 32;
      const barTop = surfaceContainer.offsetTop + barBounds.y;
      const barBottom = barTop + barBounds.h;
      const visibleTop = scrollElement.scrollTop;
      const visibleBottom = visibleTop + scrollElement.clientHeight;
      const barLeft = surfaceContainer.offsetLeft + barBounds.x;
      const barRight = barLeft + barBounds.w;
      const visibleLeft = scrollElement.scrollLeft;
      const visibleRight = visibleLeft + scrollElement.clientWidth;

      const nextTop = force || barTop < visibleTop + verticalPadding || barBottom > visibleBottom - verticalPadding
        ? Math.max(0, barTop - verticalPadding)
        : scrollElement.scrollTop;
      const nextLeft = force || barLeft < visibleLeft + horizontalPadding || barRight > visibleRight - horizontalPadding
        ? Math.max(0, barLeft - horizontalPadding)
        : scrollElement.scrollLeft;

      if (nextTop !== scrollElement.scrollTop || nextLeft !== scrollElement.scrollLeft) {
        scrollElement.scrollTo({
          top: nextTop,
          left: nextLeft,
          behavior: force ? 'auto' : 'smooth'
        });
      }

      pendingSeekScrollTickRef.current = null;
    };

    api.customScrollHandler = {
      forceScrollTo: (currentBeatBounds) => {
        scrollBeatIntoView(currentBeatBounds, true);
      },
      onBeatCursorUpdating: (startBeat) => {
        scrollBeatIntoView(startBeat);
      }
    };

    apiRef.current = api;

    api.scoreLoaded.on((score) => {
      if (isDisposed) return;
      lastScrolledMasterBarRef.current = null;
      barStartTicksRef.current = computeBarTiming(score).barStartTicks;
      propsRef.current.onScoreLoaded?.(score);
    });

    api.error.on((error) => {
      if (isDisposed) return;
      propsRef.current.onError?.(error);
    });

    const clearSeamlessSwitch = () => {
      seamlessSwitchInProgressRef.current = false;
      if (seamlessSwitchTimeoutRef.current !== null) {
        window.clearTimeout(seamlessSwitchTimeoutRef.current);
        seamlessSwitchTimeoutRef.current = null;
      }
    };

    const applyStudioExternalMediaSetup = () => {
      if (isDisposed || audioModeRef.current !== 'studio' || !api.player) return;
      api.metronomeVolume = 0;
      api.countInVolume = 0;
      const out = api.player.output as alphaTab.synth.IExternalMediaSynthOutput | null;
      if (out && externalMediaHandlerRef.current) {
        out.handler = externalMediaHandlerRef.current;
      }
      // Install our 1:1 identity sync point AFTER alphaTab's loadMidiForScore() finishes
      // (otherwise loadMidiForScore's trailing player.updateSyncPoints([]) overwrites it!).
      const sp = new alphaTab.synth.BackingTrackSyncPoint();
      sp.masterBarIndex = 0;
      sp.masterBarOccurence = 0;
      sp.synthTime = 0;
      sp.syncTime = 0;
      sp.synthTick = 0;
      sp.synthBpm = api.score?.tempo || 120;
      sp.syncBpm = api.score?.tempo || 120;
      api.player.updateSyncPoints([sp]);
    };

    const tryCompletePendingRestoreAndResume = () => {
      if (isDisposed) return;

      const restoreTick = pendingRestoreTickRef.current;
      const restoreTimeMs = pendingRestoreTimeMsRef.current;
      const shouldResume = pendingResumePlaybackRef.current;

      if (restoreTick === null && restoreTimeMs === null && !shouldResume) {
        return;
      }

      // When switching back to MIDI WorkerPlayer, wait until BOTH SoundFont and MIDI are ready!
      if (audioModeRef.current === 'classic' && !api.isReadyForPlayback) {
        return;
      }

      pendingRestoreTickRef.current = null;
      pendingRestoreTimeMsRef.current = null;
      pendingResumePlaybackRef.current = false;

      const suppressCountIn = pendingSuppressCountInRef.current;
      pendingSuppressCountInRef.current = false;

      suppressCursorScrollUntilRef.current = performance.now() + 250;

      if (audioModeRef.current === 'studio') {
        applyStudioExternalMediaSetup();
        if (suppressCountIn && externalMediaHandlerRef.current && 'suppressNextCountIn' in externalMediaHandlerRef.current) {
          (externalMediaHandlerRef.current as unknown as { suppressNextCountIn: () => void }).suppressNextCountIn();
        }
        if (restoreTick !== null) {
          api.tickPosition = restoreTick;
        }
        if (restoreTimeMs !== null && externalMediaHandlerRef.current) {
          externalMediaHandlerRef.current.seekTo(restoreTimeMs);
        }
        if (shouldResume) {
          api.play();
        } else {
          clearSeamlessSwitch();
        }
      } else {
        // Re-apply track mute/solo/volume & transpose to the freshly initialized MIDI worker
        if (api.score) {
          for (const track of api.score.tracks) {
            api.changeTrackVolume([track], track.playbackInfo.volume / 16);
            api.changeTrackMute([track], track.playbackInfo.isMute);
            api.changeTrackSolo([track], track.playbackInfo.isSolo);
          }
        }
        if (api.player) {
          const semitones = globalTransposeRef.current;
          for (let ch = 0; ch < 16; ch++) {
            if (ch === 9) continue;
            api.player.setChannelTranspositionPitch(ch, semitones);
          }
        }
        if (restoreTick !== null) {
          api.tickPosition = restoreTick;
        }
        if (shouldResume) {
          const savedCountIn = countInVolumeRef.current;
          if (suppressCountIn && savedCountIn > 0) {
            api.countInVolume = 0;
          }
          api.play();
          if (suppressCountIn && savedCountIn > 0) {
            window.setTimeout(() => {
              if (!isDisposed && apiRef.current === api && audioModeRef.current === 'classic') {
                api.countInVolume = countInVolumeRef.current;
              }
            }, 140);
          }
        } else {
          clearSeamlessSwitch();
        }
      }
    };

    api.midiLoaded.on(() => {
      if (isDisposed) return;
      const loadSeq = ++midiLoadedSeqRef.current;

      api.masterVolume = masterVolumeRef.current;
      api.playbackSpeed = playbackSpeedRef.current;

      const applyLoopSettings = () => {
        const { isLooping, range } = loopStateRef.current;
        const desiredRange =
          isLooping && range && range.endTick > range.startTick
            ? { startTick: range.startTick, endTick: range.endTick }
            : null;
        appliedIsLoopingRef.current = isLooping;
        appliedLoopRangeRef.current = desiredRange;
        api.isLooping = isLooping;
        if (desiredRange) {
          const pr = new alphaTab.synth.PlaybackRange();
          pr.startTick = desiredRange.startTick;
          pr.endTick = desiredRange.endTick;
          api.playbackRange = pr;
        } else {
          api.playbackRange = null;
        }
      };

      if (audioModeRef.current === 'studio') {
        // ExternalMediaPlayer triggers midiLoaded synchronously INSIDE loadMidiForScore(),
        // BEFORE loadMidiForScore() executes its own trailing player.updateSyncPoints([]).
        // Deferring setup + seek + play to a microtask lets loadMidiForScore() finish cleanly
        // so our sync point, seek position, and playback are never reset back to 0!
        api.metronomeVolume = 0;
        api.countInVolume = 0;
        queueMicrotask(() => {
          if (isDisposed || apiRef.current !== api || midiLoadedSeqRef.current !== loadSeq) return;
          if (audioModeRef.current !== 'studio') return;
          applyStudioExternalMediaSetup();
          applyLoopSettings();
          tryCompletePendingRestoreAndResume();
        });
      } else {
        api.metronomeVolume = metronomeVolumeRef.current;
        api.countInVolume = countInVolumeRef.current;
        if (api.player) {
          const semitones = globalTransposeRef.current;
          for (let ch = 0; ch < 16; ch++) {
            if (ch === 9) continue; // Never pitch-shift MIDI percussion channel 10 (0-based 9)
            api.player.setChannelTranspositionPitch(ch, semitones);
          }
        }
        applyLoopSettings();
        tryCompletePendingRestoreAndResume();
      }
    });

    api.playerReady.on(() => {
      if (isDisposed) return;
      if (audioModeRef.current === 'classic') {
        tryCompletePendingRestoreAndResume();
      }
    });

    api.playerStateChanged.on((args) => {
      if (isDisposed) return;
      const playing = args.state === alphaTab.synth.PlayerState.Playing;
      if (playing) {
        clearSeamlessSwitch();
      } else if (seamlessSwitchInProgressRef.current) {
        // Keep Play UI active during the brief MIDI <-> Studio Engine handoff
        return;
      } else {
        propsRef.current.onActiveBeatsChanged?.([]);
      }
      propsRef.current.onPlaybackStatusChanged?.(playing);
    });

    api.activeBeatsChanged.on((args) => {
      if (isDisposed) return;
      propsRef.current.onActiveBeatsChanged?.(args.activeBeats);
    });

    api.playerFinished.on(() => {
      if (isDisposed) return;
      propsRef.current.onPlayerFinished?.();
    });

    api.playbackRangeChanged.on((args) => {
      if (isDisposed) return;
      const pr = args.playbackRange;
      if (!pr || pr.endTick <= pr.startTick) {
        if (appliedLoopRangeRef.current !== null) {
          appliedLoopRangeRef.current = null;
          propsRef.current.onSheetPlaybackRangeSelected?.(null);
        }
        return;
      }
      const applied = appliedLoopRangeRef.current;
      if (applied && applied.startTick === pr.startTick && applied.endTick === pr.endTick) {
        return;
      }
      appliedLoopRangeRef.current = { startTick: pr.startTick, endTick: pr.endTick };
      propsRef.current.onSheetPlaybackRangeSelected?.({
        startTick: pr.startTick,
        endTick: pr.endTick
      });
    });

    const handleSurfaceMouseDown = (event: MouseEvent) => {
      if (isDisposed || event.button !== 0) return;
      const surface = getCachedSurface(container);
      if (!surface) return;
      if (event.target instanceof Node && !surface.contains(event.target)) {
        if (loopStateRef.current.range !== null) {
          propsRef.current.onSheetPlaybackRangeSelected?.(null);
        }
        return;
      }

      isPointerDownOnSurfaceRef.current = true;
      const surfaceRect = surface.getBoundingClientRect();
      const relX = event.clientX - surfaceRect.left;
      const relY = event.clientY - surfaceRect.top;
      const hit = resolvePointerToTabCell(
        api.renderer.boundsLookup,
        relX,
        relY,
        getTabFirstLineOffsetY(api)
      );
      if (!hit) {
        if (loopStateRef.current.range !== null) {
          propsRef.current.onSheetPlaybackRangeSelected?.(null);
        }
        return;
      }

      if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
        document.activeElement.blur();
      }

      if (propsRef.current.onTabCellSelect) {
        propsRef.current.onTabCellSelect(hit);
      } else {
        propsRef.current.onBeatClick?.(hit.beat);
      }
    };

    const handleScrollBackdropMouseDown = (event: MouseEvent) => {
      if (isDisposed || event.button !== 0 || !scrollElement) return;
      if (event.target !== scrollElement) return;
      // Ignore scrollbar clicks on the scroll container
      if (event.offsetX >= scrollElement.clientWidth || event.offsetY >= scrollElement.clientHeight) {
        return;
      }
      if (loopStateRef.current.range !== null) {
        propsRef.current.onSheetPlaybackRangeSelected?.(null);
      }
    };

    const handleWindowMouseUp = () => {
      if (!isPointerDownOnSurfaceRef.current) return;
      isPointerDownOnSurfaceRef.current = false;
      if (isDisposed) return;
      const { isLooping, range } = loopStateRef.current;
      if (isLooping && range && range.endTick > range.startTick) {
        window.requestAnimationFrame(() => {
          if (isDisposed || isPointerDownOnSurfaceRef.current) return;
          const current = loopStateRef.current;
          if (current.isLooping && current.range && current.range.endTick > current.range.startTick) {
            syncSheetLoopHighlight(api, current.range);
          }
        });
      }
    };

    const handleHorizontalWheel = (event: WheelEvent) => {
      if (isDisposed || !scrollElement) return;
      if (appliedLayoutModeRef.current !== 'horizontal') return;
      if (event.ctrlKey || event.metaKey) return;
      if (event.deltaY === 0 || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      if (scrollElement.scrollWidth <= scrollElement.clientWidth + 2) return;
      if (scrollElement.scrollHeight > scrollElement.clientHeight + 6) return;

      event.preventDefault();
      scrollElement.scrollLeft += event.deltaY;
    };

    container.addEventListener('mousedown', handleSurfaceMouseDown);
    scrollElement?.addEventListener('mousedown', handleScrollBackdropMouseDown);
    scrollElement?.addEventListener('wheel', handleHorizontalWheel, { passive: false });
    window.addEventListener('mouseup', handleWindowMouseUp);

    api.beatMouseDown.on((beat) => {
      if (isDisposed || propsRef.current.onTabCellSelect) return;
      propsRef.current.onBeatClick?.(beat);
    });

    api.postRenderFinished.on(() => {
      if (isDisposed) return;

      surfaceRef.current = container.querySelector('.at-surface') as HTMLElement | null;
      lastScrolledMasterBarRef.current = null;
      updateTabCursorOverlay.current();

      if (!isPointerDownOnSurfaceRef.current) {
        const { isLooping, range } = loopStateRef.current;
        if (isLooping && range && range.endTick > range.startTick) {
          syncSheetLoopHighlight(api, range);
        }
      }

      if (!pendingPostRenderScrollRef.current) return;

      pendingPostRenderScrollRef.current = false;
      const pendingTick = pendingSeekScrollTickRef.current;
      api.scrollToCursor();

      if (pendingTick !== null && pendingSeekScrollTickRef.current === pendingTick) {
        if (seekScrollTimerRef.current !== null) {
          window.clearTimeout(seekScrollTimerRef.current);
        }
        seekScrollTimerRef.current = window.setTimeout(() => {
          seekScrollTimerRef.current = null;
          if (pendingSeekScrollTickRef.current === pendingTick) {
            pendingSeekScrollTickRef.current = null;
            apiRef.current?.scrollToCursor();
          }
        }, 120);
      }
    });

    api.playerPositionChanged.on((args) => {
      if (isDisposed) return;
      if (seamlessSwitchInProgressRef.current && pendingRestoreTickRef.current !== null) {
        return;
      }
      lastKnownTickRef.current = args.currentTick;
      lastKnownTimeMsRef.current = args.currentTime;
      propsRef.current.onPositionChanged?.(args);
    });

    return () => {
      isDisposed = true;
      isPointerDownOnSurfaceRef.current = false;
      container.removeEventListener('mousedown', handleSurfaceMouseDown);
      scrollElement?.removeEventListener('mousedown', handleScrollBackdropMouseDown);
      scrollElement?.removeEventListener('wheel', handleHorizontalWheel);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      if (midiReloadTimerRef.current !== null) {
        window.clearTimeout(midiReloadTimerRef.current);
        midiReloadTimerRef.current = null;
      }
      if (seekScrollTimerRef.current !== null) {
        window.clearTimeout(seekScrollTimerRef.current);
        seekScrollTimerRef.current = null;
      }
      surfaceRef.current = null;
      lastScrolledMasterBarRef.current = null;
      pendingSeekScrollTickRef.current = null;
      pendingPostRenderScrollRef.current = false;
      pendingRestoreTickRef.current = null;
      pendingRestoreTimeMsRef.current = null;
      pendingResumePlaybackRef.current = false;
      pendingSuppressCountInRef.current = false;
      seamlessSwitchInProgressRef.current = false;
      if (seamlessSwitchTimeoutRef.current !== null) {
        window.clearTimeout(seamlessSwitchTimeoutRef.current);
        seamlessSwitchTimeoutRef.current = null;
      }
      barStartTicksRef.current = [];
      if (tabCursorEl) {
        tabCursorEl.style.display = 'none';
      }
      api.destroy();
      apiRef.current = null;
    };
  }, [getCachedSurface, syncSheetLoopHighlight]);

  useEffect(() => {
    const nextTheme: ScoreSurfaceMode = props.scoreTheme ?? 'paper';
    const api = apiRef.current;
    if (!api || appliedScoreThemeRef.current === nextTheme) return;
    appliedScoreThemeRef.current = nextTheme;
    applyScoreSurfaceColors(api.settings.display.resources, nextTheme);
    api.updateSettings();
    if (api.score) {
      api.render();
    }
  }, [props.scoreTheme]);

  useEffect(() => {
    const nextLayout: ScoreLayoutMode = props.layoutMode ?? 'page';
    const api = apiRef.current;
    if (!api || appliedLayoutModeRef.current === nextLayout) return;
    appliedLayoutModeRef.current = nextLayout;
    applyModernScoreLayout(api.settings.display, nextLayout);
    lastScrolledMasterBarRef.current = null;
    api.updateSettings();
    if (api.score) {
      pendingSeekScrollTickRef.current = api.tickPosition;
      pendingPostRenderScrollRef.current = true;
      api.render();
    }
  }, [props.layoutMode]);

  useImperativeHandle(ref, () => ({
    loadScore: (data: unknown, trackIndices?: number[]) => {
      if (midiReloadTimerRef.current !== null) {
        window.clearTimeout(midiReloadTimerRef.current);
        midiReloadTimerRef.current = null;
      }
      lastScrolledMasterBarRef.current = null;
      pendingPostRenderScrollRef.current = false;
      pendingRestoreTickRef.current = null;
      pendingRestoreTimeMsRef.current = null;
      pendingResumePlaybackRef.current = false;
      pendingSuppressCountInRef.current = false;
      seamlessSwitchInProgressRef.current = false;
      lastKnownTickRef.current = 0;
      lastKnownTimeMsRef.current = 0;
      appliedLoopRangeRef.current = null;
      appliedIsLoopingRef.current = false;
      apiRef.current?.load(data, trackIndices);
    },
    clearScore: () => {
      const api = apiRef.current;
      if (!api) return;
      if (midiReloadTimerRef.current !== null) {
        window.clearTimeout(midiReloadTimerRef.current);
        midiReloadTimerRef.current = null;
      }
      if (seekScrollTimerRef.current !== null) {
        window.clearTimeout(seekScrollTimerRef.current);
        seekScrollTimerRef.current = null;
      }
      lastScrolledMasterBarRef.current = null;
      pendingSeekScrollTickRef.current = null;
      pendingPostRenderScrollRef.current = false;
      pendingRestoreTickRef.current = null;
      pendingRestoreTimeMsRef.current = null;
      pendingResumePlaybackRef.current = false;
      pendingSuppressCountInRef.current = false;
      seamlessSwitchInProgressRef.current = false;
      lastKnownTickRef.current = 0;
      lastKnownTimeMsRef.current = 0;
      appliedLoopRangeRef.current = null;
      appliedIsLoopingRef.current = false;
      barStartTicksRef.current = [];
      if (tabCursorRef.current) {
        tabCursorRef.current.style.display = 'none';
      }
      api.stop();
      api.tickPosition = 0;
    },
    playPause: () => {
      const api = apiRef.current;
      if (!api) return;
      if (midiReloadTimerRef.current !== null) {
        const isCurrentlyPlaying = api.playerState === alphaTab.synth.PlayerState.Playing;
        executeMidiReload(pendingMidiPreserveTickRef.current, !isCurrentlyPlaying);
        return;
      }
      api.playPause();
    },
    stop: () => {
      apiRef.current?.stop();
    },
    renderTracks: (tracks: alphaTab.model.Track[]) => {
      apiRef.current?.renderTracks(tracks);
    },
    applyDisplaySettings: ({ showStandardNotation, showTablature, rhythmMode, tracks, render = true }) => {
      const api = apiRef.current;
      if (!api?.score) return;

      if (showStandardNotation !== undefined || showTablature !== undefined) {
        api.score.tracks.forEach(track => {
          track.staves.forEach(staff => {
            const supportsTab = staff.isStringed && !staff.isPercussion;
            if (showStandardNotation !== undefined) {
              staff.showStandardNotation = supportsTab ? showStandardNotation : true;
            }
            if (showTablature !== undefined) {
              staff.showTablature = supportsTab ? showTablature : false;
            }
          });
        });
      }

      if (rhythmMode !== undefined && api.settings.notation.rhythmMode !== rhythmMode) {
        api.settings.notation.rhythmMode = rhythmMode;
        api.updateSettings();
      }

      if (!render) return;

      if (tracks?.length) {
        api.renderTracks(tracks);
      } else {
        api.render();
      }
    },
    setNotationVisibility: (showStandardNotation: boolean, showTablature: boolean, tracks?: alphaTab.model.Track[]) => {
      const api = apiRef.current;
      if (!api?.score) return;

      api.score.tracks.forEach(track => {
        track.staves.forEach(staff => {
          const supportsTab = staff.isStringed && !staff.isPercussion;
          staff.showStandardNotation = supportsTab ? showStandardNotation : true;
          staff.showTablature = supportsTab ? showTablature : false;
        });
      });

      if (tracks?.length) {
        api.renderTracks(tracks);
      } else {
        api.render();
      }
    },
    setTabRhythmMode: (rhythmMode: alphaTab.TabRhythmMode, tracks?: alphaTab.model.Track[]) => {
      const api = apiRef.current;
      if (!api?.score) return;

      if (api.settings.notation.rhythmMode !== rhythmMode) {
        api.settings.notation.rhythmMode = rhythmMode;
        api.updateSettings();
      }

      if (tracks?.length) {
        api.renderTracks(tracks);
      } else {
        api.render();
      }
    },
    setScoreTheme: (mode: ScoreSurfaceMode, render = true) => {
      appliedScoreThemeRef.current = mode;
      const api = apiRef.current;
      if (!api) return;
      applyScoreSurfaceColors(api.settings.display.resources, mode);
      api.updateSettings();
      if (render && api.score) {
        api.render();
      }
    },
    setLayoutMode: (mode: ScoreLayoutMode, render = true) => {
      const api = apiRef.current;
      if (!api || appliedLayoutModeRef.current === mode) return;
      appliedLayoutModeRef.current = mode;
      applyModernScoreLayout(api.settings.display, mode);
      lastScrolledMasterBarRef.current = null;
      api.updateSettings();
      if (render && api.score) {
        pendingSeekScrollTickRef.current = api.tickPosition;
        pendingPostRenderScrollRef.current = true;
        api.render();
      }
    },
    setZoom: (zoom: number) => {
      const api = apiRef.current;
      if (api && api.settings.display.scale !== zoom) {
        api.settings.display.scale = zoom;
        api.updateSettings();
        api.render();
      }
    },
    setPlaybackSpeed: (speed: number) => {
      playbackSpeedRef.current = speed;
      if (apiRef.current) {
        apiRef.current.playbackSpeed = speed;
      }
    },
    setMasterVolume: (volume: number) => {
      const clamped = Math.max(0, Math.min(1, volume));
      masterVolumeRef.current = clamped;
      if (apiRef.current) {
        apiRef.current.masterVolume = clamped;
      }
    },
    setGlobalTranspose: (semitones: number) => {
      const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
      globalTransposeRef.current = clamped;
      if (audioModeRef.current === 'studio') return;
      const player = apiRef.current?.player;
      if (player) {
        for (let ch = 0; ch < 16; ch++) {
          if (ch === 9) continue;
          player.setChannelTranspositionPitch(ch, clamped);
        }
      }
    },
    setLoopRange: (range: { startTick: number; endTick: number } | null, isLooping: boolean) => {
      loopStateRef.current = { range, isLooping };
      const api = apiRef.current;
      if (!api) return;

      const desiredRange =
        isLooping && range && range.endTick > range.startTick
          ? { startTick: range.startTick, endTick: range.endTick }
          : null;

      if (appliedIsLoopingRef.current !== isLooping) {
        appliedIsLoopingRef.current = isLooping;
        api.isLooping = isLooping;
      }

      if (!rangesEqual(appliedLoopRangeRef.current, desiredRange)) {
        appliedLoopRangeRef.current = desiredRange;
        if (desiredRange) {
          const pr = new alphaTab.synth.PlaybackRange();
          pr.startTick = desiredRange.startTick;
          pr.endTick = desiredRange.endTick;
          api.playbackRange = pr;
          if (!isPointerDownOnSurfaceRef.current) {
            syncSheetLoopHighlight(api, desiredRange);
          }
        } else {
          api.playbackRange = null;
          api.clearPlaybackRangeHighlight();
        }
      }
    },
    setMetronomeVolume: (volume: number) => {
      metronomeVolumeRef.current = volume;
      if (apiRef.current && audioModeRef.current !== 'studio') {
        apiRef.current.metronomeVolume = volume;
      }
    },
    setCountInVolume: (volume: number) => {
      countInVolumeRef.current = volume;
      if (apiRef.current && audioModeRef.current !== 'studio') {
        apiRef.current.countInVolume = volume;
      }
    },
    seekToTick: (tick: number, options?: { scrollToCursor?: boolean; waitForRender?: boolean }) => {
      const api = apiRef.current;
      if (!api) return;

      if (seekScrollTimerRef.current !== null) {
        window.clearTimeout(seekScrollTimerRef.current);
        seekScrollTimerRef.current = null;
      }

      const shouldScroll = options?.scrollToCursor !== false;
      const waitForRender = shouldScroll && Boolean(options?.waitForRender);
      lastScrolledMasterBarRef.current = null;
      pendingSeekScrollTickRef.current = shouldScroll ? tick : null;
      pendingPostRenderScrollRef.current = waitForRender;
      suppressCursorScrollUntilRef.current = shouldScroll ? 0 : performance.now() + 250;
      lastKnownTickRef.current = tick;
      api.tickPosition = tick;

      if (shouldScroll && !waitForRender) {
        seekScrollTimerRef.current = window.setTimeout(() => {
          seekScrollTimerRef.current = null;
          if (pendingSeekScrollTickRef.current === tick) {
            pendingSeekScrollTickRef.current = null;
            apiRef.current?.scrollToCursor();
          }
        }, 120);
      }
    },
    reloadMidi: (preserveTick = true, immediate = false) => {
      const api = apiRef.current;
      if (!api?.score) return;

      const isPlaying = api.playerState === alphaTab.synth.PlayerState.Playing;
      if (immediate || isPlaying) {
        executeMidiReload(preserveTick, false);
        return;
      }

      pendingMidiPreserveTickRef.current = preserveTick;
      if (midiReloadTimerRef.current !== null) {
        window.clearTimeout(midiReloadTimerRef.current);
      }
      midiReloadTimerRef.current = window.setTimeout(() => {
        midiReloadTimerRef.current = null;
        executeMidiReload(pendingMidiPreserveTickRef.current, false);
      }, 220);
    },
    refreshBarTiming: (nextBarStartTicks?: number[]) => {
      if (nextBarStartTicks) {
        barStartTicksRef.current = nextBarStartTicks;
        return;
      }
      const api = apiRef.current;
      if (api?.score) {
        barStartTicksRef.current = computeBarTiming(api.score).barStartTicks;
      }
    },
    setAudioPlaybackMode: (
      mode: AudioPlaybackMode,
      externalMediaHandler?: alphaTab.synth.IExternalMediaHandler
    ) => {
      const api = apiRef.current;
      if (externalMediaHandler !== undefined) {
        externalMediaHandlerRef.current = externalMediaHandler;
      }
      if (!api) {
        if (mode === 'classic') {
          externalMediaHandlerRef.current?.pause();
        }
        audioModeRef.current = mode;
        return;
      }

      const desiredPlayerMode =
        mode === 'studio'
          ? alphaTab.PlayerMode.EnabledExternalMedia
          : alphaTab.PlayerMode.EnabledAutomatic;

      if (audioModeRef.current === mode && api.settings.player.playerMode === desiredPlayerMode) {
        if (mode === 'studio' && api.player && externalMediaHandlerRef.current) {
          const out = api.player.output as alphaTab.synth.IExternalMediaSynthOutput | null;
          if (out) out.handler = externalMediaHandlerRef.current;
        }
        return;
      }

      type ExtendedHandler = alphaTab.synth.IExternalMediaHandler & {
        isCurrentlyPlaying?: () => boolean;
        getCurrentPositionMs?: () => number;
        suppressNextCountIn?: () => void;
      };
      const extHandler = externalMediaHandlerRef.current as ExtendedHandler | null;

      // Sync latest ExternalMedia hardware clock into alphaTab right before capturing tick
      if (audioModeRef.current === 'studio' && extHandler?.getCurrentPositionMs && api.player) {
        const out = api.player.output as alphaTab.synth.IExternalMediaSynthOutput | null;
        if (out && typeof out.updatePosition === 'function') {
          out.updatePosition(extHandler.getCurrentPositionMs());
        }
      }

      const handlerPlaying = Boolean(extHandler?.isCurrentlyPlaying?.());
      const wasPlaying =
        api.playerState === alphaTab.synth.PlayerState.Playing || handlerPlaying;
      const liveTick = api.tickPosition;
      const preserveTick = liveTick > 0 ? liveTick : lastKnownTickRef.current;

      // Capture exact 1.0x song time in ms for BOTH directions:
      // - From Studio Engine: HybridStemPlayer hardware clock (already 1.0x song ms)
      // - From MIDI: alphaTab currentTime is divided by playbackSpeed, so multiply back to 1.0x ms!
      let preserveTimeMs: number | null = null;
      if (audioModeRef.current === 'studio' && extHandler?.getCurrentPositionMs) {
        preserveTimeMs = extHandler.getCurrentPositionMs();
      } else {
        const midiTimeMs = api.timePosition > 0 ? api.timePosition : lastKnownTimeMsRef.current;
        if (Number.isFinite(midiTimeMs) && midiTimeMs > 0) {
          preserveTimeMs = midiTimeMs * playbackSpeedRef.current;
        }
      }

      if (wasPlaying) {
        seamlessSwitchInProgressRef.current = true;
        if (seamlessSwitchTimeoutRef.current !== null) {
          window.clearTimeout(seamlessSwitchTimeoutRef.current);
        }
        seamlessSwitchTimeoutRef.current = window.setTimeout(() => {
          seamlessSwitchTimeoutRef.current = null;
          if (seamlessSwitchInProgressRef.current) {
            seamlessSwitchInProgressRef.current = false;
            const actuallyPlaying = apiRef.current?.playerState === alphaTab.synth.PlayerState.Playing;
            if (!actuallyPlaying) {
              propsRef.current.onPlaybackStatusChanged?.(false);
            }
          }
        }, 3000);
        api.pause();
      }

      // Ensure ExternalMedia handler is silent when leaving Studio Engine
      if (mode === 'classic') {
        extHandler?.pause();
      }

      // Stage restore & resume state BEFORE api.updateSettings(), because ExternalMediaPlayer
      // initializes synchronously and triggers midiLoaded inside updateSettings()!
      if (api.score) {
        pendingRestoreTickRef.current = preserveTick;
        pendingRestoreTimeMsRef.current = mode === 'studio' ? preserveTimeMs : null;
        pendingResumePlaybackRef.current = wasPlaying;
        pendingSuppressCountInRef.current = wasPlaying;
      }

      const seqBefore = midiLoadedSeqRef.current;
      audioModeRef.current = mode;
      api.settings.player.playerMode = desiredPlayerMode;
      api.updateSettings();

      if (mode === 'studio' && api.player && externalMediaHandlerRef.current) {
        const out = api.player.output as alphaTab.synth.IExternalMediaSynthOutput | null;
        if (out) {
          out.handler = externalMediaHandlerRef.current;
        }
      }

      // Only trigger loadMidiForScore manually if updateSettings() did not already trigger it
      // and the new player is already ready (WorkerPlayer triggers it automatically on ready).
      if (api.score && midiLoadedSeqRef.current === seqBefore && api.player?.isReady) {
        api.loadMidiForScore();
      }
    },
    updateExternalMediaPosition: (timeMs: number) => {
      const api = apiRef.current;
      if (!api || audioModeRef.current !== 'studio' || !api.player) return;
      const out = api.player.output as alphaTab.synth.IExternalMediaSynthOutput | null;
      if (out && typeof out.updatePosition === 'function') {
        out.updatePosition(timeMs);
      }
    },
    get api() {
      return apiRef.current;
    }
  }), [executeMidiReload, syncSheetLoopHighlight]);

  const scoreThemeClass = (props.scoreTheme ?? 'paper') === 'dark' ? 'dark-sheet' : 'paper-sheet';
  const layoutClass = (props.layoutMode ?? 'page') === 'horizontal' ? 'horizontal-layout' : 'page-layout';

  return (
    <div className={`at-container ${scoreThemeClass} ${layoutClass}`}>
      <div ref={containerRef}></div>
      <div
        ref={tabCursorRef}
        className={`tab-edit-cursor ${props.isMultiDigitPending ? 'multi-digit-pending' : ''}`}
        aria-hidden="true"
      />
    </div>
  );
}));

AlphaTabEditor.displayName = 'AlphaTabEditor';

export default AlphaTabEditor;
