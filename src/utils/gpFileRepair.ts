import {
  buildZipBuffer,
  computeCrc32,
  inflateRaw,
  isZipBuffer,
  readZipEntries
} from './zipArchive';

const SCORE_GPIF_PATH = 'Content/score.gpif';

interface XmlSection {
  start: number;
  end: number;
  content: string;
}

interface EpochTable {
  epochMap: Map<string, string>;
  firstByOldId: Map<string, string>;
  list: Array<{ oldId: string; epoch: number; newId: string }>;
  hasDuplicates: boolean;
}

const UTF8_DECODER = new TextDecoder('utf-8');
const UTF8_ENCODER = new TextEncoder();

const findContainerSection = (xml: string, containerTag: string, childTag: string): XmlSection | null => {
  const openRe = new RegExp(`<${containerTag}>\\s*<${childTag}\\b`);
  const match = openRe.exec(xml);
  if (!match) return null;

  const start = match.index;
  const endTag = `</${containerTag}>`;
  const endIdx = xml.indexOf(endTag, start);
  if (endIdx < 0) return null;

  const end = endIdx + endTag.length;
  return { start, end, content: xml.slice(start, end) };
};

const hasDuplicateIdsInSection = (sectionXml: string, itemTag: string): boolean => {
  const re = new RegExp(`<${itemTag}\\b[^>]*\\bid="(\\d+)"`, 'g');
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = re.exec(sectionXml)) !== null) {
    const id = match[1];
    if (seen.has(id)) return true;
    seen.add(id);
  }
  return false;
};

const buildEpochTable = (sectionXml: string, itemTag: string): EpochTable => {
  const re = new RegExp(`<${itemTag}\\b[^>]*\\bid="(\\d+)"`, 'g');
  const epochMap = new Map<string, string>();
  const firstByOldId = new Map<string, string>();
  const seenOldIds = new Set<string>();
  const list: Array<{ oldId: string; epoch: number; newId: string }> = [];

  let epoch = 0;
  let prevOld = -1;
  let nextNewId = 0;
  let hasDuplicates = false;
  let match: RegExpExecArray | null;

  while ((match = re.exec(sectionXml)) !== null) {
    const oldId = match[1];
    if (seenOldIds.has(oldId)) {
      hasDuplicates = true;
    } else {
      seenOldIds.add(oldId);
    }

    const oldNum = Number(oldId);
    if (prevOld !== -1 && oldNum <= prevOld) {
      epoch += 1;
    }
    prevOld = oldNum;

    const newId = String(nextNewId++);
    epochMap.set(`${epoch}:${oldId}`, newId);
    if (!firstByOldId.has(oldId)) {
      firstByOldId.set(oldId, newId);
    }
    list.push({ oldId, epoch, newId });
  }

  return { epochMap, firstByOldId, list, hasDuplicates };
};

const lookupEpochId = (table: EpochTable, epoch: number, oldId: string): string => {
  return (
    table.epochMap.get(`${epoch}:${oldId}`) ??
    table.epochMap.get(`${epoch - 1}:${oldId}`) ??
    table.epochMap.get(`${epoch + 1}:${oldId}`) ??
    table.firstByOldId.get(oldId) ??
    oldId
  );
};

