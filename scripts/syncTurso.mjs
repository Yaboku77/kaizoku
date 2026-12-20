import { createTursoCache } from '../src/api/turso.ts';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const ANIZIP_ENDPOINT = 'https://api.ani.zip/mappings';
const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p';

const TURSO_URL = process.env.EXPO_PUBLIC_TURSO_DATABASE_URL || process.env.TURSO_DATABASE_URL;
const TURSO_WRITE_TOKEN =
  process.env.TURSO_SYNC_TOKEN ||
  process.env.TURSO_AUTH_TOKEN ||
  process.env.EXPO_PUBLIC_TURSO_AUTH_TOKEN;
const TMDB_API_KEY = process.env.EXPO_PUBLIC_TMDB_API_KEY || '3dfa4bae246f35044e56a6dcd3294e3f';
const PROXY_SECRET = process.env.EXPO_PUBLIC_PROXY_SECRET || 'kaizoku_secret_key_123';

if (!TURSO_URL || !TURSO_WRITE_TOKEN) {
  console.error('Missing EXPO_PUBLIC_TURSO_DATABASE_URL or TURSO_SYNC_TOKEN in environment.');
  process.exit(1);
}

const turso = createTursoCache({
  url: TURSO_URL,
  authToken: TURSO_WRITE_TOKEN,
  readTimeoutMs: 6000,
  writeTimeoutMs: 12000,
});

if (!turso.canWrite()) {
  console.error('TURSO_SYNC_TOKEN is read-only or invalid; provide a read-write token for sync.');
  process.exit(1);
}

const DAY_MS = 24 * 60 * 60 * 1000;
const CORE_MEDIA_FIELDS = `
  id
  idMal
  title { romaji english native userPreferred }
  coverImage { extraLarge large medium color }
  bannerImage
  description(asHtml: false)
  format
  status
  episodes
  duration
  season
  seasonYear
  startDate { year month day }
  synonyms
  averageScore
  popularity
  trending
  isAdult
  genres
  nextAiringEpisode { airingAt timeUntilAiring episode }
  trailer { id site thumbnail }
`;

