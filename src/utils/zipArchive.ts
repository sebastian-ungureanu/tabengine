const ZIP_LOCAL_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;

export interface ZipCentralEntry {
  name: string;
  nameBytes: Uint8Array;
  compressionMethod: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  rawData: Uint8Array;
  modTime: number;
  modDate: number;
  externalAttrs: number;
}

const UTF8_DECODER = new TextDecoder('utf-8');
const UTF8_ENCODER = new TextEncoder();

let crcTable: Uint32Array | null = null;

const getCrcTable = (): Uint32Array => {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  crcTable = table;
  return table;
};

export const computeCrc32 = (data: Uint8Array): number => {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = table[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

export const isZipBuffer = (bytes: Uint8Array): boolean => {
  return (
    bytes.length >= 22 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
};

const findEocdOffset = (view: DataView): number => {
  const minOffset = Math.max(0, view.byteLength - 65557);
  for (let offset = view.byteLength - 22; offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) === ZIP_EOCD_SIG) {
      return offset;
    }
  }
  return -1;
};

export const readZipEntries = (bytes: Uint8Array): ZipCentralEntry[] | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(view);
  if (eocdOffset < 0) return null;

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);
  if (centralDirOffset >= bytes.length) return null;

  const entries: ZipCentralEntry[] = [];
  let cursor = centralDirOffset;

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== ZIP_CENTRAL_HEADER_SIG) {
      return null;
    }

    const compressionMethod = view.getUint16(cursor + 10, true);
    const modTime = view.getUint16(cursor + 12, true);
    const modDate = view.getUint16(cursor + 14, true);
    const crc32 = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const externalAttrs = view.getUint32(cursor + 38, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    const name = UTF8_DECODER.decode(nameBytes);

    if (
      localHeaderOffset + 30 > bytes.length ||
      view.getUint32(localHeaderOffset, true) !== ZIP_LOCAL_HEADER_SIG
    ) {
      return null;
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) return null;

    entries.push({
      name,
      nameBytes,
      compressionMethod,
      crc32,
      compressedSize,
      uncompressedSize,
      rawData: bytes.subarray(dataStart, dataEnd),
      modTime,
      modDate,
      externalAttrs
    });

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
};

export const inflateRaw = async (compressed: Uint8Array): Promise<Uint8Array> => {
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
};

export const extractZipEntryBytes = async (entry: ZipCentralEntry): Promise<Uint8Array> => {
  if (entry.compressionMethod === 0) {
    const out = new Uint8Array(entry.rawData.byteLength);
    out.set(entry.rawData);
    return out;
  }
  if (entry.compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
    return inflateRaw(entry.rawData);
  }
  throw new Error(`Unsupported ZIP compression method ${entry.compressionMethod} for "${entry.name}".`);
};

const getDosDateTime = (date = new Date()): { modTime: number; modDate: number } => {
  const year = Math.max(1980, date.getFullYear());
  const modDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const modTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  return { modTime, modDate };
};

export const createStoredZipEntry = (
  name: string,
  data: Uint8Array | string,
  date = new Date()
): ZipCentralEntry => {
  const rawData = typeof data === 'string' ? UTF8_ENCODER.encode(data) : data;
  const nameBytes = UTF8_ENCODER.encode(name);
  const { modTime, modDate } = getDosDateTime(date);
  return {
    name,
    nameBytes,
    compressionMethod: 0,
    crc32: computeCrc32(rawData),
    compressedSize: rawData.byteLength,
    uncompressedSize: rawData.byteLength,
    rawData,
    modTime,
    modDate,
    externalAttrs: 0
  };
};

export const buildZipBuffer = (entries: ZipCentralEntry[]): ArrayBuffer => {
  let localTotal = 0;
  let centralTotal = 0;
  for (const entry of entries) {
    localTotal += 30 + entry.nameBytes.length + entry.rawData.length;
    centralTotal += 46 + entry.nameBytes.length;
  }

  const out = new Uint8Array(localTotal + centralTotal + 22);
  const view = new DataView(out.buffer);
  let localCursor = 0;
  let centralCursor = localTotal;

  for (const entry of entries) {
    const localOffset = localCursor;

    view.setUint32(localCursor, ZIP_LOCAL_HEADER_SIG, true);
    view.setUint16(localCursor + 4, 20, true);
    view.setUint16(localCursor + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(localCursor + 8, entry.compressionMethod, true);
    view.setUint16(localCursor + 10, entry.modTime, true);
    view.setUint16(localCursor + 12, entry.modDate, true);
    view.setUint32(localCursor + 14, entry.crc32, true);
    view.setUint32(localCursor + 18, entry.compressedSize, true);
    view.setUint32(localCursor + 22, entry.uncompressedSize, true);
    view.setUint16(localCursor + 26, entry.nameBytes.length, true);
    view.setUint16(localCursor + 28, 0, true);
    out.set(entry.nameBytes, localCursor + 30);
    localCursor += 30 + entry.nameBytes.length;
    out.set(entry.rawData, localCursor);
    localCursor += entry.rawData.length;

    view.setUint32(centralCursor, ZIP_CENTRAL_HEADER_SIG, true);
    view.setUint16(centralCursor + 4, 20, true);
    view.setUint16(centralCursor + 6, 20, true);
    view.setUint16(centralCursor + 8, 0x0800, true);
    view.setUint16(centralCursor + 10, entry.compressionMethod, true);
    view.setUint16(centralCursor + 12, entry.modTime, true);
    view.setUint16(centralCursor + 14, entry.modDate, true);
    view.setUint32(centralCursor + 16, entry.crc32, true);
    view.setUint32(centralCursor + 20, entry.compressedSize, true);
    view.setUint32(centralCursor + 24, entry.uncompressedSize, true);
    view.setUint16(centralCursor + 28, entry.nameBytes.length, true);
    view.setUint16(centralCursor + 30, 0, true);
    view.setUint16(centralCursor + 32, 0, true);
    view.setUint16(centralCursor + 34, 0, true);
    view.setUint16(centralCursor + 36, 0, true);
    view.setUint32(centralCursor + 38, entry.externalAttrs, true);
    view.setUint32(centralCursor + 42, localOffset, true);
    out.set(entry.nameBytes, centralCursor + 46);
    centralCursor += 46 + entry.nameBytes.length;
  }

  view.setUint32(centralCursor, ZIP_EOCD_SIG, true);
  view.setUint16(centralCursor + 4, 0, true);
  view.setUint16(centralCursor + 6, 0, true);
  view.setUint16(centralCursor + 8, entries.length, true);
  view.setUint16(centralCursor + 10, entries.length, true);
  view.setUint32(centralCursor + 12, centralTotal, true);
  view.setUint32(centralCursor + 16, localTotal, true);
  view.setUint16(centralCursor + 20, 0, true);

  return out.buffer;
};