export const repairGpifDuplicateIds = (xml: string): string | null => {
  const masterBarsSec = findContainerSection(xml, 'MasterBars', 'MasterBar');
  const barsSec = findContainerSection(xml, 'Bars', 'Bar');
  const voicesSec = findContainerSection(xml, 'Voices', 'Voice');
  const beatsSec = findContainerSection(xml, 'Beats', 'Beat');
  const notesSec = findContainerSection(xml, 'Notes', 'Note');

  if (!masterBarsSec || !barsSec || !voicesSec || !beatsSec || !notesSec) {
    return null;
  }

  if (
    !hasDuplicateIdsInSection(barsSec.content, 'Bar') &&
    !hasDuplicateIdsInSection(voicesSec.content, 'Voice') &&
    !hasDuplicateIdsInSection(beatsSec.content, 'Beat') &&
    !hasDuplicateIdsInSection(notesSec.content, 'Note')
  ) {
    return null;
  }

  const barTable = buildEpochTable(barsSec.content, 'Bar');
  const voiceTable = buildEpochTable(voicesSec.content, 'Voice');
  const beatTable = buildEpochTable(beatsSec.content, 'Beat');
  const noteTable = buildEpochTable(notesSec.content, 'Note');

  const mbBarMatches = [...masterBarsSec.content.matchAll(/<Bars>([^<]*)<\/Bars>/g)];
  const matrix = mbBarMatches.map(m => m[1].trim().split(/\s+/).filter(Boolean));
  const numMeasures = matrix.length;
  const maxCols = matrix.reduce((max, row) => Math.max(max, row.length), 0);
  const newMatrix = matrix.map(row => [...row]);

  let barRefEpoch = 0;
  let prevBarRef = -1;
  for (let col = 0; col < maxCols; col++) {
    for (let row = 0; row < numMeasures; row++) {
      const oldId = matrix[row][col];
      if (!oldId || oldId === '-1') continue;
      const oldNum = Number(oldId);
      if (prevBarRef !== -1 && oldNum <= prevBarRef) {
        barRefEpoch += 1;
      }
      prevBarRef = oldNum;
      newMatrix[row][col] = lookupEpochId(barTable, barRefEpoch, oldId);
    }
  }

  let mbIdx = 0;
  const newMasterBars = masterBarsSec.content.replace(/<Bars>([^<]*)<\/Bars>/g, () => {
    return `<Bars>${newMatrix[mbIdx++].join(' ')}</Bars>`;
  });

  let barDefIdx = 0;
  let voiceRefEpoch = 0;
  let prevVoiceRef = -1;
  const newBars = barsSec.content.replace(/<Bar\b([^>]*)>([\s\S]*?)<\/Bar>/g, (_match, attrs: string, body: string) => {
    const newId = barTable.list[barDefIdx++]?.newId;
    const nextAttrs = newId !== undefined ? attrs.replace(/\bid="\d+"/, `id="${newId}"`) : attrs;
    const nextBody = body.replace(/<Voices>([^<]*)<\/Voices>/, (_vm, raw: string) => {
      const ids = raw.trim().split(/\s+/).filter(Boolean).map(oldVid => {
        if (oldVid === '-1') return '-1';
        const n = Number(oldVid);
        if (prevVoiceRef !== -1 && n <= prevVoiceRef) {
          voiceRefEpoch += 1;
        }
        prevVoiceRef = n;
        return lookupEpochId(voiceTable, voiceRefEpoch, oldVid);
      });
      return `<Voices>${ids.join(' ')}</Voices>`;
    });
    return `<Bar${nextAttrs}>${nextBody}</Bar>`;
  });

  let voiceDefIdx = 0;
  let beatRefEpoch = 0;
  let prevBeatRef = -1;
  const newVoices = voicesSec.content.replace(/<Voice\b([^>]*)>([\s\S]*?)<\/Voice>/g, (_match, attrs: string, body: string) => {
    const newId = voiceTable.list[voiceDefIdx++]?.newId;
    const nextAttrs = newId !== undefined ? attrs.replace(/\bid="\d+"/, `id="${newId}"`) : attrs;
    const nextBody = body.replace(/<Beats>([^<]*)<\/Beats>/, (_bm, raw: string) => {
      const ids = raw.trim().split(/\s+/).filter(Boolean).map(oldBid => {
        if (oldBid === '-1') return '-1';
        const n = Number(oldBid);
        if (prevBeatRef !== -1 && n <= prevBeatRef) {
          beatRefEpoch += 1;
        }
        prevBeatRef = n;
        return lookupEpochId(beatTable, beatRefEpoch, oldBid);
      });
      return `<Beats>${ids.join(' ')}</Beats>`;
    });
    return `<Voice${nextAttrs}>${nextBody}</Voice>`;
  });

  let beatDefIdx = 0;
  let noteRefEpoch = 0;
  let prevNoteRef = -1;
  const newBeats = beatsSec.content.replace(/<Beat\b([^>]*)>([\s\S]*?)<\/Beat>/g, (_match, attrs: string, body: string) => {
    const newId = beatTable.list[beatDefIdx++]?.newId;
    const nextAttrs = newId !== undefined ? attrs.replace(/\bid="\d+"/, `id="${newId}"`) : attrs;
    const nextBody = body.replace(/<Notes>([^<]*)<\/Notes>/, (_nm, raw: string) => {
      const ids = raw.trim().split(/\s+/).filter(Boolean).map(oldNid => {
        if (oldNid === '-1') return '-1';
        const n = Number(oldNid);
        if (prevNoteRef !== -1 && n <= prevNoteRef) {
          noteRefEpoch += 1;
        }
        prevNoteRef = n;
        return lookupEpochId(noteTable, noteRefEpoch, oldNid);
      });
      return `<Notes>${ids.join(' ')}</Notes>`;
    });
    return `<Beat${nextAttrs}>${nextBody}</Beat>`;
  });

  let noteDefIdx = 0;
  const newNotes = notesSec.content.replace(/<Note\b([^>]*)>/g, (_match, attrs: string) => {
    const newId = noteTable.list[noteDefIdx++]?.newId;
    const nextAttrs = newId !== undefined ? attrs.replace(/\bid="\d+"/, `id="${newId}"`) : attrs;
    return `<Note${nextAttrs}>`;
  });

  const replacements = [
    { ...masterBarsSec, next: newMasterBars },
    { ...barsSec, next: newBars },
    { ...voicesSec, next: newVoices },
    { ...beatsSec, next: newBeats },
    { ...notesSec, next: newNotes }
  ].sort((a, b) => b.start - a.start);

  let fixedXml = xml;
  for (const part of replacements) {
    fixedXml = fixedXml.slice(0, part.start) + part.next + fixedXml.slice(part.end);
  }

  return fixedXml;
};

