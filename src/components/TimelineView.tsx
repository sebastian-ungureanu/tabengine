import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';
import InstrumentIcon from './InstrumentIcon';
import { validateBarDuration, type BarDurationStatus } from '../utils/barValidation';
import { getInstrumentCategory, INSTRUMENT_COLORS } from '../utils/instruments';
import { computeBarTiming, findBarIndexAtTick, getBeatPlaybackTick, getTracksInOrder, type ScoreBarTiming } from '../utils/scoreUtils';

interface BarState {
    hasNotes: boolean;
    index: number;
    durationStatus: BarDurationStatus;
    durationSummary: string;
}

interface MidiNoteEvent {
    start: number;
    duration: number;
    lane: number;
}

interface TimelineTrackData {
    track: alphaTab.model.Track;
    barStates: BarState[];
    noteEvents: MidiNoteEvent[];
}

interface BarPosition {
    leftPct: number;
    widthPct: number;
}

interface BaseTimelineData {
    totalBars: number;
    totalTicks: number;
    barStartTicks: number[];
    barSnapTicks: number[];
    barPositions: BarPosition[];
    trackDataByIndex: Map<number, TimelineTrackData>;
}

export interface TrackSettings {
    volume: number;
    pan: number;
    mute: boolean;
    solo: boolean;
}

export interface TimelineViewRef {
    updateTick: (tick: number) => void;
}

interface TimelineViewProps {
    score: alphaTab.model.Score | null;
    activeSongId?: string | null;
    barTiming?: ScoreBarTiming;
    themeMode?: 'dark' | 'light';
    scoreEditRevision: number;
    trackNameRevision: number;
    orderedTrackIndices: number[];
    activeTracks: number[];
    onToggleTrack: (trackIndex: number) => void;
    draggedTrackIndex: number | null;
    trackDropIndex: number | null;
    onTrackDragStart: (event: React.DragEvent<HTMLElement>, trackIndex: number) => void;
    onTrackDragOver: (event: React.DragEvent<HTMLElement>, trackIndex: number) => void;
    onTrackDrop: (event: React.DragEvent<HTMLElement>, trackIndex: number) => void;
    onTrackDragEnd: () => void;
    initialTick?: number;
    onSeek: (tick: number, trackIndex?: number) => void;
    timelineMode: 'bars' | 'timeline';
    onTimelineModeChange: (mode: 'bars' | 'timeline') => void;
    snapToBarStart: boolean;
    onSnapToBarStartChange: (enabled: boolean) => void;
    selectionMode: 'single' | 'multi';
    onSelectionModeChange: (mode: 'single' | 'multi') => void;
    trackSettings: Record<number, TrackSettings>;
    onTrackSettingsChange: (trackIndex: number, settings: Partial<TrackSettings>) => void;
    onRenameTrack: (trackIndex: number, nextName: string) => void;
    onRequestDeleteTrack: (trackIndex: number) => void;
    loopBarRange?: { startBar: number; endBar: number } | null;
    isLoopEnabled?: boolean;
    onLoopBarRangeChange?: (range: { startBar: number; endBar: number } | null, enableLoop?: boolean) => void;
    onToggleLoop?: () => void;
    isCollapsed?: boolean;
    onToggleCollapsed?: () => void;
}

const MIN_TIMELINE_TRACK_HEIGHT = 38;
const COMPACT_TRACK_COUNT_LIMIT = 6;
const TIMELINE_HEADER_HEIGHT = 48;
const TIMELINE_RULER_HEIGHT = 28;
const EMPTY_TIMELINE_HEIGHT = 152;
const DEFAULT_TIMELINE_HEIGHT = 304;
const MIN_TIMELINE_LABEL_WIDTH = 258;
const DEFAULT_TRACK_SETTINGS: TrackSettings = { volume: 8, pan: 0, mute: false, solo: false };

const getInitialTimelineHeight = (score: alphaTab.model.Score | null) => {
    const trackCount = score?.tracks.length || 0;
    if (trackCount > 0 && trackCount < COMPACT_TRACK_COUNT_LIMIT) {
        return TIMELINE_HEADER_HEIGHT + TIMELINE_RULER_HEIGHT + (trackCount * MIN_TIMELINE_TRACK_HEIGHT);
    }
    return score ? DEFAULT_TIMELINE_HEIGHT : EMPTY_TIMELINE_HEIGHT;
};

const RenameIcon = memo(() => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="m4 20 4.7-1.1L19.6 8a2.1 2.1 0 0 0 0-3l-.6-.6a2.1 2.1 0 0 0-3 0L5.1 15.3 4 20Z" />
        <path d="m14.5 5.5 4 4" />
    </svg>
));
RenameIcon.displayName = 'RenameIcon';

const TrashIcon = memo(() => (
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6h18" />
        <path d="M8 6V4h8v2" />
        <path d="m6 6 1 15h10l1-15" />
        <path d="M10 11v6" />
        <path d="M14 11v6" />
    </svg>
));
TrashIcon.displayName = 'TrashIcon';

const lightenHexColor = (hex: string, amount = 0.22): string => {
    const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    if (!match) return hex;
    const r = Math.min(255, Math.round(parseInt(match[1], 16) + (255 - parseInt(match[1], 16)) * amount));
    const g = Math.min(255, Math.round(parseInt(match[2], 16) + (255 - parseInt(match[2], 16)) * amount));
    const b = Math.min(255, Math.round(parseInt(match[3], 16) + (255 - parseInt(match[3], 16)) * amount));
    return `rgb(${r}, ${g}, ${b})`;
};

const drawCanvasGridLines = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    minorPcts: number[],
    majorPcts: number[],
    isLightTheme: boolean
) => {
    if (minorPcts.length === 0 && majorPcts.length === 0) return;

    ctx.save();
    ctx.lineWidth = 1;

    if (minorPcts.length > 0) {
        ctx.strokeStyle = isLightTheme ? 'rgba(71, 85, 105, 0.1)' : 'rgba(255, 255, 255, 0.045)';
        ctx.beginPath();
        for (let i = 0; i < minorPcts.length; i++) {
            const x = Math.round((minorPcts[i] / 100) * width) + 0.5;
            ctx.moveTo(x, 0);
            ctx.lineTo(x, height);
        }
        ctx.stroke();
    }

    if (majorPcts.length > 0) {
        ctx.strokeStyle = isLightTheme ? 'rgba(71, 85, 105, 0.2)' : 'rgba(255, 255, 255, 0.11)';
        ctx.beginPath();
        for (let i = 0; i < majorPcts.length; i++) {
            const x = Math.round((majorPcts[i] / 100) * width) + 0.5;
            ctx.moveTo(x, 0);
            ctx.lineTo(x, height);
        }
        ctx.stroke();
    }

    ctx.restore();
};

