import { useCallback, useEffect, useLayoutEffect, useRef, useImperativeHandle, forwardRef, memo } from 'react';
import * as alphaTab from '@coderline/alphatab';
import { assetPath } from '../utils/assetPaths';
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

const resolvePointerToTabCell = (
  boundsLookup: alphaTab.rendering.BoundsLookup | null | undefined,
  relX: number,
  relY: number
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
    const hitMargin = Math.max(8, step * 0.65);
    const top = barBounds.realBounds.y - hitMargin;
    const bottom = barBounds.realBounds.y + barBounds.realBounds.h + hitMargin;
    if (relY < top || relY > bottom) continue;

    const clampedY = Math.max(barBounds.realBounds.y, Math.min(barBounds.realBounds.y + barBounds.realBounds.h, relY));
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

      const lineIndex = stringCount > 1
        ? Math.max(0, Math.min(stringCount - 1, Math.round((relY - barBounds.realBounds.y) / step)))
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
  const playerReadyRef = useRef(false);
  const soundFontRequestedRef = useRef(false);
  const soundFontLoadedRequestedRef = useRef(false);
  const midiReloadTimerRef = useRef<number | null>(null);
  const pendingMidiPreserveTickRef = useRef(true);
  const pendingSeekScrollTickRef = useRef<number | null>(null);
  const pendingPostRenderScrollRef = useRef(false);
  const pendingRestoreTickRef = useRef<number | null>(null);
  const pendingResumePlaybackRef = useRef(false);
  const seekScrollTimerRef = useRef<number | null>(null);
  const suppressCursorScrollUntilRef = useRef(0);
  const masterVolumeRef = useRef(1);
  const globalTransposeRef = useRef(0);
  const loopStateRef = useRef<{
    range: { startTick: number; endTick: number } | null;
    isLooping: boolean;
  }>({ range: null, isLooping: false });
  const appliedLoopRangeRef = useRef<{ startTick: number; endTick: number } | null>(null);
  const appliedIsLoopingRef = useRef(false);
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

  const ensureSoundFontLoaded = useCallback(() => {
    soundFontRequestedRef.current = true;
    const api = apiRef.current;
    if (!api || !playerReadyRef.current || soundFontLoadedRequestedRef.current) return;
    soundFontLoadedRequestedRef.current = true;
    api.loadSoundFont(assetPath('alphatab/soundfont/sonivox.sf3'), false);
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

    ensureSoundFontLoaded();
    barStartTicksRef.current = computeBarTiming(api.score).barStartTicks;
    const wasPlaying = api.playerState === alphaTab.synth.PlayerState.Playing;
    if (preserveTick) {
      pendingRestoreTickRef.current = api.tickPosition;
    }
    pendingResumePlaybackRef.current = resumePlayback || wasPlaying;
    api.loadMidiForScore();
  }, [ensureSoundFontLoaded]);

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
    const centerY = barBounds.realBounds.y + lineIndex * step;

    const noteBounds = tabBeatBounds.notes?.find(nb => nb.note.string === selection.string) ?? null;
    const minW = Math.max(20, 22 * scale);
    const boxH = Math.max(15, Math.min(step * 0.96, 18 * scale));

    let centerX = tabBeatBounds.onNotesX;
    let boxW = minW;

    if (noteBounds && noteBounds.noteHeadBounds.w > 0) {
      centerX = noteBounds.noteHeadBounds.x + noteBounds.noteHeadBounds.w / 2;
      boxW = Math.max(minW, noteBounds.noteHeadBounds.w + 10 * scale);
    } else if (selection.beat.isEmpty && tabBeatBounds.onNotesX <= tabBeatBounds.realBounds.x + 2) {
      centerX = tabBeatBounds.realBounds.x + Math.min(26 * scale, tabBeatBounds.realBounds.w / 2);
    }

    const surface = getCachedSurface(container);
    const outerRect = container.parentElement?.getBoundingClientRect();
    const surfaceRect = surface?.getBoundingClientRect();
    const offsetX = surfaceRect && outerRect ? surfaceRect.left - outerRect.left : 0;
    const offsetY = surfaceRect && outerRect ? surfaceRect.top - outerRect.top : 0;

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

    const api = new alphaTab.AlphaTabApi(container, {
      core: {
        fontDirectory: assetPath('alphatab/font/'),
        includeNoteBounds: true,
        logLevel: import.meta.env.DEV ? alphaTab.LogLevel.Warning : alphaTab.LogLevel.Error,
      },
      player: {
        playerMode: alphaTab.PlayerMode.EnabledAutomatic,
        enableCursor: true,
        enableAnimatedBeatCursor: false,
        enableElementHighlighting: true,
        enablePlaybackRangeSelection: true,
        resetPlaybackRangeOnClick: false,
        scrollElement: scrollElement ?? undefined,
        scrollMode: alphaTab.ScrollMode.OffScreen,
        scrollOffsetY: -56,
        scrollSpeed: 180,
        nativeBrowserSmoothScroll: true,
        positionUpdateIntervalInMilliseconds: 16,
      },
      display: {
        layoutMode: alphaTab.LayoutMode.Page,
      },
      importer: {
        beatTextAsLyrics: true,
      }
    });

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

      const masterBarBounds = beatBounds.barBounds.masterBarBounds;
      if (!force && lastScrolledMasterBarRef.current === masterBarBounds) {
        pendingSeekScrollTickRef.current = null;
        return;
      }
      lastScrolledMasterBarRef.current = masterBarBounds;

      const barBounds = masterBarBounds.realBounds;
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
    playerReadyRef.current = false;
    soundFontRequestedRef.current = false;
    soundFontLoadedRequestedRef.current = false;

    api.playerReady.on(() => {
      if (isDisposed) return;
      playerReadyRef.current = true;
      if (soundFontRequestedRef.current && !soundFontLoadedRequestedRef.current) {
        soundFontLoadedRequestedRef.current = true;
        api.loadSoundFont(assetPath('alphatab/soundfont/sonivox.sf3'), false);
      }
    });

    // Warm up the compressed SF3 soundfont during idle time after initial paint
    // so first playback is instant without competing with initial LCP assets.
    let idleWarmupId: number | null = null;
    const scheduleWarmup = () => {
      if (isDisposed || soundFontRequestedRef.current) return;
      ensureSoundFontLoaded();
    };
    if (typeof window.requestIdleCallback === 'function') {
      idleWarmupId = window.requestIdleCallback(scheduleWarmup, { timeout: 2500 });
    } else {
      idleWarmupId = window.setTimeout(scheduleWarmup, 1200);
    }

    api.scoreLoaded.on((score) => {
      if (isDisposed) return;
      lastScrolledMasterBarRef.current = null;
      barStartTicksRef.current = computeBarTiming(score).barStartTicks;
      ensureSoundFontLoaded();
      propsRef.current.onScoreLoaded?.(score);
    });

    api.midiLoaded.on(() => {
      if (isDisposed) return;

      api.masterVolume = masterVolumeRef.current;
      if (api.player) {
        const semitones = globalTransposeRef.current;
        for (let ch = 0; ch < 16; ch++) {
          if (ch === 9) continue; // Never pitch-shift MIDI percussion channel 10 (0-based 9)
          api.player.setChannelTranspositionPitch(ch, semitones);
        }
      }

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

      const restoreTick = pendingRestoreTickRef.current;
      const shouldResume = pendingResumePlaybackRef.current;
      if (restoreTick !== null) {
        pendingRestoreTickRef.current = null;
        suppressCursorScrollUntilRef.current = performance.now() + 250;
        api.tickPosition = restoreTick;
      }
      if (shouldResume) {
        pendingResumePlaybackRef.current = false;
        api.play();
      }
    });

    api.playerStateChanged.on((args) => {
      if (isDisposed) return;
      const playing = args.state === alphaTab.synth.PlayerState.Playing;
      if (!playing) {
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
      const hit = resolvePointerToTabCell(api.renderer.boundsLookup, relX, relY);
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

    container.addEventListener('mousedown', handleSurfaceMouseDown);
    scrollElement?.addEventListener('mousedown', handleScrollBackdropMouseDown);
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
      propsRef.current.onPositionChanged?.(args);
    });

    return () => {
      isDisposed = true;
      isPointerDownOnSurfaceRef.current = false;
      container.removeEventListener('mousedown', handleSurfaceMouseDown);
      scrollElement?.removeEventListener('mousedown', handleScrollBackdropMouseDown);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      if (idleWarmupId !== null) {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleWarmupId);
        } else {
          window.clearTimeout(idleWarmupId);
        }
        idleWarmupId = null;
      }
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
      playerReadyRef.current = false;
      soundFontRequestedRef.current = false;
      soundFontLoadedRequestedRef.current = false;
      pendingSeekScrollTickRef.current = null;
      pendingPostRenderScrollRef.current = false;
      pendingRestoreTickRef.current = null;
      pendingResumePlaybackRef.current = false;
      barStartTicksRef.current = [];
      if (tabCursorEl) {
        tabCursorEl.style.display = 'none';
      }
      api.destroy();
      apiRef.current = null;
    };
  }, [ensureSoundFontLoaded, getCachedSurface, syncSheetLoopHighlight]);

  useImperativeHandle(ref, () => ({
    loadScore: (data: unknown, trackIndices?: number[]) => {
      if (midiReloadTimerRef.current !== null) {
        window.clearTimeout(midiReloadTimerRef.current);
        midiReloadTimerRef.current = null;
      }
      lastScrolledMasterBarRef.current = null;
      pendingPostRenderScrollRef.current = false;
      pendingRestoreTickRef.current = null;
      pendingResumePlaybackRef.current = false;
      appliedLoopRangeRef.current = null;
      appliedIsLoopingRef.current = false;
      ensureSoundFontLoaded();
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
      pendingResumePlaybackRef.current = false;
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
      ensureSoundFontLoaded();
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
    setZoom: (zoom: number) => {
      const api = apiRef.current;
      if (api && api.settings.display.scale !== zoom) {
        api.settings.display.scale = zoom;
        api.updateSettings();
        api.render();
      }
    },
    setPlaybackSpeed: (speed: number) => {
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
      if (apiRef.current) {
        apiRef.current.metronomeVolume = volume;
      }
    },
    setCountInVolume: (volume: number) => {
      if (apiRef.current) {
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
    get api() {
      return apiRef.current;
    }
  }), [ensureSoundFontLoaded, executeMidiReload, syncSheetLoopHighlight]);

  return (
    <div className="at-container">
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
