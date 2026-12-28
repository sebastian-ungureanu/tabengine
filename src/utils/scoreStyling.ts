import * as alphaTab from '@coderline/alphatab';

export type ScoreSurfaceMode = 'paper' | 'dark';
export type ScoreLayoutMode = 'page' | 'horizontal';

const SCORE_SANS_FAMILIES = ['Geist', 'Segoe UI', 'system-ui', 'sans-serif'];
const SCORE_MONO_FAMILIES = ['GeistMono', 'Consolas', 'ui-monospace', 'monospace'];

const makeSansFont = (
  size: number,
  style: alphaTab.model.FontStyle = alphaTab.model.FontStyle.Plain,
  weight: alphaTab.model.FontWeight = alphaTab.model.FontWeight.Regular
): alphaTab.model.Font => {
  return alphaTab.model.Font.withFamilyList([...SCORE_SANS_FAMILIES], size, style, weight);
};

const makeMonoFont = (
  size: number,
  style: alphaTab.model.FontStyle = alphaTab.model.FontStyle.Plain,
  weight: alphaTab.model.FontWeight = alphaTab.model.FontWeight.Regular
): alphaTab.model.Font => {
  return alphaTab.model.Font.withFamilyList([...SCORE_MONO_FAMILIES], size, style, weight);
};

interface ScoreColorPalette {
  mainGlyphColor: alphaTab.model.Color;
  secondaryGlyphColor: alphaTab.model.Color;
  staffLineColor: alphaTab.model.Color;
  barSeparatorColor: alphaTab.model.Color;
  barNumberColor: alphaTab.model.Color;
  scoreInfoColor: alphaTab.model.Color;
  selectedNoteColor: alphaTab.model.Color;
}

const PAPER_SCORE_PALETTE: ScoreColorPalette = {
  mainGlyphColor: new alphaTab.model.Color(20, 27, 38, 255),       // #141b26 deep slate ink
  secondaryGlyphColor: new alphaTab.model.Color(20, 27, 38, 112),  // rgba(20, 27, 38, 0.44)
  staffLineColor: new alphaTab.model.Color(176, 188, 206, 255),    // #b0bcce crisp cool slate lines
  barSeparatorColor: new alphaTab.model.Color(51, 65, 85, 255),    // #334155 refined barlines
  barNumberColor: new alphaTab.model.Color(109, 40, 217, 255),     // #6d28d9 brand-aligned deep violet
  scoreInfoColor: new alphaTab.model.Color(15, 23, 42, 255),       // #0f172a crisp title header
  selectedNoteColor: new alphaTab.model.Color(124, 58, 237, 255)   // #7c3aed vibrant violet selection
};

const DARK_SCORE_PALETTE: ScoreColorPalette = {
  mainGlyphColor: new alphaTab.model.Color(232, 238, 248, 255),      // #e8eef8 soft moonlight ink
  secondaryGlyphColor: new alphaTab.model.Color(226, 234, 248, 108), // rgba(226, 234, 248, 0.42)
  staffLineColor: new alphaTab.model.Color(62, 74, 97, 255),         // #3e4a61 balanced dark-slate lines
  barSeparatorColor: new alphaTab.model.Color(107, 122, 148, 255),   // #6b7a94 clear barlines
  barNumberColor: new alphaTab.model.Color(167, 139, 250, 255),      // #a78bfa luminous soft violet
  scoreInfoColor: new alphaTab.model.Color(243, 246, 252, 255),      // #f3f6fc bright header text
  selectedNoteColor: new alphaTab.model.Color(167, 139, 250, 255)    // #a78bfa high-contrast dark selection
};

export const getSelectedNoteColor = (mode: ScoreSurfaceMode): alphaTab.model.Color => {
  return mode === 'dark' ? DARK_SCORE_PALETTE.selectedNoteColor : PAPER_SCORE_PALETTE.selectedNoteColor;
};

/**
 * Replaces alphaTab's default Georgia/Arial typography across every notation element
 * with the bundled Geist & GeistMono typeface pair.
 */