interface TimelineNotesCanvasProps {
    noteEvents: MidiNoteEvent[];
    totalTicks: number;
    color: string;
    minorGridPcts: number[];
    majorGridPcts: number[];
    isLightTheme: boolean;
}

const TimelineNotesCanvas = memo(({
    noteEvents,
    totalTicks,
    color,
    minorGridPcts,
    majorGridPcts,
    isLightTheme
}: TimelineNotesCanvasProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        let rafId: number | null = null;

        const draw = () => {
            rafId = null;
            const width = canvas.clientWidth;
            const height = canvas.clientHeight;
            if (width <= 0 || height <= 0) return;

            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const pixelWidth = Math.round(width * dpr);
            const pixelHeight = Math.round(height * dpr);

            if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
                canvas.width = pixelWidth;
                canvas.height = pixelHeight;
            }

            const ctx = canvas.getContext('2d');
            if (!ctx) return;

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, width, height);

            drawCanvasGridLines(ctx, width, height, minorGridPcts, majorGridPcts, isLightTheme);

            if (noteEvents.length === 0 || totalTicks <= 0) return;

            const fillColor = lightenHexColor(color, 0.22);
            const invTotalTicks = 1 / totalTicks;
            const minNoteWidth = Math.max(2, width * 0.0018);

            ctx.fillStyle = fillColor;
            ctx.globalAlpha = 0.9;

            for (let i = 0; i < noteEvents.length; i++) {
                const note = noteEvents[i];
                const x = note.start * invTotalTicks * width;
                const w = Math.max(minNoteWidth, note.duration * invTotalTicks * width);
                const y = (note.lane / 100) * height - 1;
                ctx.fillRect(x, y, w, 2);
            }
            ctx.globalAlpha = 1;
        };

        const scheduleDraw = () => {
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(draw);
        };

        draw();

        const observer = new ResizeObserver(scheduleDraw);
        observer.observe(canvas);
        return () => {
            observer.disconnect();
            if (rafId !== null) {
                window.cancelAnimationFrame(rafId);
            }
        };
    }, [noteEvents, totalTicks, color, minorGridPcts, majorGridPcts, isLightTheme]);

    return <canvas ref={canvasRef} className="timeline-notes-canvas" aria-hidden="true" />;
});

TimelineNotesCanvas.displayName = 'TimelineNotesCanvas';

interface TimelineBarsCanvasProps {
    barStates: BarState[];
    barPositions: BarPosition[];
    barStartTicks: number[];
    totalTicks: number;
    instrumentColor: string;
    minorGridPcts: number[];
    majorGridPcts: number[];
    isLightTheme: boolean;
}

const drawBarRect = (
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    radius = 3
) => {
    const r = Math.min(radius, w / 2, h / 2);
    if (r >= 1 && typeof ctx.roundRect === 'function') {
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
        ctx.fill();
    } else {
        ctx.fillRect(x, y, w, h);
    }
};