async function fetchWithTimeout(url, init = {}, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function queryAniList(query, variables = {}) {
  const res = await fetchWithTimeout(
    ANILIST_ENDPOINT,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
    },
    10000
  );
  if (!res.ok) throw new Error(`AniList HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '));
  return json.data;
}

let preferTmdbProxy = false;
async function tmdbGet(path, params = {}) {
  const url = new URL(`${TMDB_BASE}${path}`);
  url.searchParams.set('api_key', TMDB_API_KEY);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const full = url.toString();

  const viaProxy = async () => {
    const pUrl = full.replace('https://api.themoviedb.org', 'https://tmdb-proxy.bgtoons.workers.dev');
    const r = await fetchWithTimeout(pUrl, { headers: { 'X-Proxy-Secret': PROXY_SECRET } }, 6500);
    if (!r.ok) throw new Error(`TMDB proxy HTTP ${r.status}`);
    return r.json();
  };

  if (preferTmdbProxy) return viaProxy();
  try {
    const r = await fetchWithTimeout(full, {}, 2600);
    const ct = r.headers.get('content-type') || '';
    if (!r.ok || !ct.includes('application/json')) throw new Error('blocked');
    return r.json();
  } catch {
    preferTmdbProxy = true;
    return viaProxy();
  }
}

function getWeekBounds(weekOffset = 0) {
  const now = new Date();
  const day = now.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() + diffToMonday + weekOffset * 7);
  const sundayEnd = new Date(monday);
  sundayEnd.setDate(monday.getDate() + 7);
  return {
    startSec: Math.floor(monday.getTime() / 1000),
    endSec: Math.floor(sundayEnd.getTime() / 1000) - 1,
  };
}

function pickBestLogo(logos = []) {
  const raster = logos.filter((l) => l.file_path && !l.file_path.toLowerCase().endsWith('.svg'));
  if (!raster.length) return null;
  raster.sort((a, b) => {
    const rank = (iso) => (iso === 'en' ? 3 : iso === null ? 2 : iso === 'ja' ? 1 : 0);
    const r = rank(b.iso_639_1) - rank(a.iso_639_1);
    if (r !== 0) return r;
    return (b.vote_average || 0) - (a.vote_average || 0);
  });
  return raster[0]?.file_path ? `${TMDB_IMAGE_BASE}/w500${raster[0].file_path}` : null;
}

function pickBestBackdropPath(backdrops = [], fallback = null) {
  if (backdrops.length) {
    const sorted = [...backdrops].sort((a, b) => {
      const ta = a.iso_639_1 === null ? 1 : 0;
      const tb = b.iso_639_1 === null ? 1 : 0;
      if (ta !== tb) return tb - ta;
      return (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
    });
    if (sorted[0]?.file_path) return sorted[0].file_path;
  }
  return fallback || null;
}

function collectArtwork(assets = [], limit, preferTextless = true) {
  const sorted = [...assets]
    .filter((a) => a.file_path && !a.file_path.toLowerCase().endsWith('.svg'))
    .sort((a, b) => {
      if (preferTextless) {
        const ta = a.iso_639_1 === null ? 1 : 0;
        const tb = b.iso_639_1 === null ? 1 : 0;
        if (ta !== tb) return tb - ta;
      }
      return (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0);
    });
  const seen = new Set();
  const out = [];
  for (const item of sorted) {
    if (seen.has(item.file_path)) continue;
    seen.add(item.file_path);
    out.push({
      url: `${TMDB_IMAGE_BASE}/original${item.file_path}`,
      width: item.width || 0,
      height: item.height || 0,
      lang: item.iso_639_1,
    });
    if (out.length >= limit) break;
  }
  return out;
}

function pickStartSeason(seasons = [], anime, aniSeasonNum = null) {
  const regular = seasons.filter((s) => s.season_number > 0);
  if (!regular.length) return 1;
  const targetYear = anime.startDate?.year || anime.seasonYear;
  const targetMonth = anime.startDate?.month || 1;
  if (targetYear) {
    const targetEpoch = new Date(targetYear, targetMonth - 1, 15).getTime();
    let best = null;
    let bestDiff = Infinity;
    for (const s of regular) {
      if (!s.air_date) continue;
      const d = new Date(s.air_date).getTime();
      if (Number.isNaN(d)) continue;
      const diff = Math.abs(d - targetEpoch) / 86400000;
      if (diff < bestDiff) {
        bestDiff = diff;
        best = s;
      }
    }
    if (best && bestDiff <= 75) return best.season_number;
  }
  if (aniSeasonNum != null) {
    const exact = regular.find((s) => s.season_number === aniSeasonNum);
    if (exact) return exact.season_number;
  }
  return regular[0].season_number;
}

async function fetchAniZip(anilistId) {
  try {
    const res = await fetchWithTimeout(`${ANIZIP_ENDPOINT}?anilist_id=${anilistId}`, {}, 5000);
    if (!res.ok) return null;
    const json = await res.json();
    const rawEps = Object.values(json?.episodes || {});
    const episodes = rawEps
      .filter((ep) => ep?.episode && /^\d+$/.test(String(ep.episode).trim()) && Number(ep.episode) > 0)
      .sort((a, b) => Number(a.episode) - Number(b.episode))
      .map((ep) => ({
        id: String(ep.tvdbId || ep.anidbEid || `ep-${ep.episode}`),
        episodeNumber: Number(ep.episode),
        absoluteEpisodeNumber: ep.absoluteEpisodeNumber || Number(ep.episode),
        seasonNumber: ep.seasonNumber != null ? Number(ep.seasonNumber) : null,
        name: ep.title?.en || ep.title?.['x-jat'] || ep.title?.ja || `Episode ${ep.episode}`,
        overview: ep.overview || ep.summary || '',
        airDate: ep.airDate || ep.airdate || null,
        tvdbImage: ep.image || null,
        runtime: ep.runtime || ep.length || null,
      }));
    const images = json?.images || [];
    const mapping = {
      tmdbId: json?.mappings?.themoviedb_id ? parseInt(String(json.mappings.themoviedb_id), 10) : null,
      malId: json?.mappings?.mal_id ? parseInt(String(json.mappings.mal_id), 10) : null,
      titles: json?.titles || {},
      posterImage: images.find((i) => i.coverType === 'Poster')?.url || null,
      bannerImage: images.find((i) => i.coverType === 'Banner')?.url || null,
      fanartImage: images.find((i) => i.coverType === 'Fanart')?.url || null,
      episodes,
      episodeCount: json?.episodeCount || episodes.length,
    };
    await turso.upsertAniZipMapping(anilistId, mapping, 12 * 60 * 60 * 1000);
    return mapping;
  } catch {
    return null;
  }
}

async function syncFullTmdbForAnime(anime, aniZip) {
  const isMovie = anime.format === 'MOVIE';
  const searchType = isMovie ? 'movie' : 'tv';
  let tmdbId = aniZip?.tmdbId ?? null;
  if (!tmdbId) {
    const q = anime.title?.english || anime.title?.romaji;
    if (q) {
      const sr = await tmdbGet(`/search/${searchType}`, { query: q }).catch(() => null);
      tmdbId = sr?.results?.[0]?.id ?? null;
    }
  }
  if (!tmdbId) return false;

  const details = await tmdbGet(`/${searchType}/${tmdbId}`, {
    append_to_response: 'images',
    include_image_language: 'en,ja,null',
  }).catch(() => null);
  if (!details) return false;

  const logoUrl = pickBestLogo(details.images?.logos);
  const bgPath = pickBestBackdropPath(details.images?.backdrops, details.backdrop_path);
  const backdropUrl = bgPath
    ? `${TMDB_IMAGE_BASE}/original${bgPath}`
    : aniZip?.fanartImage || aniZip?.bannerImage || null;

  const episodes = {};
  let seasonNumber = null;
  if (isMovie) {
    episodes[1] = {
      episodeNumber: 1,
      absoluteEpisodeNumber: 1,
      name: details.title || anime.title?.english || anime.title?.romaji || 'Movie',
      overview: details.overview || '',
      stillUrl: details.backdrop_path ? `${TMDB_IMAGE_BASE}/w500${details.backdrop_path}` : null,
      stillLargeUrl: details.backdrop_path ? `${TMDB_IMAGE_BASE}/original${details.backdrop_path}` : null,
      airDate: details.release_date || null,
      runtime: details.runtime || anime.duration || null,
      voteAverage: details.vote_average ? Number(details.vote_average.toFixed(1)) : null,
    };
  } else {
    const regularSeasons = (details.seasons || []).filter((s) => s.season_number > 0);
    const aniEps = aniZip?.episodes || [];
    let tmdbEps = [];
    if (regularSeasons.length > 0) {
      seasonNumber = pickStartSeason(regularSeasons, anime, aniEps[0]?.seasonNumber);
      const startIdx = Math.max(0, regularSeasons.findIndex((s) => s.season_number === seasonNumber));
      const expected = anime.episodes || aniEps.length || 0;
      const toFetch = [];
      let acc = 0;
      for (let i = startIdx; i < regularSeasons.length; i++) {
        toFetch.push(regularSeasons[i].season_number);
        acc += Math.max(1, regularSeasons[i].episode_count || 0);
        if (expected > 0 && acc >= expected - 2) break;
      }
      const chunks = await Promise.all(
        toFetch.slice(0, 5).map((sn) =>
          tmdbGet(`/tv/${tmdbId}/season/${sn}`).catch(() => ({ episodes: [] }))
        )
      );
      for (const sd of chunks) {
        if (sd?.episodes?.length) tmdbEps = tmdbEps.concat(sd.episodes);
      }
    }

    const futureCutoffMs = Date.now() + 86400000;
    const tmdbByEp = new Map();
    for (const te of tmdbEps) {
      if (!tmdbByEp.has(te.episode_number)) tmdbByEp.set(te.episode_number, te);
    }
    if (aniEps.length > 0) {
      aniEps.forEach((aEp, idx) => {
        const epNum = aEp.episodeNumber;
        if (anime.nextAiringEpisode && epNum >= anime.nextAiringEpisode.episode) return;
        const tm = tmdbByEp.get(aEp.absoluteEpisodeNumber) || tmdbByEp.get(epNum) || tmdbEps[idx];
        const airDate = aEp.airDate || tm?.air_date || null;
        if (airDate && new Date(airDate).getTime() > futureCutoffMs) return;
        episodes[epNum] = {
          episodeNumber: epNum,
          absoluteEpisodeNumber: aEp.absoluteEpisodeNumber,
          name: tm?.name || aEp.name || `Episode ${epNum}`,
          overview: tm?.overview || aEp.overview || '',
          stillUrl: tm?.still_path ? `${TMDB_IMAGE_BASE}/w500${tm.still_path}` : aEp.tvdbImage || null,
          stillLargeUrl: tm?.still_path ? `${TMDB_IMAGE_BASE}/original${tm.still_path}` : aEp.tvdbImage || null,
          airDate,
          runtime: aEp.runtime || tm?.runtime || anime.duration || null,
          voteAverage: tm?.vote_average ? Number(tm.vote_average.toFixed(1)) : null,
        };
      });
    } else {
      tmdbEps.forEach((ep, idx) => {
        const epNum = idx + 1;
        if (anime.nextAiringEpisode && epNum >= anime.nextAiringEpisode.episode) return;
        if (ep.air_date && new Date(ep.air_date).getTime() > futureCutoffMs) return;
        episodes[epNum] = {
          episodeNumber: epNum,
          absoluteEpisodeNumber: ep.episode_number || epNum,
          name: ep.name || `Episode ${epNum}`,
          overview: ep.overview || '',
          stillUrl: ep.still_path ? `${TMDB_IMAGE_BASE}/w500${ep.still_path}` : null,
          stillLargeUrl: ep.still_path ? `${TMDB_IMAGE_BASE}/original${ep.still_path}` : null,
          airDate: ep.air_date || null,
          runtime: ep.runtime || anime.duration || null,
          voteAverage: ep.vote_average ? Number(ep.vote_average.toFixed(1)) : null,
        };
      });
    }
  }

  const artwork = {
    backdrops: collectArtwork(details.images?.backdrops, 18, true),
    posters: collectArtwork(details.images?.posters, 18, false),
    logos: collectArtwork(details.images?.logos, 10, false),
  };
  if (!artwork.backdrops.length && backdropUrl) {
    artwork.backdrops.push({ url: backdropUrl, width: 1920, height: 1080, lang: null });
  }
  const epCount = Object.keys(episodes).length;
  const payload = {
    tmdbId,
    mediaType: searchType,
    seasonNumber,
    logoUrl,
    backdropUrl,
    backdropSmallUrl: backdropUrl,
    backdropSrcSet: null,
    artwork,
    tagline: details.tagline || null,
    tmdbOverview: details.overview || null,
    episodes,
    episodeCount: epCount > 0 ? epCount : aniZip?.episodeCount,
    fetchedAt: Date.now(),
  };

  const ttl =
    anime.status === 'RELEASING' || anime.status === 'NOT_YET_RELEASED'
      ? 2 * 60 * 60 * 1000
      : 7 * DAY_MS;
  await turso.upsertTmdbEnrichment(anime.id, payload, epCount > 0, ttl);
  return true;
}

async function main() {
  const t0 = Date.now();
  await turso.ensureSchema();

  // 1. Home feed
  const homeData = await queryAniList(
    `query HomeFeed($now: Int, $isAdult: Boolean) {
      heroPage: Page(page: 1, perPage: 18) { media(type: ANIME, sort: TRENDING_DESC, isAdult: $isAdult, status_in: [RELEASING, FINISHED]) { ${CORE_MEDIA_FIELDS} } }
      latestPage: Page(page: 1, perPage: 18) { airingSchedules(airingAt_lesser: $now, sort: TIME_DESC) { id airingAt timeUntilAiring episode media { ${CORE_MEDIA_FIELDS} } } }
      topAiringPage: Page(page: 1, perPage: 10) { media(type: ANIME, status: RELEASING, sort: POPULARITY_DESC, isAdult: $isAdult) { ${CORE_MEDIA_FIELDS} } }
      upcomingPage: Page(page: 1, perPage: 16) { media(type: ANIME, status: NOT_YET_RELEASED, sort: POPULARITY_DESC, isAdult: $isAdult) { ${CORE_MEDIA_FIELDS} } }
    }`,
    { now: Math.floor(Date.now() / 1000), isAdult: false }
  );
  await turso.setApiCache('home-feed:false', 'home_feed', homeData, 60 * 60 * 1000);

  // 2. Trending (current season) & Discover (pages 1..2)
  const month = new Date().getMonth();
  const season = month < 3 ? 'WINTER' : month < 6 ? 'SPRING' : month < 9 ? 'SUMMER' : 'FALL';
  const year = new Date().getFullYear();
  const trendingData = await queryAniList(
    `query SeasonalTrending($season: MediaSeason, $seasonYear: Int, $isAdult: Boolean) { Page(page: 1, perPage: 24) { media(type: ANIME, season: $season, seasonYear: $seasonYear, sort: POPULARITY_DESC, isAdult: $isAdult) { ${CORE_MEDIA_FIELDS} } } }`,
    { season, seasonYear: year, isAdult: false }
  );
  await turso.setApiCache(`trending:${season}:${year}:false`, 'trending', trendingData, 6 * 60 * 60 * 1000);

  const discoverMedia = [];
  for (const page of [1, 2]) {
    const d = await queryAniList(
      `query DiscoverFeed($page: Int, $isAdult: Boolean) { Page(page: $page, perPage: 16) { media(type: ANIME, sort: [TRENDING_DESC, SCORE_DESC], isAdult: $isAdult, status_in: [RELEASING, FINISHED]) { ${CORE_MEDIA_FIELDS} } } }`,
      { page, isAdult: false }
    );
    await turso.setApiCache(`discover:${page}:false`, 'discover', d, 6 * 60 * 60 * 1000);
    discoverMedia.push(...(d.Page?.media || []));
  }

  // 3. Current week schedule
  const bounds = getWeekBounds(0);
  const scheduleData = await queryAniList(
    `query WeeklySchedule($start: Int, $end: Int) {
      page1: Page(page: 1, perPage: 50) { airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) { id airingAt timeUntilAiring episode media { ${CORE_MEDIA_FIELDS} } } }
      page2: Page(page: 2, perPage: 50) { airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) { id airingAt timeUntilAiring episode media { ${CORE_MEDIA_FIELDS} } } }
    }`,
    { start: bounds.startSec, end: bounds.endSec }
  );
  await turso.setApiCache(`schedule:${bounds.startSec}:${bounds.endSec}:false`, 'schedule', scheduleData, 60 * 60 * 1000);

  // Batch upsert all summary cards & image links
  const summaryPool = [
    ...(homeData.heroPage?.media || []),
    ...(homeData.latestPage?.airingSchedules || []).map((s) => s.media),
    ...(homeData.topAiringPage?.media || []),
    ...(homeData.upcomingPage?.media || []),
    ...(trendingData.Page?.media || []),
    ...discoverMedia,
    ...(scheduleData.page1?.airingSchedules || []).map((s) => s.media),
    ...(scheduleData.page2?.airingSchedules || []).map((s) => s.media),
  ].filter(Boolean);
  await turso.upsertAnimeMediaBatch(summaryPool, 12 * 60 * 60 * 1000);

  // 4. Sync full details, AniZip, and full episode TMDB data for top priority titles
  const priorityMap = new Map();
  for (const m of [
    ...(homeData.heroPage?.media || []),
    ...(homeData.topAiringPage?.media || []),
    ...(homeData.latestPage?.airingSchedules || []).map((s) => s.media),
  ]) {
    if (m?.id && !priorityMap.has(m.id)) priorityMap.set(m.id, m);
  }
  const targets = Array.from(priorityMap.values()).slice(0, 24);
  const detailQuery = `
    query AnimeDetail($id: Int) {
      Media(id: $id, type: ANIME) {
        ${CORE_MEDIA_FIELDS}
        meanScore favourites source countryOfOrigin
        studios(isMain: true) { nodes { id name isAnimationStudio } }
        tags { id name rank isMediaSpoiler }
        streamingEpisodes { title thumbnail url site }
        characters(sort: [ROLE, RELEVANCE], perPage: 16) {
          edges {
            role
            node { id name { full native } image { large medium } }
            voiceActors(language: JAPANESE, sort: RELEVANCE) { id name { full native } image { large medium } }
          }
        }
        staff(sort: RELEVANCE, perPage: 12) {
          edges { role node { id name { full native } image { large medium } } }
        }
        relations { edges { relationType(version: 2) node { ${CORE_MEDIA_FIELDS} } } }
        recommendations(sort: RATING_DESC, perPage: 12) { nodes { mediaRecommendation { ${CORE_MEDIA_FIELDS} } } }
      }
    }
  `;

  let detailsSynced = 0;
  let tmdbSynced = 0;
  for (let i = 0; i < targets.length; i += 3) {
    const batch = targets.slice(i, i + 3);
    await Promise.all(
      batch.map(async (anime) => {
        try {
          const d = await queryAniList(detailQuery, { id: anime.id }).catch(() => null);
          if (d?.Media) {
            const ttl = d.Media.status === 'RELEASING' ? 2 * 60 * 60 * 1000 : DAY_MS;
            await turso.upsertAnimeDetail(d.Media, ttl);
            detailsSynced += 1;
          }
          const az = await fetchAniZip(anime.id);
          const ok = await syncFullTmdbForAnime(d?.Media || anime, az);
          if (ok) tmdbSynced += 1;
        } catch {
          // Continue remaining items
        }
      })
    );
  }

  const counts = await turso.execute(`
    SELECT
      (SELECT COUNT(*) FROM api_cache) AS api_cache_rows,
      (SELECT COUNT(*) FROM anime_media) AS anime_media_rows,
      (SELECT COUNT(*) FROM tmdb_enrichment) AS tmdb_rows,
      (SELECT COUNT(*) FROM tmdb_enrichment WHERE has_episodes = 1) AS tmdb_full_ep_rows,
      (SELECT COUNT(*) FROM anizip_mappings) AS anizip_rows
  `);

  console.log(
    JSON.stringify(
      {
        elapsedMs: Date.now() - t0,
        targetsCount: targets.length,
        detailsSynced,
        tmdbSynced,
        counts: counts[0],
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