/**
 * Repairs Guitar Pro 7/8 (.gp) files whose Content/score.gpif contains duplicate
 * Bar/Voice/Beat/Note IDs (e.g. from older alphaTab 1.8.x exports) so alphaTab can
 * load them cleanly. Returns the original buffer untouched if no repair is needed.
 */
export const repairGpBufferIfNeeded = async (buffer: ArrayBuffer): Promise<ArrayBuffer> => {
  try {
    const bytes = new Uint8Array(buffer);
    if (!isZipBuffer(bytes)) return buffer;

    const entries = readZipEntries(bytes);
    if (!entries) return buffer;

    const gpifIndex = entries.findIndex(entry => entry.name === SCORE_GPIF_PATH);
    if (gpifIndex < 0) return buffer;

    const gpifEntry = entries[gpifIndex];
    let xmlBytes: Uint8Array;
    if (gpifEntry.compressionMethod === 0) {
      xmlBytes = gpifEntry.rawData;
    } else if (gpifEntry.compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
      xmlBytes = await inflateRaw(gpifEntry.rawData);
    } else {
      return buffer;
    }

    const xml = UTF8_DECODER.decode(xmlBytes);
    const fixedXml = repairGpifDuplicateIds(xml);
    if (fixedXml === null) return buffer;

    const encoded = UTF8_ENCODER.encode(fixedXml);
    const updatedEntries = entries.map((entry, idx) => (
      idx === gpifIndex
        ? {
            ...entry,
            compressionMethod: 0,
            crc32: computeCrc32(encoded),
            compressedSize: encoded.length,
            uncompressedSize: encoded.length,
            rawData: encoded
          }
        : entry
    ));

    return buildZipBuffer(updatedEntries);
  } catch {
    return buffer;
  }
};