const TimelineBarsCanvas = memo(({
    barStates,
    barPositions,
    barStartTicks,
    totalTicks,
    instrumentColor,
    minorGridPcts,
    majorGridPcts,
    isLightTheme
}: TimelineBarsCanvasProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const hoveredBarRef = useRef<number>(-1);
    const drawFnRef = useRef<(() => void) | null>(null);
    const rafRef = useRef<number | null>(null);

    const scheduleRedraw = useCallback(() => {
        if (rafRef.current !== null) return;
        rafRef.current = window.requestAnimationFrame(() => {
            rafRef.current = null;
            drawFnRef.current?.();
        });
    }, []);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const hoverColor = lightenHexColor(instrumentColor, 0.16);

        const draw = () => {
            const width = canvas.clientWidth;
            const height = canvas.clientHeight;
            if (width <= 0 || height <= 0) return;

            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const pixelWidth = Math.round(width * dpr);
            const pixelHeight = Math.round(height * dpr);

            if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
                canvas.width = pixelWidth;
                canvas.height = pixelHeight;
            }

            const ctx = canvas.getContext('2d');
            if (!ctx) return;

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, width, height);

            drawCanvasGridLines(ctx, width, height, minorGridPcts, majorGridPcts, isLightTheme);

            if (barPositions.length === 0) return;

            const blockY = 4;
            const blockH = Math.max(4, height - 8);
            const hoveredIdx = hoveredBarRef.current;

            const getBarBox = (pos: BarPosition) => {
                const rawW = (pos.widthPct / 100) * width;
                const gap = rawW >= 8 ? 1.5 : rawW > 2.5 ? 1 : 0;
                const x = (pos.leftPct / 100) * width + gap * 0.5;
                const w = Math.max(0.75, rawW - gap);
                const radius = Math.min(3, w / 2, blockH / 2);
                return { x, w, radius };
            };

            // Batch 1: flat empty bars
            ctx.fillStyle = instrumentColor;
            ctx.globalAlpha = isLightTheme ? 0.14 : 0.11;
            for (let i = 0; i < barStates.length; i++) {
                if (barStates[i].hasNotes || i === hoveredIdx) continue;
                const pos = barPositions[i];
                if (!pos) continue;
                const { x, w, radius } = getBarBox(pos);
                drawBarRect(ctx, x, blockY, w, blockH, radius);
            }

            // Batch 2: flat filled bars
            ctx.fillStyle = instrumentColor;
            ctx.globalAlpha = 0.92;
            for (let i = 0; i < barStates.length; i++) {
                if (!barStates[i].hasNotes || i === hoveredIdx) continue;
                const pos = barPositions[i];
                if (!pos) continue;
                const { x, w, radius } = getBarBox(pos);
                drawBarRect(ctx, x, blockY, w, blockH, radius);
            }

            // Hovered bar highlight
            if (hoveredIdx >= 0 && hoveredIdx < barStates.length) {
                const pos = barPositions[hoveredIdx];
                if (pos) {
                    const hasNotes = barStates[hoveredIdx].hasNotes;
                    const { x, w, radius } = getBarBox(pos);

                    ctx.save();
                    if (hasNotes) {
                        ctx.fillStyle = hoverColor;
                        ctx.globalAlpha = 1;
                    } else {
                        ctx.fillStyle = instrumentColor;
                        ctx.globalAlpha = 0.42;
                    }
                    drawBarRect(ctx, x, blockY, w, blockH, radius);
                    ctx.restore();
                }
            }

            // Bar duration validation top accent strip
            ctx.globalAlpha = 0.96;
            for (let i = 0; i < barStates.length; i++) {
                const status = barStates[i].durationStatus;
                if (status === 'ok') continue;
                const pos = barPositions[i];
                if (!pos) continue;
                const { x, w } = getBarBox(pos);
                ctx.fillStyle = status === 'overflow' ? '#ef4444' : '#f59e0b';
                ctx.fillRect(x, blockY, Math.max(2, w), 3);
            }

            ctx.globalAlpha = 1;
        };

        drawFnRef.current = draw;
        draw();

        const observer = new ResizeObserver(scheduleRedraw);
        observer.observe(canvas);
        return () => {
            observer.disconnect();
            drawFnRef.current = null;
            if (rafRef.current !== null) {
                window.cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, [barStates, barPositions, instrumentColor, minorGridPcts, majorGridPcts, isLightTheme, scheduleRedraw]);

    const handleMouseMove = useCallback((event: React.MouseEvent<HTMLCanvasElement>) => {
        const canvas = canvasRef.current;
        if (!canvas || totalTicks <= 0 || barStartTicks.length === 0) return;
        const rect = canvas.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = Math.max(0, Math.min(0.999999, (event.clientX - rect.left) / rect.width));
        const nextBar = findBarIndexAtTick(barStartTicks, Math.floor(pct * totalTicks));
        if (nextBar !== hoveredBarRef.current) {
            hoveredBarRef.current = nextBar;
            const state = barStates[nextBar];
            if (state && state.durationStatus !== 'ok') {
                canvas.title = `Bar ${nextBar + 1}: ${state.durationSummary}`;
            } else {
                canvas.title = '';
            }
            scheduleRedraw();
        }
    }, [barStates, barStartTicks, totalTicks, scheduleRedraw]);

    const handleMouseLeave = useCallback(() => {
        if (hoveredBarRef.current !== -1) {
            hoveredBarRef.current = -1;
            if (canvasRef.current) {
                canvasRef.current.title = '';
            }
            scheduleRedraw();
        }
    }, [scheduleRedraw]);

    return (
        <canvas
            ref={canvasRef}
            className="timeline-bars-canvas"
            onMouseMove={handleMouseMove}
            onMouseLeave={handleMouseLeave}
            aria-hidden="true"
        />
    );
});

TimelineBarsCanvas.displayName = 'TimelineBarsCanvas';

interface TimelineBarGridProps {
    minorPath: string;
    majorPath: string;
    variant?: 'ruler' | 'track';
}

const TimelineBarGrid = memo(({ minorPath, majorPath, variant = 'ruler' }: TimelineBarGridProps) => {
    if (!minorPath && !majorPath) return null;

    return (
        <svg
            className={`timeline-grid-svg timeline-grid-svg-${variant}`}
            viewBox="0 0 10000 100"
            preserveAspectRatio="none"
            aria-hidden="true"
        >
            {minorPath && (
                <path
                    className="timeline-grid-minor"
                    d={minorPath}
                    vectorEffect="non-scaling-stroke"
                />
            )}
            {majorPath && (
                <path
                    className="timeline-grid-major"
                    d={majorPath}
                    vectorEffect="non-scaling-stroke"
                />
            )}
        </svg>
    );
});

TimelineBarGrid.displayName = 'TimelineBarGrid';

