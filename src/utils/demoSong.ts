import * as alphaTab from '@coderline/alphatab';

export const DEMO_SONG_TITLE = 'Midnight Drive';
export const DEMO_SONG_ARTIST = 'Tab Engine';

/**
 * Built-in offline 4-track demo song (Lead Guitar, Rhythm Guitar, Electric Bass, Drum Kit)
 * in E minor at 120 BPM. Showcases sections, chords, bends, slides, hammer-ons/pull-offs,
 * palm mutes, harmonics, vibrato, and dynamics with zero external network dependencies.
 */
const DEMO_SONG_ALPHATEX = `
\\title ("${DEMO_SONG_TITLE}")
\\artist ("${DEMO_SONG_ARTIST}")
\\album ("Built-in Demo")
\\tab ("Tab Engine")
\\tempo (120)

\\track ("Lead Guitar" "Lead")
  \\staff {score tabs}
  \\instrument (29)
  \\tuning (E4 B3 G3 D3 A2 E2)
  \\ks (Eminor)
  \\ts (4 4)

  \\section ("A" "Intro")
  :8 0.6{lr}{dy mf} 2.5{lr} 2.4{lr} 0.3{lr} 0.2{lr} 0.1{lr} 0.2{lr} 0.3{lr} |
  :8 3.5{lr} 2.4{lr} 0.3{lr} 1.2{lr} 0.1{lr} 1.2{lr} 0.3{lr} 2.4{lr} |
  :8 3.6{lr} 2.5{lr} 0.4{lr} 0.3{lr} 3.2{lr} 0.3{lr} 0.4{lr} 2.5{lr} |
  :8 0.4{lr} 2.3{lr} 3.2{lr} 2.1{lr} 3.2{lr} 2.3{lr} 0.4{lr} 2.3{lr} |

  \\section ("B" "Main Riff")
  :8 0.6{pm}{dy f} 0.6{pm} 7.5{h} 9.5 0.6{pm} 0.6{pm} 10.5{s} 9.5 |
  :8 0.6{pm} 0.6{pm} 7.5{h} 9.5 :4 10.5{v} :8 9.5 7.5 |
  :8 3.5{pm} 3.5{pm} 7.4{h} 9.4 3.5{pm} 3.5{pm} 10.4{s} 9.4 |
  :8 5.5{pm} 5.5{pm} 7.4{h} 9.4 :4 7.3{v} :4 9.4{v} |

  \\section ("C" "Chorus")
  :4 12.1{v}{dy ff} :8 15.2{b (0 4)} 12.1 :4 15.2{v} :8 12.2 15.2 |
  :4 12.1{v} :8 10.1 12.1 :4 10.1{v} :8 8.1 7.1 |
  :4 8.2{v} :8 10.2{h} 12.2 :4 10.2{v} :8 8.2 7.2 |
  :4 7.3{b (0 4)} :8 7.3 5.3 :2 7.3{v} |

  \\section ("D" "Outro")
  :8 12.1{dy f} 10.1 8.1 7.1 8.2 7.2 5.2 7.2 |
  :8 9.3 7.3 5.3 4.3 5.4 4.4 2.4 0.4 |
  :4 12.1{nh} :4 12.2{nh} :4 12.3{nh} :4 7.4{nh} |
  :1 (0.6{lr} 2.5{lr} 2.4{lr} 0.3{lr} 0.2{lr} 0.1{lr}){dy mf} |

\\track ("Rhythm Guitar" "Rhythm")
  \\staff {score tabs}
  \\instrument (27)
  \\tuning (E4 B3 G3 D3 A2 E2)
  \\ks (Eminor)
  \\ts (4 4)

  :2 (0.6 2.5 2.4 0.3 0.2 0.1){ch "Em" dy mp bd} :2 (0.6 2.5 2.4 0.3 0.2 0.1){bu} |
  :2 (3.5 2.4 0.3 1.2 0.1){ch "C" bd} :2 (3.5 2.4 0.3 1.2 0.1){bu} |
  :2 (3.6 2.5 0.4 0.3 3.2 3.1){ch "G" bd} :2 (3.6 2.5 0.4 0.3 3.2 3.1){bu} |
  :2 (0.4 2.3 3.2 2.1){ch "D" bd} :2 (0.4 2.3 3.2 2.1){bu} |

  :4 (0.6 2.5 2.4){ch "Em" dy mf} :8 (0.6{pm} 2.5{pm}) (0.6{pm} 2.5{pm}) :4 (0.6 2.5 2.4) :4 (0.6{pm} 2.5{pm}) |
  :4 (0.6 2.5 2.4) :8 (0.6{pm} 2.5{pm}) (0.6{pm} 2.5{pm}) :4 (3.6 5.5 5.4){ch "G"} :4 (2.6 4.5 4.4) |
  :4 (3.5 5.4 5.3){ch "C"} :8 (3.5{pm} 5.4{pm}) (3.5{pm} 5.4{pm}) :4 (3.5 5.4 5.3) :4 (3.5{pm} 5.4{pm}) |
  :4 (5.5 7.4 7.3){ch "D"} :8 (5.5{pm} 7.4{pm}) (5.5{pm} 7.4{pm}) :4 (5.5 7.4 7.3) :4 (2.5 4.4 4.3){ch "B5"} |

  :4 (0.6 2.5 2.4){ch "Em" dy f} :4 (0.6 2.5 2.4) :4 (0.6 2.5 2.4) :4 (0.6 2.5 2.4) |
  :4 (3.5 5.4 5.3){ch "C"} :4 (3.5 5.4 5.3) :4 (3.5 5.4 5.3) :4 (3.5 5.4 5.3) |
  :4 (3.6 5.5 5.4){ch "G"} :4 (3.6 5.5 5.4) :4 (3.6 5.5 5.4) :4 (3.6 5.5 5.4) |
  :4 (5.5 7.4 7.3){ch "D"} :4 (5.5 7.4 7.3) :4 (2.5 4.4 4.3){ch "B5"} :4 (2.5 4.4 4.3) |

  :2 (0.6 2.5 2.4 0.3 0.2 0.1){ch "Em" dy mf} :2 (3.5 2.4 0.3 1.2 0.1){ch "C"} |
  :2 (3.6 2.5 0.4 0.3 3.2 3.1){ch "G"} :2 (0.4 2.3 3.2 2.1){ch "D"} |
  :2 (0.5 2.4 2.3 1.2 0.1){ch "Am"} :2 (2.5 1.4 2.3 0.2 2.1){ch "B7"} |
  :1 (0.6{lr} 2.5{lr} 2.4{lr} 0.3{lr} 0.2{lr} 0.1{lr}){ch "Em" dy mp} |

\\track ("Electric Bass" "Bass")
  \\staff {score tabs}
  \\instrument (33)
  \\tuning (G2 D2 A1 E1)
  \\ks (Eminor)
  \\ts (4 4)

  :2 0.4{dy mp} :2 0.4 |
  :2 3.3 :2 3.3 |
  :2 3.4 :2 3.4 |
  :2 5.3 :2 5.3 |

  :8 0.4{dy mf} 0.4 0.4 0.4 2.4 0.4 3.4 2.4 |
  :8 0.4 0.4 0.4 0.4 3.4 3.4 2.4 2.4 |
  :8 3.3 3.3 3.3 3.3 3.3 3.3 5.3 3.3 |
  :8 5.3 5.3 5.3 5.3 2.3 2.3 2.3 2.3 |

  :8 0.4{dy f} 0.4 7.3 0.4 0.4 0.4 7.3 5.3 |
  :8 3.3 3.3 5.2 3.3 3.3 3.3 5.2 3.3 |
  :8 3.4 3.4 5.3 3.4 3.4 3.4 5.3 3.4 |
  :8 5.3 5.3 7.2 5.3 2.3 2.3 4.2 2.3 |

  :4 0.4{dy mf} :4 0.4 :4 3.3 :4 3.3 |
  :4 3.4 :4 3.4 :4 5.3 :4 5.3 |
  :4 0.3 :4 0.3 :4 2.3 :4 2.3 |
  :1 0.4{dy mp} |

\\track ("Drum Kit" "Drums")
  \\staff {score}
  \\instrument (percussion)
  \\articulation (defaults)
  \\articulation (bd 36)
  \\articulation (sd 38)
  \\articulation (hhc 42)
  \\articulation (hho 46)
  \\articulation (crh 49)
  \\articulation (tmh 48)
  \\articulation (tml 45)
  \\articulation (flt 41)
  \\ts (4 4)

  :4 hhc{dy mp} :4 hhc :4 hhc :4 hhc |
  :4 hhc :4 hhc :4 hhc :4 hhc |
  :4 hhc :4 hhc :4 hhc :4 hhc |
  :4 hhc :4 hhc :8 sd sd :8 sd sd |

  :8 (bd crh){dy mf} hhc (sd hhc) hhc (bd hhc) (bd hhc) (sd hhc) hhc |
  :8 (bd hhc) hhc (sd hhc) hhc (bd hhc) hhc (sd hhc) hho |
  :8 (bd hhc) hhc (sd hhc) hhc (bd hhc) (bd hhc) (sd hhc) hhc |
  :8 (bd hhc) hhc (sd hhc) hhc (bd hhc) sd tmh tml |

  :8 (bd crh){dy f} hho (sd hho) hho (bd hho) (bd hho) (sd hho) hho |
  :8 (bd hho) hho (sd hho) hho (bd hho) hho (sd hho) hho |
  :8 (bd crh) hho (sd hho) hho (bd hho) (bd hho) (sd hho) hho |
  :8 (bd hho) hho (sd hho) hho (bd hho) sd tml flt |

  :8 (bd crh){dy mf} hhc (sd hhc) hhc (bd hhc) hhc (sd hhc) hhc |
  :8 (bd hhc) hhc (sd hhc) hhc (bd hhc) hhc (sd hhc) hhc |
  :4 (bd hhc) :4 (sd hhc) :4 (bd hhc) :4 (sd hho) |
  :1 (bd crh){dy mp} |
`;

export const createDemoScore = (settings?: alphaTab.Settings): alphaTab.model.Score => {
  return alphaTab.importer.ScoreLoader.loadAlphaTex(DEMO_SONG_ALPHATEX, settings);
};
