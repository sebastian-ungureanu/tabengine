export interface AlbumArtQuery {
  title?: string;
  artist?: string;
  album?: string;
}

export interface AlbumArtResult {
  thumbUrl: string;
  backdropUrl: string;
  collectionName?: string;
  artistName?: string;
}

interface ItunesSearchResult {
  artistName?: string;
  collectionName?: string;
  trackName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
}

interface ItunesSearchResponse {
  resultCount?: number;
  results?: ItunesSearchResult[];
}

interface CachedEntry {
  art: AlbumArtResult | null;
  expiresAt: number;
}

const STORAGE_KEY = 'tabengine.albumArt.v1';
const MAX_STORAGE_ENTRIES = 200;
const HIT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MISS_TTL_MS = 24 * 60 * 60 * 1000;

const PLACEHOLDER_TITLES = new Set([
  'untitled',
  'untitled song',
  'new song',
  'unknown',
  'unknown title'
]);

const PLACEHOLDER_ARTISTS = new Set([
  'unknown',
  'unknown artist',
  'various',
  'various artists',
  'artist'
]);

const memoryCache = new Map<string, AlbumArtResult | null>();
const inflightRequests = new Map<string, Promise<AlbumArtResult | null>>();

const cleanMetadataValue = (value?: string): string => {
  if (!value) return '';
  return value
    .replace(/\.(gp3|gp4|gp5|gpx|gp)$/i, '')
    .replace(/[[(]\s*(?:ver(?:sion)?\.?\s*\d+|v\d+|tab|guitar\s*pro|gp\d*|pro|bass\s*tab|drum\s*tab|chords?)\s*[\])]/gi, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const normalizeForMatch = (value: string): string => {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

const tokenize = (value: string): string[] => {
  const normalized = normalizeForMatch(value);
  return normalized ? normalized.split(' ').filter(Boolean) : [];
};

const isPlaceholderTitle = (title: string): boolean => {
  const norm = normalizeForMatch(title);
  if (!norm || PLACEHOLDER_TITLES.has(norm)) return true;
  return /^song\s+\d+$/.test(norm);
};

const isPlaceholderArtist = (artist: string): boolean => {
  const norm = normalizeForMatch(artist);
  return !norm || PLACEHOLDER_ARTISTS.has(norm);
};

export const getAlbumArtCacheKey = (query: AlbumArtQuery): string => {
  const title = cleanMetadataValue(query.title);
  const artist = cleanMetadataValue(query.artist);
  const album = cleanMetadataValue(query.album);
  const safeTitle = isPlaceholderTitle(title) ? '' : normalizeForMatch(title);
  const safeArtist = isPlaceholderArtist(artist) ? '' : normalizeForMatch(artist);
  const safeAlbum = normalizeForMatch(album);

  if (!safeTitle && !safeAlbum) {
    return '';
  }

  return `${safeArtist}|${safeAlbum}|${safeTitle}`;
};

const readStorageCache = (): Record<string, CachedEntry> => {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const writeStorageCache = (cache: Record<string, CachedEntry>) => {
  try {
    const now = Date.now();
    const entries = Object.entries(cache).filter(([, entry]) => entry && entry.expiresAt > now);
    const trimmed = entries.slice(-MAX_STORAGE_ENTRIES);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(trimmed)));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
};

export const getCachedAlbumArt = (query: AlbumArtQuery): AlbumArtResult | null | undefined => {
  const key = getAlbumArtCacheKey(query);
  if (!key) return null;

  if (memoryCache.has(key)) {
    return memoryCache.get(key) ?? null;
  }

  const stored = readStorageCache()[key];
  if (stored && stored.expiresAt > Date.now()) {
    memoryCache.set(key, stored.art);
    return stored.art;
  }

  return undefined;
};

const saveToCache = (key: string, art: AlbumArtResult | null) => {
  memoryCache.set(key, art);
  const cache = readStorageCache();
  cache[key] = {
    art,
    expiresAt: Date.now() + (art ? HIT_TTL_MS : MISS_TTL_MS)
  };
  writeStorageCache(cache);
};

const tokenOverlapScore = (needle: string, haystack: string): number => {
  const needleNorm = normalizeForMatch(needle);
  const haystackNorm = normalizeForMatch(haystack);
  if (!needleNorm || !haystackNorm) return 0;
  if (needleNorm === haystackNorm) return 1;
  if (haystackNorm.includes(needleNorm) || needleNorm.includes(haystackNorm)) return 0.85;

  const needleTokens = tokenize(needleNorm);
  const haystackSet = new Set(tokenize(haystackNorm));
  if (needleTokens.length === 0 || haystackSet.size === 0) return 0;

  let matched = 0;
  for (const token of needleTokens) {
    if (haystackSet.has(token)) {
      matched += 1;
    }
  }
  return matched / needleTokens.length;
};

const buildArtworkUrls = (rawUrl: string): { thumbUrl: string; backdropUrl: string } => {
  const sized = rawUrl.replace(/\/\d+x\d+bb\./i, '/{size}x{size}bb.');
  if (sized !== rawUrl) {
    return {
      thumbUrl: sized.replace(/\{size\}/g, '200'),
      backdropUrl: sized.replace(/\{size\}/g, '600')
    };
  }
  return {
    thumbUrl: rawUrl,
    backdropUrl: rawUrl
  };
};

const pickBestResult = (
  results: ItunesSearchResult[],
  query: { title: string; artist: string; album: string }
): AlbumArtResult | null => {
  let bestScore = 0;
  let bestMatch: ItunesSearchResult | null = null;

  for (const item of results) {
    const rawArt = item.artworkUrl100 || item.artworkUrl60;
    if (!rawArt) continue;

    const artistScore = query.artist
      ? tokenOverlapScore(query.artist, item.artistName || '')
      : 0;
    const albumScore = query.album
      ? tokenOverlapScore(query.album, item.collectionName || '')
      : 0;
    const titleScore = query.title
      ? Math.max(
          tokenOverlapScore(query.title, item.trackName || ''),
          tokenOverlapScore(query.title, item.collectionName || '') * 0.85
        )
      : 0;

    // Require an artist match when artist is known, unless album+title both match strongly.
    if (query.artist && artistScore < 0.35 && !(albumScore >= 0.8 && titleScore >= 0.8)) {
      continue;
    }

    // When artist is unknown, require a strong title or album match.
    if (!query.artist && Math.max(titleScore, albumScore) < 0.8) {
      continue;
    }

    const combinedScore =
      artistScore * 1.3 +
      albumScore * 1.15 +
      titleScore * 1.15;

    const minThreshold = query.artist ? 0.95 : 0.9;
    if (combinedScore >= minThreshold && combinedScore > bestScore) {
      bestScore = combinedScore;
      bestMatch = item;
    }
  }

  if (!bestMatch) return null;
  const rawArt = bestMatch.artworkUrl100 || bestMatch.artworkUrl60;
  if (!rawArt) return null;

  const { thumbUrl, backdropUrl } = buildArtworkUrls(rawArt);
  return {
    thumbUrl,
    backdropUrl,
    collectionName: bestMatch.collectionName,
    artistName: bestMatch.artistName
  };
};

const queryItunes = async (
  term: string,
  entity: 'album' | 'song'
): Promise<ItunesSearchResult[] | null> => {
  const params = new URLSearchParams({
    term,
    media: 'music',
    entity,
    limit: '8'
  });

  try {
    const response = await fetch(`https://itunes.apple.com/search?${params.toString()}`);
    if (!response.ok) return null;
    const data = (await response.json()) as ItunesSearchResponse;
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    return null;
  }
};

export const fetchAlbumArt = async (query: AlbumArtQuery): Promise<AlbumArtResult | null> => {
  const key = getAlbumArtCacheKey(query);
  if (!key) return null;

  const cached = getCachedAlbumArt(query);
  if (cached !== undefined) {
    return cached;
  }

  const existing = inflightRequests.get(key);
  if (existing) {
    return existing;
  }

  const rawTitle = cleanMetadataValue(query.title);
  const rawArtist = cleanMetadataValue(query.artist);
  const rawAlbum = cleanMetadataValue(query.album);

  const cleanQuery = {
    title: isPlaceholderTitle(rawTitle) ? '' : rawTitle,
    artist: isPlaceholderArtist(rawArtist) ? '' : rawArtist,
    album: rawAlbum
  };

  const request = (async (): Promise<AlbumArtResult | null> => {
    let hadNetworkFailure = false;

    if (cleanQuery.artist && cleanQuery.album) {
      const albumResults = await queryItunes(`${cleanQuery.artist} ${cleanQuery.album}`, 'album');
      if (albumResults === null) {
        hadNetworkFailure = true;
      } else {
        const match = pickBestResult(albumResults, cleanQuery);
        if (match) {
          saveToCache(key, match);
          return match;
        }
      }
    }

    if (cleanQuery.title) {
      const songTerm = cleanQuery.artist
        ? `${cleanQuery.artist} ${cleanQuery.title}`
        : cleanQuery.title;
      const songResults = await queryItunes(songTerm, 'song');
      if (songResults === null) {
        hadNetworkFailure = true;
      } else {
        const match = pickBestResult(songResults, cleanQuery);
        if (match) {
          saveToCache(key, match);
          return match;
        }
      }
    }

    if (!hadNetworkFailure) {
      saveToCache(key, null);
    }
    return null;
  })().finally(() => {
    inflightRequests.delete(key);
  });

  inflightRequests.set(key, request);
  return request;
};