const TimelineView = memo(forwardRef<TimelineViewRef, TimelineViewProps>(({
    score, activeSongId, barTiming: externalBarTiming, themeMode = 'dark',
    scoreEditRevision, trackNameRevision, orderedTrackIndices, activeTracks, onToggleTrack,
    draggedTrackIndex, trackDropIndex, onTrackDragStart, onTrackDragOver, onTrackDrop, onTrackDragEnd,
    initialTick = 0, onSeek, timelineMode, onTimelineModeChange,
    snapToBarStart, onSnapToBarStartChange, selectionMode, onSelectionModeChange,
    trackSettings, onTrackSettingsChange, onRenameTrack, onRequestDeleteTrack,
    loopBarRange = null, isLoopEnabled = false, onLoopBarRangeChange, onToggleLoop,
    isCollapsed = false, onToggleCollapsed
}, ref) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const tracksRef = useRef<HTMLDivElement>(null);
    const playheadLayerRef = useRef<HTMLDivElement>(null);
    const playheadLayerWidthRef = useRef(0);
    const visualRef = useRef<HTMLDivElement>(null);
    const rulerGridRef = useRef<HTMLDivElement>(null);
    const playheadRef = useRef<HTMLDivElement>(null);
    const barNumberRef = useRef<HTMLSpanElement>(null);
    const timeSigRef = useRef<HTMLSpanElement>(null);
    const renameInputRef = useRef<HTMLInputElement>(null);
    const currentTickRef = useRef(initialTick);
    const playheadRafRef = useRef<number | null>(null);
    const lastDisplayedBarIndexRef = useRef(-1);

    const [height, setHeight] = useState(() => getInitialTimelineHeight(score));
    const [trackInfoWidth, setTrackInfoWidth] = useState(MIN_TIMELINE_LABEL_WIDTH);
    const [editingTrackIndex, setEditingTrackIndex] = useState<number | null>(null);
    const [draftTrackName, setDraftTrackName] = useState('');
    const activeResizeModeRef = useRef<'none' | 'height' | 'column'>('none');
    const draftHeightRef = useRef(height);
    const draftColumnWidthRef = useRef(trackInfoWidth);
    const resizeRafRef = useRef<number | null>(null);
    const didCancelRename = useRef(false);
    const prevSongIdRef = useRef<string | null | undefined>(activeSongId);

    useLayoutEffect(() => {
        draftHeightRef.current = height;
    }, [height]);

    useLayoutEffect(() => {
        draftColumnWidthRef.current = trackInfoWidth;
    }, [trackInfoWidth]);

    useLayoutEffect(() => {
        if (prevSongIdRef.current !== activeSongId) {
            prevSongIdRef.current = activeSongId;
            if (activeResizeModeRef.current === 'none') {
                const nextHeight = getInitialTimelineHeight(score);
                draftHeightRef.current = nextHeight;
                setHeight(nextHeight);
            }
        }
    }, [activeSongId, score]);

    const stopResize = useCallback(() => {
        if (activeResizeModeRef.current === 'none') return;
        const finishedMode = activeResizeModeRef.current;
        activeResizeModeRef.current = 'none';
        document.body.style.cursor = '';
        if (resizeRafRef.current !== null) {
            window.cancelAnimationFrame(resizeRafRef.current);
            resizeRafRef.current = null;
        }
        if (finishedMode === 'height') {
            setHeight(draftHeightRef.current);
        } else if (finishedMode === 'column') {
            setTrackInfoWidth(draftColumnWidthRef.current);
        }
    }, []);

    const handleResizePointerMove = useCallback((e: PointerEvent) => {
        if (activeResizeModeRef.current === 'height') {
            const newHeight = window.innerHeight - e.clientY;
            if (newHeight > 100 && newHeight < window.innerHeight * 0.7) {
                draftHeightRef.current = newHeight;
                if (resizeRafRef.current === null) {
                    resizeRafRef.current = window.requestAnimationFrame(() => {
                        resizeRafRef.current = null;
                        if (containerRef.current) {
                            containerRef.current.style.height = `${draftHeightRef.current}px`;
                        }
                    });
                }
            }
        } else if (activeResizeModeRef.current === 'column' && containerRef.current) {
            const rect = containerRef.current.getBoundingClientRect();
            const requestedWidth = e.clientX - rect.left;
            const maxWidth = Math.max(MIN_TIMELINE_LABEL_WIDTH, rect.width - 360);
            const clampedWidth = Math.min(maxWidth, Math.max(MIN_TIMELINE_LABEL_WIDTH, requestedWidth));
            draftColumnWidthRef.current = clampedWidth;
            if (resizeRafRef.current === null) {
                resizeRafRef.current = window.requestAnimationFrame(() => {
                    resizeRafRef.current = null;
                    if (containerRef.current) {
                        containerRef.current.style.setProperty('--timeline-label-width', `${draftColumnWidthRef.current}px`);
                    }
                });
            }
        }
    }, []);

    const startResize = useCallback((mode: 'height' | 'column') => {
        activeResizeModeRef.current = mode;
        document.body.style.cursor = mode === 'height' ? 'ns-resize' : 'ew-resize';

        const onPointerEnd = () => {
            stopResize();
            window.removeEventListener('pointermove', handleResizePointerMove);
            window.removeEventListener('pointerup', onPointerEnd);
            window.removeEventListener('pointercancel', onPointerEnd);
        };

        window.addEventListener('pointermove', handleResizePointerMove);
        window.addEventListener('pointerup', onPointerEnd);
        window.addEventListener('pointercancel', onPointerEnd);
    }, [handleResizePointerMove, stopResize]);

    useEffect(() => {
        return () => {
            stopResize();
            window.removeEventListener('pointermove', handleResizePointerMove);
            if (playheadRafRef.current !== null) {
                window.cancelAnimationFrame(playheadRafRef.current);
                playheadRafRef.current = null;
            }
        };
    }, [handleResizePointerMove, stopResize]);

    useEffect(() => {
        if (editingTrackIndex === null) return;
        const input = renameInputRef.current;
        if (!input) return;

        const frameId = requestAnimationFrame(() => {
            input.focus();
            input.select();
        });
        return () => cancelAnimationFrame(frameId);
    }, [editingTrackIndex]);

    const orderedTracks = useMemo(() => {
        return getTracksInOrder(score, orderedTrackIndices);
    }, [score, orderedTrackIndices]);

    const activeTrackSet = useMemo(() => new Set(activeTracks), [activeTracks]);

    const baseTimelineData = useMemo((): BaseTimelineData => {
        void scoreEditRevision;
        if (!score) {
            return {
                totalBars: 0,
                totalTicks: 0,
                barStartTicks: [],
                barSnapTicks: [],
                barPositions: [],
                trackDataByIndex: new Map()
            };
        }

        const totalBars = score.masterBars.length;
        const timing = externalBarTiming && externalBarTiming.barStartTicks.length === totalBars
            ? externalBarTiming
            : computeBarTiming(score);
        const { barStartTicks, totalTicks } = timing;
        const firstNoteTicks = Array.from({ length: totalBars }, () => Number.POSITIVE_INFINITY);
        const trackDataByIndex = new Map<number, TimelineTrackData>();

        for (let t = 0; t < score.tracks.length; t++) {
            const track = score.tracks[t];
            const barStates: BarState[] = new Array(totalBars);
            const rawNoteEvents: Array<{ start: number; duration: number; pitch: number }> = [];
            let minPitch = Number.POSITIVE_INFINITY;
            let maxPitch = Number.NEGATIVE_INFINITY;

            for (let i = 0; i < totalBars; i++) {
                let hasNotes = false;
                for (let s = 0; s < track.staves.length; s++) {
                    const bar = track.staves[s].bars[i];
                    if (!bar) continue;

                    for (let v = 0; v < bar.voices.length; v++) {
                        const voice = bar.voices[v];
                        for (let b = 0; b < voice.beats.length; b++) {
                            const beat = voice.beats[b];
                            if (beat.notes.length === 0) continue;

                            hasNotes = true;
                            const start = Math.max(0, getBeatPlaybackTick(beat, barStartTicks));
                            const duration = Math.max(30, beat.playbackDuration || 60);
                            if (start < firstNoteTicks[i]) {
                                firstNoteTicks[i] = start;
                            }

                            for (let n = 0; n < beat.notes.length; n++) {
                                const note = beat.notes[n];
                                const pitch = note.isPercussion
                                    ? note.percussionArticulation || note.element || note.string || 36
                                    : note.realValue || (note.octave * 12) + note.tone;

                                if (pitch < minPitch) minPitch = pitch;
                                if (pitch > maxPitch) maxPitch = pitch;
                                rawNoteEvents.push({ start, duration, pitch });
                            }
                        }
                    }
                }
                const validation = validateBarDuration(track.staves[0]?.bars[i], score.masterBars[i], i);
                barStates[i] = {
                    hasNotes,
                    index: i,
                    durationStatus: validation.status,
                    durationSummary: validation.summary
                };
            }

            const pitchRange = Number.isFinite(minPitch) && Number.isFinite(maxPitch)
                ? Math.max(1, maxPitch - minPitch)
                : 1;
            const safeMinPitch = Number.isFinite(minPitch) ? minPitch : 0;

            const noteEvents: MidiNoteEvent[] = new Array(rawNoteEvents.length);
            for (let n = 0; n < rawNoteEvents.length; n++) {
                const note = rawNoteEvents[n];
                noteEvents[n] = {
                    start: note.start,
                    duration: note.duration,
                    lane: 82 - ((note.pitch - safeMinPitch) / pitchRange) * 64
                };
            }

            trackDataByIndex.set(track.index, { track, barStates, noteEvents });
        }

        const barSnapTicks = firstNoteTicks.map((tick, index) => (
            Number.isFinite(tick) ? tick : barStartTicks[index] || 0
        ));

        const barPositions: BarPosition[] = Array.from({ length: totalBars }, (_, index) => {
            if (totalTicks > 0) {
                const startTick = barStartTicks[index] ?? 0;
                const endTick = index + 1 < totalBars ? (barStartTicks[index + 1] ?? totalTicks) : totalTicks;
                return {
                    leftPct: (startTick / totalTicks) * 100,
                    widthPct: (Math.max(0, endTick - startTick) / totalTicks) * 100
                };
            }
            return {
                leftPct: totalBars > 0 ? (index / totalBars) * 100 : 0,
                widthPct: totalBars > 0 ? (1 / totalBars) * 100 : 0
            };
        });

        return { totalBars, totalTicks, barStartTicks, barSnapTicks, barPositions, trackDataByIndex };
    }, [score, externalBarTiming, scoreEditRevision]);

    const timelineTracks = useMemo(() => {
        const result: TimelineTrackData[] = [];
        for (let i = 0; i < orderedTracks.length; i++) {
            const data = baseTimelineData.trackDataByIndex.get(orderedTracks[i].index);
            if (data) result.push(data);
        }
        return result;
    }, [orderedTracks, baseTimelineData]);

    const writePlayheadTransform = useCallback((tick: number, totalTicks: number) => {
        const el = playheadRef.current;
        if (!el) return;
        const pct = totalTicks > 0 ? Math.max(0, Math.min(1, tick / totalTicks)) : 0;
        const layerWidth = playheadLayerWidthRef.current || playheadLayerRef.current?.clientWidth || 0;
        const xPx = pct * layerWidth;
        el.style.transform = `translate3d(${xPx}px, 0, 0)`;
    }, []);

    const applyTickToDom = useCallback((tick: number) => {
        currentTickRef.current = tick;
        const { totalTicks, barStartTicks } = baseTimelineData;

        if (playheadRafRef.current === null) {
            playheadRafRef.current = window.requestAnimationFrame(() => {
                playheadRafRef.current = null;
                writePlayheadTransform(currentTickRef.current, totalTicks);
            });
        }

        if (!score || score.masterBars.length === 0) return;

        const barIndex = findBarIndexAtTick(barStartTicks, tick);
        if (barIndex !== lastDisplayedBarIndexRef.current) {
            lastDisplayedBarIndexRef.current = barIndex;
            if (barNumberRef.current) {
                barNumberRef.current.textContent = `Bar ${barIndex + 1}`;
            }
            const masterBar = score.masterBars[barIndex];
            if (timeSigRef.current && masterBar) {
                timeSigRef.current.textContent = `${masterBar.timeSignatureNumerator}/${masterBar.timeSignatureDenominator}`;
            }
        }
    }, [score, baseTimelineData, writePlayheadTransform]);

    useImperativeHandle(ref, () => ({
        updateTick: applyTickToDom
    }), [applyTickToDom]);

    useLayoutEffect(() => {
        lastDisplayedBarIndexRef.current = -1;
        writePlayheadTransform(currentTickRef.current, baseTimelineData.totalTicks);
        applyTickToDom(currentTickRef.current);
    }, [applyTickToDom, baseTimelineData.totalTicks, writePlayheadTransform]);

    useLayoutEffect(() => {
        const container = containerRef.current;
        const tracksEl = tracksRef.current;
        const playheadLayerEl = playheadLayerRef.current;
        if (!container) return;

        const syncLayoutMetrics = () => {
            const nextScrollbarWidth = tracksEl ? Math.max(0, tracksEl.offsetWidth - tracksEl.clientWidth) : 0;
            container.style.setProperty('--timeline-scrollbar-width', `${nextScrollbarWidth}px`);
            if (playheadLayerEl) {
                playheadLayerWidthRef.current = playheadLayerEl.clientWidth;
                writePlayheadTransform(currentTickRef.current, baseTimelineData.totalTicks);
            }
        };

        syncLayoutMetrics();
        if (!tracksEl && !playheadLayerEl) return;

        const observer = new ResizeObserver(syncLayoutMetrics);
        if (tracksEl) observer.observe(tracksEl);
        if (playheadLayerEl) observer.observe(playheadLayerEl);
        return () => observer.disconnect();
    }, [score, timelineTracks.length, height, trackInfoWidth, isCollapsed, baseTimelineData.totalTicks, writePlayheadTransform]);

    const rulerMarks = useMemo(() => {
        const { totalBars } = baseTimelineData;
        if (totalBars <= 0) return [];
        const rulerStep = totalBars > 48 ? 8 : totalBars > 24 ? 4 : 2;
        const marks: number[] = [];
        for (let mark = rulerStep; mark < totalBars; mark += rulerStep) {
            marks.push(mark);
        }
        if (marks[marks.length - 1] !== totalBars) {
            marks.push(totalBars);
        }
        return marks;
    }, [baseTimelineData]);

    const gridData = useMemo(() => {
        const { totalBars, barPositions } = baseTimelineData;
        if (totalBars <= 1 || barPositions.length === 0) {
            return {
                rulerMinorPath: '',
                majorPath: '',
                minorPcts: [] as number[],
                majorPcts: [] as number[]
            };
        }

        const majorBarIndices = new Set(rulerMarks.map(mark => mark - 1));
        const minorStep = totalBars > 256 ? 4 : totalBars > 128 ? 2 : 1;
        const rulerMinorSegments: string[] = [];
        const majorSegments: string[] = [];
        const minorPcts: number[] = [];
        const majorPcts: number[] = [];

        for (let i = 1; i < totalBars; i++) {
            const pct = barPositions[i].leftPct;
            const x = Number((pct * 100).toFixed(2));
            if (majorBarIndices.has(i)) {
                majorPcts.push(pct);
                majorSegments.push(`M${x} 0V100`);
            } else if (i % minorStep === 0) {
                minorPcts.push(pct);
                rulerMinorSegments.push(`M${x} 70V100`);
            }
        }

        return {
            rulerMinorPath: rulerMinorSegments.join(''),
            majorPath: majorSegments.join(''),
            minorPcts,
            majorPcts
        };
    }, [baseTimelineData, rulerMarks]);

    // Reference trackNameRevision so renamed track labels re-render cleanly
    void trackNameRevision;

    if (!score) return (
        <div className={`timeline-container ${isCollapsed ? 'collapsed' : ''}`} style={isCollapsed ? undefined : { height: `${height}px` }}>
            <div className="timeline-header">
                <div
                    className="timeline-tabs"
                    style={{
                        '--tab-count': 2,
                        '--active-index': timelineMode === 'timeline' ? 1 : 0
                    } as React.CSSProperties}
                >
                    <button
                        className={timelineMode === 'bars' ? 'active' : ''}
                        type="button"
                        onClick={() => onTimelineModeChange('bars')}
                    >
                        Bars
                    </button>
                    <button
                        className={timelineMode === 'timeline' ? 'active' : ''}
                        type="button"
                        onClick={() => onTimelineModeChange('timeline')}
                    >
                        Timeline
                    </button>
                </div>
                <div className="timeline-meta">
                    {onToggleCollapsed && (
                        <button
                            type="button"
                            className="timeline-collapse-button"
                            onClick={onToggleCollapsed}
                            aria-expanded={!isCollapsed}
                            aria-label={isCollapsed ? 'Expand timeline' : 'Collapse timeline'}
                            title={isCollapsed ? 'Expand timeline' : 'Collapse timeline'}
                        >
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path d={isCollapsed ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'} />
                            </svg>
                        </button>
                    )}
                </div>
            </div>
            {!isCollapsed && (
                <div className="timeline-empty-state">Load a file to see the timeline</div>
            )}
        </div>
    );

    const { totalBars, totalTicks, barStartTicks, barSnapTicks, barPositions } = baseTimelineData;
    const isLightTheme = themeMode === 'light';
    const firstMasterBar = score.masterBars[0];
    const initialTimeSignature = firstMasterBar
        ? `${firstMasterBar.timeSignatureNumerator}/${firstMasterBar.timeSignatureDenominator}`
        : '-';

    const handleTimelineClick = (e: React.MouseEvent, trackIndex: number) => {
        if (!visualRef.current || totalTicks <= 0) return;
        const rect = visualRef.current.getBoundingClientRect();
        if (rect.width <= 0) return;
        const x = e.clientX - rect.left;
        const percentage = Math.max(0, Math.min(1, x / rect.width));
        const clickedTick = Math.floor(percentage * totalTicks);
        const clickedBarIndex = findBarIndexAtTick(barStartTicks, clickedTick);

        if (e.shiftKey && onLoopBarRangeChange) {
            const anchorBar = loopBarRange
                ? loopBarRange.startBar
                : findBarIndexAtTick(barStartTicks, currentTickRef.current);
            const startBar = Math.min(anchorBar, clickedBarIndex);
            const endBar = Math.max(anchorBar, clickedBarIndex);
            onLoopBarRangeChange({ startBar, endBar }, true);
            return;
        }

        if (
            loopBarRange &&
            onLoopBarRangeChange &&
            (clickedBarIndex < loopBarRange.startBar || clickedBarIndex > loopBarRange.endBar)
        ) {
            onLoopBarRangeChange(null, false);
        }

        if (!snapToBarStart) {
            onSeek(clickedTick, trackIndex);
            return;
        }

        onSeek(Math.floor(barSnapTicks[clickedBarIndex] ?? clickedTick), trackIndex);
    };

    const handleRulerPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if ((event.pointerType === 'mouse' && event.button !== 0) || !rulerGridRef.current || totalTicks <= 0 || !onLoopBarRangeChange) return;
        event.preventDefault();

        const resolveBarAtClientX = (clientX: number) => {
            const rect = rulerGridRef.current!.getBoundingClientRect();
            const pct = rect.width > 0 ? Math.max(0, Math.min(0.9999, (clientX - rect.left) / rect.width)) : 0;
            const tick = Math.floor(pct * totalTicks);
            return findBarIndexAtTick(barStartTicks, tick);
        };

        const anchorBar = resolveBarAtClientX(event.clientX);
        let didDrag = false;
        let lastSentStart = -1;
        let lastSentEnd = -1;

        const onMove = (moveEvent: PointerEvent) => {
            const currentBar = resolveBarAtClientX(moveEvent.clientX);
            if (currentBar !== anchorBar) {
                didDrag = true;
            }
            if (didDrag) {
                const startBar = Math.min(anchorBar, currentBar);
                const endBar = Math.max(anchorBar, currentBar);
                if (startBar !== lastSentStart || endBar !== lastSentEnd) {
                    lastSentStart = startBar;
                    lastSentEnd = endBar;
                    onLoopBarRangeChange({ startBar, endBar }, true);
                }
            }
        };

        const onEnd = (upEvent: PointerEvent) => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onEnd);
            window.removeEventListener('pointercancel', onEnd);
            const endBar = resolveBarAtClientX(upEvent.clientX);
            if (!didDrag) {
                if (upEvent.shiftKey) {
                    const base = loopBarRange
                        ? loopBarRange.startBar
                        : findBarIndexAtTick(barStartTicks, currentTickRef.current);
                    onLoopBarRangeChange(
                        { startBar: Math.min(base, endBar), endBar: Math.max(base, endBar) },
                        true
                    );
                } else {
                    if (
                        loopBarRange &&
                        (endBar < loopBarRange.startBar || endBar > loopBarRange.endBar)
                    ) {
                        onLoopBarRangeChange(null, false);
                    }
                    onSeek(barStartTicks[endBar] ?? 0);
                }
            }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
    };

    const loopOverlayBounds = (() => {
        if (!loopBarRange || totalBars <= 0 || barPositions.length === 0) return null;
        const s = Math.max(0, Math.min(totalBars - 1, loopBarRange.startBar));
        const e = Math.max(s, Math.min(totalBars - 1, loopBarRange.endBar));
        const startPos = barPositions[s];
        const endPos = barPositions[e];
        if (!startPos || !endPos) return null;
        const leftPct = startPos.leftPct;
        const rightPct = endPos.leftPct + endPos.widthPct;
        return {
            leftPct,
            widthPct: Math.max(0.4, rightPct - leftPct),
            startBar: s + 1,
            endBar: e + 1
        };
    })();

    const startRenamingTrack = (track: alphaTab.model.Track) => {
        didCancelRename.current = false;
        setEditingTrackIndex(track.index);
        setDraftTrackName(track.name);
    };

    const commitRenamingTrack = (trackIndex: number) => {
        if (didCancelRename.current) {
            didCancelRename.current = false;
            return;
        }

        onRenameTrack(trackIndex, draftTrackName);
        setEditingTrackIndex(null);
    };

    const cancelRenamingTrack = () => {
        didCancelRename.current = true;
        setEditingTrackIndex(null);
        setDraftTrackName('');
    };

    return (
        <div
            className={`timeline-container ${isCollapsed ? 'collapsed' : ''}`}
            ref={containerRef}
            style={{
                ...(isCollapsed ? {} : { height: `${height}px` }),
                '--timeline-label-width': `${trackInfoWidth}px`
            } as React.CSSProperties}
        >
            {!isCollapsed && (
                <>
                    <div
                        className="timeline-resizer"
                        onPointerDown={(event) => {
                            event.preventDefault();
                            startResize('height');
                        }}
                    />
                    <div
                        className="timeline-column-resizer"
                        onPointerDown={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            startResize('column');
                        }}
                    />
                </>
            )}
            <div className="timeline-header">
                <div
                    className="timeline-tabs"
                    style={{
                        '--tab-count': 2,
                        '--active-index': timelineMode === 'timeline' ? 1 : 0
                    } as React.CSSProperties}
                >
                    <button
                        className={timelineMode === 'bars' ? 'active' : ''}
                        type="button"
                        onClick={() => onTimelineModeChange('bars')}
                    >
                        Bars
                    </button>
                    <button
                        className={timelineMode === 'timeline' ? 'active' : ''}
                        type="button"
                        onClick={() => onTimelineModeChange('timeline')}
                    >
                        Timeline
                    </button>
                </div>
                <div className="timeline-toolstrip">
                    <div className="timeline-tool-group">
                        <span className="timeline-tool-label">Playhead behavior:</span>
                        <button
                            className={snapToBarStart ? 'active' : ''}
                            type="button"
                            onClick={() => onSnapToBarStartChange(!snapToBarStart)}
                        >
                            Snap to bar start
                        </button>
                    </div>
                    <div className="timeline-tool-group">
                        <span className="timeline-tool-label">Track selection:</span>
                        <button
                            className={selectionMode === 'single' ? 'active' : ''}
                            type="button"
                            onClick={() => onSelectionModeChange('single')}
                        >
                            Single
                        </button>
                        <button
                            className={selectionMode === 'multi' ? 'active' : ''}
                            type="button"
                            onClick={() => onSelectionModeChange('multi')}
                        >
                            Multi
                        </button>
                    </div>
                    {onToggleLoop && (
                        <div className="timeline-tool-group">
                            <span className="timeline-tool-label">A–B Loop:</span>
                            <button
                                className={isLoopEnabled ? 'active' : ''}
                                type="button"
                                aria-pressed={isLoopEnabled}
                                onClick={onToggleLoop}
                                title="Drag on ruler or Shift+click timeline to select A–B loop bars"
                            >
                                {loopOverlayBounds
                                    ? `Bars ${loopOverlayBounds.startBar}–${loopOverlayBounds.endBar}`
                                    : isLoopEnabled
                                        ? 'Full Song'
                                        : 'Off'}
                            </button>
                            {loopBarRange && onLoopBarRangeChange && (
                                <button
                                    type="button"
                                    onClick={() => onLoopBarRangeChange(null, false)}
                                    aria-label="Clear A-B loop range"
                                >
                                    Clear
                                </button>
                            )}
                        </div>
                    )}
                </div>
                <div className="timeline-meta">
                    <span ref={barNumberRef}>Bar 1</span>
                    <span>{totalBars} bars</span>
                    <span ref={timeSigRef}>{initialTimeSignature}</span>
                    {onToggleCollapsed && (
                        <button
                            type="button"
                            className="timeline-collapse-button"
                            onClick={onToggleCollapsed}
                            aria-expanded={!isCollapsed}
                            aria-label={isCollapsed ? 'Expand timeline' : 'Collapse timeline'}
                            title={isCollapsed ? 'Expand timeline' : 'Collapse timeline'}
                        >
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path d={isCollapsed ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'} />
                            </svg>
                        </button>
                    )}
                </div>
            </div>
            {!isCollapsed && (
            <>
            <div className="timeline-ruler">
                <div className="timeline-ruler-spacer" />
                <div
                    ref={rulerGridRef}
                    className="timeline-ruler-grid"
                    onPointerDown={handleRulerPointerDown}
                    title="Click to seek, or drag across bars to set A–B loop range"
                >
                    <TimelineBarGrid
                        minorPath={gridData.rulerMinorPath}
                        majorPath={gridData.majorPath}
                        variant="ruler"
                    />
                    {loopOverlayBounds && (
                        <div
                            className={`timeline-ruler-loop ${isLoopEnabled ? 'active' : 'inactive'}`}
                            style={{
                                left: `${loopOverlayBounds.leftPct}%`,
                                width: `${loopOverlayBounds.widthPct}%`
                            }}
                            aria-hidden="true"
                        >
                            <em>A–B {loopOverlayBounds.startBar}–{loopOverlayBounds.endBar}</em>
                        </div>
                    )}
                    {rulerMarks.map(mark => {
                        const leftPct = barPositions[mark - 1]?.leftPct ?? ((mark - 1) / totalBars) * 100;
                        return (
                            <span key={mark} style={{ left: `${leftPct}%` }}>
                                {mark}
                            </span>
                        );
                    })}
                </div>
            </div>
            <div className="timeline-body">
                <div ref={playheadLayerRef} className="timeline-playhead-layer">
                    {loopOverlayBounds && (
                        <div
                            className={`timeline-tracks-loop ${isLoopEnabled ? 'active' : 'inactive'}`}
                            style={{
                                left: `${loopOverlayBounds.leftPct}%`,
                                width: `${loopOverlayBounds.widthPct}%`
                            }}
                            aria-hidden="true"
                        />
                    )}
                    <div
                        ref={playheadRef}
                        className="timeline-playhead"
                    />
                </div>
                <div
                    ref={tracksRef}
                    className="timeline-tracks"
                    style={{ '--timeline-track-count': timelineTracks.length } as React.CSSProperties}
                >
                {timelineTracks.map(({ track, barStates, noteEvents }, trackPosition) => {
                    const settings = trackSettings[track.index] || DEFAULT_TRACK_SETTINGS;
                    const instrumentCategory = getInstrumentCategory(track);
                    const instrumentColor = INSTRUMENT_COLORS[instrumentCategory];
                    return (
                        <div
                            key={track.index}
                            className={[
                                'timeline-track-row',
                                track.index === draggedTrackIndex ? 'dragging' : '',
                                track.index === trackDropIndex && track.index !== draggedTrackIndex ? 'drop-target' : ''
                            ].filter(Boolean).join(' ')}
                            draggable={editingTrackIndex !== track.index}
                            onDragStart={(event) => onTrackDragStart(event, track.index)}
                            onDragOver={(event) => onTrackDragOver(event, track.index)}
                            onDrop={(event) => onTrackDrop(event, track.index)}
                            onDragEnd={onTrackDragEnd}
                        >
                            <div
                                className={`timeline-track-info ${activeTrackSet.has(track.index) ? 'active' : ''}`}
                                style={{ '--track-accent': instrumentColor } as React.CSSProperties}
                            >
                                <span className="timeline-track-dot" aria-hidden="true" />
                                <InstrumentIcon track={track} revision={trackNameRevision} className="timeline-track-icon" />
                                {editingTrackIndex === track.index ? (
                                    <input
                                        ref={renameInputRef}
                                        className="timeline-track-name-input"
                                        value={draftTrackName}
                                        onChange={(event) => setDraftTrackName(event.target.value)}
                                        onBlur={() => commitRenamingTrack(track.index)}
                                        onClick={(event) => event.stopPropagation()}
                                        onMouseDown={(event) => event.stopPropagation()}
                                        onKeyDown={(event) => {
                                            if (event.key === 'Enter') {
                                                event.preventDefault();
                                                commitRenamingTrack(track.index);
                                            }
                                            if (event.key === 'Escape') {
                                                event.preventDefault();
                                                cancelRenamingTrack();
                                            }
                                        }}
                                        aria-label={`Rename ${track.name}`}
                                    />
                                ) : (
                                    <div className="track-name" onClick={() => onToggleTrack(track.index)}>
                                        <strong>{track.name}</strong>
                                    </div>
                                )}
                                <button
                                    className="timeline-rename-button"
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        startRenamingTrack(track);
                                    }}
                                    onMouseDown={(event) => event.stopPropagation()}
                                    aria-label={`Rename ${track.name}`}
                                    title={`Rename ${track.name}`}
                                >
                                    <RenameIcon />
                                </button>
                                <div className="track-controls">
                                    <button
                                        className={`control-btn solo ${settings.solo ? 'active' : ''}`}
                                        type="button"
                                        onClick={() => onTrackSettingsChange(track.index, { solo: !settings.solo })}
                                    >
                                        S
                                    </button>
                                    <button
                                        className={`control-btn mute ${settings.mute ? 'active' : ''}`}
                                        type="button"
                                        onClick={() => onTrackSettingsChange(track.index, { mute: !settings.mute })}
                                    >
                                        M
                                    </button>
                                    <button
                                        className="control-btn delete-track"
                                        type="button"
                                        disabled={timelineTracks.length <= 1}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            onRequestDeleteTrack(track.index);
                                        }}
                                        onMouseDown={(event) => event.stopPropagation()}
                                        aria-label={`Delete ${track.name}`}
                                        title={timelineTracks.length <= 1 ? 'Cannot delete the only track' : `Delete ${track.name}`}
                                    >
                                        <TrashIcon />
                                    </button>
                                </div>
                            </div>
                            <div
                                className={`timeline-visual ${timelineMode === 'timeline' ? 'timeline-visual-notes' : ''}`}
                                ref={trackPosition === 0 ? visualRef : null}
                                onClick={(event) => handleTimelineClick(event, track.index)}
                            >
                                {timelineMode === 'bars' ? (
                                    <TimelineBarsCanvas
                                        barStates={barStates}
                                        barPositions={barPositions}
                                        barStartTicks={barStartTicks}
                                        totalTicks={totalTicks}
                                        instrumentColor={instrumentColor}
                                        minorGridPcts={gridData.minorPcts}
                                        majorGridPcts={gridData.majorPcts}
                                        isLightTheme={isLightTheme}
                                    />
                                ) : (
                                    <TimelineNotesCanvas
                                        noteEvents={noteEvents}
                                        totalTicks={totalTicks}
                                        color={instrumentColor}
                                        minorGridPcts={gridData.minorPcts}
                                        majorGridPcts={gridData.majorPcts}
                                        isLightTheme={isLightTheme}
                                    />
                                )}
                            </div>
                        </div>
                    );
                })}
                </div>
            </div>
            </>
            )}
        </div>
    );
}));

TimelineView.displayName = 'TimelineView';

export default TimelineView;