export const applyModernScoreTypography = (resources: alphaTab.RenderingResources): void => {
  const { Plain, Italic } = alphaTab.model.FontStyle;
  const { Regular, Bold } = alphaTab.model.FontWeight;
  const El = alphaTab.NotationElement;

  // Fret numbers & numbered notation
  resources.tablatureFont = makeSansFont(13, Plain, Bold);
  resources.graceFont = makeSansFont(10.5, Plain, Bold);
  resources.numberedNotationFont = makeSansFont(14, Plain, Bold);
  resources.numberedNotationGraceFont = makeSansFont(11.5, Plain, Bold);

  const fonts = resources.elementFonts;

  // Score header block
  fonts.set(El.ScoreTitle, makeSansFont(28, Plain, Bold));
  fonts.set(El.ScoreSubTitle, makeSansFont(16, Plain, Regular));
  fonts.set(El.ScoreArtist, makeSansFont(17, Plain, Bold));
  fonts.set(El.ScoreAlbum, makeSansFont(14.5, Italic, Regular));
  fonts.set(El.ScoreWords, makeSansFont(13, Plain, Regular));
  fonts.set(El.ScoreMusic, makeSansFont(13, Plain, Regular));
  fonts.set(El.ScoreWordsAndMusic, makeSansFont(13, Plain, Regular));
  fonts.set(El.ScoreCopyright, makeSansFont(11.5, Plain, Bold));

  // Structural navigation, bar numbers, tuning & track labels
  fonts.set(El.BarNumber, makeMonoFont(11, Plain, Bold));
  fonts.set(El.RepeatCount, makeMonoFont(11.5, Plain, Bold));
  fonts.set(El.EffectBeatTimer, makeMonoFont(11, Plain, Regular));
  fonts.set(El.GuitarTuning, makeMonoFont(11.5, Plain, Regular));
  fonts.set(El.TrackNames, makeSansFont(12.5, Plain, Bold));
  fonts.set(El.EffectMarker, makeSansFont(13.5, Plain, Bold));
  fonts.set(El.EffectAlternateEndings, makeSansFont(13, Plain, Bold));
  fonts.set(El.EffectDirections, makeSansFont(13, Italic, Bold));
  fonts.set(El.EffectTempo, makeSansFont(12.5, Plain, Bold));

  // Chords & diagrams
  fonts.set(El.EffectChordNames, makeSansFont(13.5, Plain, Bold));
  fonts.set(El.ChordDiagrams, makeSansFont(12, Plain, Bold));
  fonts.set(El.ChordDiagramFretboardNumbers, makeMonoFont(10.5, Plain, Bold));

  // Articulations, lyrics & playing technique annotations
  const techniqueAnnotationFont = makeSansFont(11.5, Italic, Regular);
  fonts.set(El.EffectCapo, makeSansFont(12, Plain, Bold));
  fonts.set(El.EffectFreeTime, techniqueAnnotationFont);
  fonts.set(El.EffectLyrics, makeSansFont(13, Plain, Regular));
  fonts.set(El.EffectText, makeSansFont(12.5, Plain, Regular));
  fonts.set(El.EffectTap, makeSansFont(11.5, Plain, Bold));
  fonts.set(El.EffectPalmMute, techniqueAnnotationFont);
  fonts.set(El.EffectLetRing, techniqueAnnotationFont);
  fonts.set(El.EffectBeatBarre, techniqueAnnotationFont);
  fonts.set(El.EffectTripletFeel, techniqueAnnotationFont);
  fonts.set(El.EffectHarmonics, techniqueAnnotationFont);
  fonts.set(El.EffectPickSlide, techniqueAnnotationFont);
  fonts.set(El.EffectRasgueado, techniqueAnnotationFont);
  fonts.set(El.EffectWhammyBar, techniqueAnnotationFont);
  fonts.set(El.EffectFingering, makeSansFont(12, Plain, Bold));
  fonts.set(El.ScoreBendSlur, makeSansFont(11, Plain, Bold));
  fonts.set(El.EffectHammerOnPullOffText, makeSansFont(11, Italic, Regular));
  fonts.set(El.EffectSlideText, makeSansFont(11, Italic, Regular));
};

/**
 * Applies modern system breathing room, balanced proportional horizontal spacing,
 * Dorico-style trailing-system justification, and comfortable tab string spacing.
 */
export const applyModernScoreLayout = (
  display: alphaTab.DisplaySettings,
  layoutMode: ScoreLayoutMode = 'page'
): void => {
  if (layoutMode === 'horizontal') {
    display.layoutMode = alphaTab.LayoutMode.Horizontal;
    display.padding = [24, 20, 36, 20];
    // alphaTab's HorizontalScreenLayout omits system.topPadding when painting partials
    // (`paintPartial(..., system.y)`), while buildBoundingsLookup includes it.
    // Keeping firstSystemPaddingTop at 0 keeps rendered staves and boundsLookup aligned.
    display.firstSystemPaddingTop = 0;
  } else {
    display.layoutMode = alphaTab.LayoutMode.Page;
    display.padding = [36, 32, 36, 36];
    display.firstSystemPaddingTop = 10;
  }
  display.systemPaddingTop = 14;
  display.systemPaddingBottom = 16;
  display.lastSystemPaddingBottom = 12;
  display.accoladeBarPaddingRight = 5;
  display.inlineTuningPaddingRight = 8;
  display.systemLabelPaddingRight = 8;
  display.spacingRatio = 1.48;
  display.lastSystemFillThreshold = 0.55;

  // Give stacked tab digits slightly more vertical air than the 13px default
  display.resources.engravingSettings.tabLineSpacing = 15;
  display.resources.engravingSettings.staffLineThickness = 1.05;
};

/**
 * Applies the active score sheet color palette (crisp Modern Paper or Dark Studio Sheet).
 */
export const applyScoreSurfaceColors = (
  resources: alphaTab.RenderingResources,
  mode: ScoreSurfaceMode
): void => {
  const palette = mode === 'dark' ? DARK_SCORE_PALETTE : PAPER_SCORE_PALETTE;
  resources.mainGlyphColor = palette.mainGlyphColor;
  resources.secondaryGlyphColor = palette.secondaryGlyphColor;
  resources.staffLineColor = palette.staffLineColor;
  resources.barSeparatorColor = palette.barSeparatorColor;
  resources.barNumberColor = palette.barNumberColor;
  resources.scoreInfoColor = palette.scoreInfoColor;
};

export const applyModernScoreStyle = (
  settings: alphaTab.Settings,
  mode: ScoreSurfaceMode,
  layoutMode: ScoreLayoutMode = 'page'
): void => {
  applyModernScoreTypography(settings.display.resources);
  applyModernScoreLayout(settings.display, layoutMode);
  applyScoreSurfaceColors(settings.display.resources, mode);
};
