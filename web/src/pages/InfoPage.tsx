import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowDownUp,
  Check,
  ChevronDown,
  ExternalLink,
  EyeOff,
  Film,
  Play,
  Star,
  X,
} from 'lucide-react';
import {
  fetchAnimeDetail,
  findStreamingEpisode,
  formatMediaFormat,
  formatMediaStatus,
  getDisplayTitle,
  getStatusDotColor,
  isReleasedAnime,
  slugifyTitle,
  stripHtml,
} from '../api/anilist';
import { fetchTmdbEnrichment } from '../api/tmdb';
import { AddToListButton } from '../components/AddToListMenu';
import { AnimeCard } from '../components/AnimeCard';
import { DubIcon, SubIcon } from '../components/kaizokuIcons';
import { CustomSelect } from '../components/ui/CustomSelect';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useEpisodeCatalog } from '../hooks/useEpisodeCatalog';
import { nearestEpisode } from '../../../src/api/episodeAvailability';
import { useApp } from '../context/AppContext';
import type { AniListAnime, TmdbAnimeEnrichment } from '../types/anime';

type InfoTab = 'overview' | 'episodes' | 'cast' | 'artwork' | 'recommended';

export function InfoPage() {
  const { id } = useParams();
  const animeId = Number(id);
  const {
    settings,
    setAmbientArtwork,
    setTrailerAnime,
    openListEditor,
    history,
  } = useApp();

  const [anime, setAnime] = useState<AniListAnime | null>(null);
  const [tmdb, setTmdb] = useState<TmdbAnimeEnrichment | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<InfoTab>('overview');
  const [expandedSynopsis, setExpandedSynopsis] = useState(false);

  // Episodes tab controls
  const [epSort, setEpSort] = useState<'asc' | 'desc'>('asc');
  const [hideSpoilers, setHideSpoilers] = useState(settings.spoilerProtection);
  const [epRangeIdx, setEpRangeIdx] = useState(0);
  const [artworkFilter, setArtworkFilter] = useState<'all' | 'backdrops' | 'posters' | 'logos'>('all');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    setTab('overview');
    setExpandedSynopsis(false);
    setEpRangeIdx(0);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [animeId]);

  useEffect(() => {
    if (!animeId) return;
    let cancelled = false;
    setLoading(true);
    setAnime(null);
    setTmdb(null);
    fetchAnimeDetail(animeId)
      .then((res) => {
        if (!cancelled) {
          setAnime(res);
          void fetchTmdbEnrichment(res, true).then((tmdbData) => {
            if (!cancelled) setTmdb(tmdbData);
          });
        }
      })
      .catch(() => { if (!cancelled) setAnime(null); })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [animeId]);

  useEffect(() => {
    if (!anime) return;
    const art =
      tmdb?.backdropUrl ||
      anime.bannerImage ||
      anime.coverImage.extraLarge ||
      anime.coverImage.large ||
      null;
    setAmbientArtwork(
      art ? { src: art, color: anime.coverImage.color, home: false } : null
    );
    return () => setAmbientArtwork(null);
  }, [anime, tmdb?.backdropUrl, setAmbientArtwork]);

  const watchedUpTo = history.find(h => h.anime.id === animeId)?.episode ?? 0;
  const catalog = useEpisodeCatalog(anime?.id === animeId ? anime : null, watchedUpTo || 1);
  const totalEpisodes = catalog.numbers.length;
  const startEpisode = nearestEpisode(catalog.numbers, watchedUpTo || 1);
  const episodeRanges = useMemo(() => {
    const ranges = [];
    for (let i = 0; i < catalog.numbers.length; i += 24) {
      const list = catalog.numbers.slice(i, i + 24);
      ranges.push({ label: 'Episodes ' + list[0] + ' to ' + list[list.length - 1], list });
    }
    return ranges;
  }, [catalog.numbers]);
  const range = episodeRanges[epRangeIdx] || episodeRanges[0];
  const visibleEpisodes = epSort === 'desc' ? range?.list.slice().reverse() || [] : range?.list || [];

  if (loading) {
    return (
      <div
        className="pt-24 pb-12 space-y-6"
        style={{ paddingInline: 'var(--tv-gutter)', marginLeft: 'var(--rail-width)' }}
      >
        <div className="skeleton h-64 w-full rounded-[var(--tv-radius-panel)]" />
        <div className="skeleton h-40 w-full max-w-2xl rounded-[var(--tv-radius-panel)]" />
      </div>
    );
  }

  if (!anime) {
    return (
      <div
        className="pt-32 text-center text-sm text-muted-foreground"
        style={{ paddingInline: 'var(--tv-gutter)', marginLeft: 'var(--rail-width)' }}
      >
        Could not load anime details from AniList.
      </div>
    );
  }

  const title = getDisplayTitle(anime, settings.titleLanguage);
  const slug = slugifyTitle(anime.title.romaji || title);
  const banner =
    tmdb?.backdropUrl ||
    anime.bannerImage ||
    anime.coverImage.extraLarge ||
    anime.coverImage.large ||
    '';
  const recommendations =
    anime.recommendations?.nodes
      .map((n) => n.mediaRecommendation)
      .filter((x): x is AniListAnime => Boolean(x)) ?? [];

  return (
    <div className="relative pb-14">
      {/* Top Banner Artwork */}
      <div className="banner-bg ambient h-[46svh] sm:h-[58svh] w-full" aria-hidden="true">
        {banner && (
          <img
            src={banner}
            alt=""
            className="h-full w-full object-cover object-center opacity-55"
          />
        )}
      </div>

      <div
        className="pt-[calc(5rem+var(--tv-safe-top,0px))] sm:pt-32 space-y-8"
        style={{
          paddingInline: 'var(--tv-gutter)',
          marginLeft: 'var(--rail-width)',
        }}
      >
        {/* Hero Info Header (Centered <680px, Side-by-Side >=680px) */}
        <section className="flex flex-col min-[680px]:flex-row items-center min-[680px]:items-end gap-6 sm:gap-8 hz-rise">
          <div className="w-[180px] sm:w-[220px] shrink-0 overflow-hidden rounded-[var(--tv-radius-card)] bg-muted shadow-2xl ring-1 ring-foreground/15 aspect-[2/3]">
            <img
              src={anime.coverImage.extraLarge || anime.coverImage.large || ''}
              alt={title}
              className="h-full w-full object-cover"
            />
          </div>

          <div className="min-w-0 flex-1 flex flex-col items-center min-[680px]:items-start text-center min-[680px]:text-left space-y-3.5">
            {tmdb?.logoUrl ? (
              <div className="space-y-1.5">
                <img
                  src={tmdb.logoUrl}
                  alt={title}
                  className="max-h-16 max-w-[min(74vw,14.5rem)] sm:max-h-24 sm:max-w-[min(82vw,24rem)] w-auto object-contain max-[680px]:mx-auto drop-shadow-[0_4px_18px_rgba(0,0,0,0.5)]"
                />
                <h1 className="text-sm font-semibold text-muted-foreground tracking-tight">
                  {title}
                </h1>
              </div>
            ) : (
              <h1 className="text-2xl sm:text-4xl font-bold tracking-[-0.045em] leading-[1.08]">
                {title}
              </h1>
            )}

            <ul className="anime-hero-metadata justify-center min-[680px]:justify-start">
              {anime.seasonYear && <li>{anime.seasonYear}</li>}
              {anime.format && <li>{formatMediaFormat(anime.format)}</li>}
              {!catalog.pending && <li>{totalEpisodes} available</li>}
              {anime.status && (
                <li className="inline-flex items-center gap-1.5">
                  <span
                    className="size-2 rounded-full"
                    style={{ backgroundColor: getStatusDotColor(anime.status) }}
                  />
                  {formatMediaStatus(anime.status)}
                </li>
              )}
              {anime.averageScore && <li>★ {(anime.averageScore / 10).toFixed(1)}</li>}
            </ul>

            <div className="flex flex-wrap items-center justify-center min-[680px]:justify-start gap-2">
              {catalog.subCount ? (
                <span className="tv-metadata-pill tv-nav-glass">
                  <SubIcon className="size-3" /> {catalog.subCount} Sub
                </span>
              ) : null}
              {catalog.dubCount ? (
                <span className="tv-metadata-pill tv-nav-glass">
                  <DubIcon className="size-3" /> {catalog.dubCount} Dub
                </span>
              ) : null}
              {anime.genres?.slice(0, 4).map((g) => (
                <Link
                  key={g}
                  to={`/search?q=${encodeURIComponent(g)}`}
                  className="tv-metadata-pill tv-nav-glass hover:bg-accent"
                >
                  {g}
                </Link>
              ))}
            </div>

            {/* Action Buttons */}
            <div className="info-actions flex flex-wrap items-center justify-center min-[680px]:justify-start gap-2.5 pt-1">
              {startEpisode ? <Link
                to={`/watch/${anime.id}/${slug}?ep=${startEpisode}&audio=${settings.defaultAudio}`}
                className="tv-control inline-flex h-11 items-center gap-2 rounded-full bg-white px-6 text-sm font-semibold text-[#080808] shadow-md transition-colors hover:bg-white/90"
              >
                <Play className="size-4 fill-current" />
                <span>{watchedUpTo === startEpisode ? 'Resume' : 'Play'} EP {startEpisode}</span>
              </Link> : (
                <button type="button" disabled={catalog.pending} onClick={catalog.retry}
                  className="tv-control h-11 rounded-full bg-secondary px-4 text-sm">
                  {catalog.pending ? 'Checking episodes...' : 'No streams available. Retry'}
                </button>
              )}

              <AddToListButton anime={anime} variant="pill" />

              <button
                type="button"
                onClick={() => openListEditor(anime)}
                className="tv-control tv-glass tv-compact-glass inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold cursor-pointer"
              >
                <Star className="size-4" />
                <span>Rate</span>
              </button>

              {anime.trailer?.id && (
                <button
                  type="button"
                  onClick={() => setTrailerAnime(anime)}
                  className="tv-control tv-glass tv-compact-glass inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-semibold cursor-pointer"
                >
                  <Film className="size-4" />
                  <span>Trailer</span>
                </button>
              )}
            </div>

            {/* Animated Read More Synopsis */}
            <div className="max-w-3xl text-left">
              <div
                className="overflow-hidden transition-[max-height] duration-[280ms] ease-out"
                style={{ maxHeight: expandedSynopsis ? '34rem' : '4.5rem' }}
              >
                <p className="text-sm leading-relaxed text-muted-foreground whitespace-pre-line">
                  {stripHtml(anime.description)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpandedSynopsis((v) => !v)}
                className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-foreground hover:opacity-80 cursor-pointer"
              >
                <span>{expandedSynopsis ? 'Show less' : 'Read more'}</span>
                <ChevronDown
                  className={`size-3.5 transition-transform duration-200 ${expandedSynopsis ? 'rotate-180' : ''
                    }`}
                />
              </button>
            </div>
          </div>
        </section>

        {/* 5-Tab SlidingPill Bar */}
        <div className="overflow-x-auto scrollbar-none pb-1">
          <SlidingPill className="tv-segmented tv-compact-glass">
            {(
              [
                ['overview', 'Overview'],
                ['episodes', `Episodes (${totalEpisodes})`],
                ['cast', 'Cast'],
                ['artwork', 'Artwork'],
                ['recommended', 'Recommended'],
              ] as Array<[InfoTab, string]>
            ).map(([idTab, label]) => (
              <button
                key={idTab}
                type="button"
                aria-selected={tab === idTab}
                onClick={() => setTab(idTab)}
              >
                {label}
              </button>
            ))}
          </SlidingPill>
        </div>

        {/* Tab Panels */}
        {tab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-6 items-start hz-fade">
            <div className="tv-panel p-5 space-y-3 text-sm">
              <h2 className="font-bold text-base">Details</h2>
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Format</span>
                  <span className="font-semibold">{formatMediaFormat(anime.format)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Status</span>
                  <span className="font-semibold">{formatMediaStatus(anime.status)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Season</span>
                  <span className="font-semibold">
                    {anime.season || '—'} {anime.seasonYear || ''}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Duration</span>
                  <span className="font-semibold">
                    {anime.duration ? `${anime.duration} min` : '24 min'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Studios</span>
                  <span className="font-semibold text-right">
                    {anime.studios?.nodes.map((s) => s.name).join(', ') || '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Popularity</span>
                  <span className="font-semibold">
                    {anime.popularity?.toLocaleString() || '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Source</span>
                  <span className="font-semibold capitalize">
                    {anime.source?.toLowerCase().replace(/_/g, ' ') || '—'}
                  </span>
                </div>
              </div>

              {anime.tags && anime.tags.length > 0 && (
                <div className="pt-3 border-t border-border/70">
                  <p className="mb-2 text-xs font-semibold text-muted-foreground">Tags</p>
                  <div className="flex flex-wrap gap-1.5">
                    {anime.tags
                      .filter((t) => !settings.spoilerProtection || !t.isMediaSpoiler)
                      .slice(0, 12)
                      .map((t) => (
                        <span
                          key={t.id}
                          className="rounded-full bg-secondary px-2.5 py-1 text-[0.6875rem] font-medium"
                        >
                          {t.name} {t.rank ? `· ${t.rank}%` : ''}
                        </span>
                      ))}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-6">
              {(() => {
                const releasedRelations = (anime.relations?.edges || []).filter((edge) =>
                  isReleasedAnime(edge.node)
                );
                if (releasedRelations.length === 0) return null;
                return (
                  <div>
                    <h2 className="mb-3 text-lg font-bold tracking-tight">Relations</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {releasedRelations.slice(0, 8).map((edge) => {
                        const relTitle = getDisplayTitle(edge.node, settings.titleLanguage);
                        const relSlug = slugifyTitle(edge.node.title.romaji || relTitle);
                        return (
                          <Link
                            key={`${edge.relationType}-${edge.node.id}`}
                            to={`/info/${edge.node.id}/${relSlug}`}
                            className="group tv-panel tv-card-feedback flex items-center gap-3 p-2.5"
                          >
                            <div className="card-artwork h-20 w-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                              <img
                                src={
                                  edge.node.coverImage.medium ||
                                  edge.node.coverImage.large ||
                                  ''
                                }
                                alt={relTitle}
                                className="tv-card-image h-full w-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground">
                                {edge.relationType.replace(/_/g, ' ')}
                              </p>
                              <p className="line-clamp-2 text-sm font-bold group-hover:text-primary">
                                {relTitle}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {formatMediaFormat(edge.node.format)}
                              </p>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {tab === 'episodes' && (
          <div className="space-y-4 hz-fade">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {episodeRanges.length > 1 && (
                  <CustomSelect
                    ariaLabel="Episode range"
                    value={epRangeIdx}
                    minMenuWidth={136}
                    onChange={(v) => setEpRangeIdx(Number(v))}
                    options={episodeRanges.map((r, i) => ({ value: i, label: r.label }))}
                    className="h-9 rounded-full border border-border bg-secondary px-3.5 text-xs font-semibold"
                  />
                )}

                <button
                  type="button"
                  onClick={() => setEpSort((s) => (s === 'asc' ? 'desc' : 'asc'))}
                  className="tv-control tv-glass tv-compact-glass inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold cursor-pointer"
                >
                  <ArrowDownUp className="size-3.5" />
                  <span>{epSort === 'asc' ? 'Oldest first' : 'Newest first'}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setHideSpoilers((v) => !v)}
                className={`tv-control inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold cursor-pointer ${hideSpoilers
                    ? 'bg-primary text-primary-foreground'
                    : 'tv-glass tv-compact-glass'
                  }`}
              >
                <EyeOff className="size-3.5" />
                <span>Hide episode spoilers</span>
              </button>
            </div>

            {!visibleEpisodes.length && (
              <p className="text-sm text-muted-foreground">
                {catalog.pending ? 'Checking available streams...' : 'No episodes available to play yet.'}
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {visibleEpisodes.map((epNum) => {
                const tmdbEp = tmdb?.episodes[epNum];
                const streamEp = findStreamingEpisode(anime.streamingEpisodes, epNum);
                const thumb =
                  tmdbEp?.stillUrl ||
                  streamEp?.thumbnail ||
                  anime.bannerImage ||
                  anime.coverImage.extraLarge ||
                  '';
                const watched = epNum <= watchedUpTo;
                const epTitle = hideSpoilers
                  ? `Episode ${epNum}`
                  : tmdbEp?.name || streamEp?.title || `Episode ${epNum}`;
                const epOverview = hideSpoilers ? '' : tmdbEp?.overview || '';
                const epRuntime = tmdbEp?.runtime || anime.duration || 24;

                return (
                  <Link
                    key={epNum}
                    to={`/watch/${anime.id}/${slug}?ep=${epNum}&audio=${settings.defaultAudio}`}
                    className="group tv-panel tv-card-feedback overflow-hidden flex flex-col"
                  >
                    <div className="card-artwork relative aspect-video w-full overflow-hidden bg-muted">
                      {thumb && (
                        <img
                          src={thumb}
                          alt={`Episode ${epNum}`}
                          className={`tv-card-image h-full w-full object-cover transition-[filter] duration-200 ${hideSpoilers ? 'blur-md scale-110' : ''
                            }`}
                          loading="lazy"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                      <span className="absolute bottom-2 left-2.5 rounded-full bg-black/70 px-2.5 py-0.5 font-mono text-xs font-semibold text-white">
                        EP {epNum}
                      </span>
                      {tmdbEp?.voteAverage ? (
                        <span className="absolute bottom-2 right-2.5 rounded-full bg-black/70 px-2 py-0.5 text-[0.6875rem] font-semibold text-amber-300">
                          ★ {tmdbEp.voteAverage}
                        </span>
                      ) : null}
                      {watched && (
                        <span className="absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-emerald-500 text-black">
                          <Check className="size-3.5 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div className="p-3.5 space-y-1.5">
                      <p className="line-clamp-1 text-sm font-semibold group-hover:text-primary">
                        {epTitle}
                      </p>
                      <p className="text-[0.6875rem] text-muted-foreground flex flex-wrap items-center gap-1.5">
                        <span>{epRuntime} min</span>
                        {tmdbEp?.airDate && <span>· {tmdbEp.airDate}</span>}
                        <span>{[catalog.tracks.get(epNum)?.sub && 'Sub', catalog.tracks.get(epNum)?.dub && 'Dub'].filter(Boolean).join(' & ')}</span>
                      </p>
                      {epOverview && (
                        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                          {epOverview}
                        </p>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'cast' && (
          <div className="space-y-8 hz-fade">
            {anime.characters && anime.characters.edges.length > 0 && (
              <div>
                <h2 className="mb-3 text-lg font-bold tracking-tight">Characters &amp; Voice Actors</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {anime.characters.edges.map((edge) => {
                    const va = edge.voiceActors[0];
                    return (
                      <div
                        key={edge.node.id}
                        className="tv-panel flex items-center justify-between gap-3 p-2.5"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={edge.node.image?.medium || edge.node.image?.large || ''}
                            alt={edge.node.name.full || ''}
                            className="h-16 w-12 shrink-0 rounded-lg object-cover bg-muted"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">
                              {settings.characterLanguage === 'native' && edge.node.name.native
                                ? edge.node.name.native
                                : edge.node.name.full}
                            </p>
                            <p className="text-xs text-muted-foreground capitalize">
                              {edge.role.toLowerCase()}
                            </p>
                          </div>
                        </div>

                        {va && (
                          <div className="flex items-center gap-3 text-right min-w-0">
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold">
                                {settings.characterLanguage === 'native' && va.name.native
                                  ? va.name.native
                                  : va.name.full}
                              </p>
                              <p className="text-[0.6875rem] text-muted-foreground">Japanese</p>
                            </div>
                            <img
                              src={va.image?.medium || va.image?.large || ''}
                              alt={va.name.full || ''}
                              className="h-16 w-12 shrink-0 rounded-lg object-cover bg-muted"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {anime.staff && anime.staff.edges.length > 0 && (
              <div>
                <h2 className="mb-3 text-lg font-bold tracking-tight">Staff</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {anime.staff.edges.map((st, idx) => (
                    <div key={`${st.node.id}-${idx}`} className="tv-panel flex items-center gap-3 p-2.5">
                      <img
                        src={st.node.image?.medium || st.node.image?.large || ''}
                        alt={st.node.name.full || ''}
                        className="h-14 w-11 shrink-0 rounded-lg object-cover bg-muted"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{st.node.name.full}</p>
                        <p className="truncate text-xs text-muted-foreground">{st.role}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'artwork' && (
          <div className="space-y-6 hz-fade">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SlidingPill className="tv-segmented tv-compact-glass">
                {(
                  [
                    ['all', 'All'],
                    ['backdrops', 'Backdrops'],
                    ['posters', 'Posters'],
                    ['logos', 'Logos'],
                  ] as const
                ).map(([idFilter, label]) => (
                  <button
                    key={idFilter}
                    type="button"
                    aria-pressed={artworkFilter === idFilter}
                    onClick={() => setArtworkFilter(idFilter)}
                    className="!min-h-8 !px-3.5 !text-xs"
                  >
                    {label}
                  </button>
                ))}
              </SlidingPill>
            </div>

            {(artworkFilter === 'all' || artworkFilter === 'backdrops') && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold tracking-tight">Backdrops</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {anime.bannerImage && (
                    <button
                      type="button"
                      onClick={() => setLightboxUrl(anime.bannerImage!)}
                      className="group tv-panel tv-card-feedback overflow-hidden p-2 text-left cursor-pointer"
                    >
                      <div className="card-artwork relative aspect-video overflow-hidden rounded-xl bg-muted">
                        <img
                          src={anime.bannerImage}
                          alt={`${title} AniList banner`}
                          className="tv-card-image h-full w-full object-cover"
                          loading="lazy"
                        />
                        <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[0.625rem] text-white">
                          AniList Banner
                        </span>
                      </div>
                    </button>
                  )}
                  {(tmdb?.artwork?.backdrops || []).map((item) => (
                    <button
                      key={item.url}
                      type="button"
                      onClick={() => setLightboxUrl(item.url)}
                      className="group tv-panel tv-card-feedback overflow-hidden p-2 text-left cursor-pointer"
                    >
                      <div className="card-artwork relative aspect-video overflow-hidden rounded-xl bg-muted">
                        <img
                          src={item.url}
                          alt={`${title} TMDB backdrop`}
                          className="tv-card-image h-full w-full object-cover"
                          loading="lazy"
                        />
                        {item.width > 0 && (
                          <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[0.625rem] text-white">
                            {item.width}×{item.height}
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(artworkFilter === 'all' || artworkFilter === 'posters') && (
              <div className="space-y-3">
                <h2 className="text-lg font-bold tracking-tight">Posters</h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                  {anime.coverImage.extraLarge && (
                    <button
                      type="button"
                      onClick={() => setLightboxUrl(anime.coverImage.extraLarge!)}
                      className="group tv-panel tv-card-feedback overflow-hidden p-2 text-left cursor-pointer"
                    >
                      <div className="card-artwork relative aspect-[2/3] overflow-hidden rounded-xl bg-muted">
                        <img
                          src={anime.coverImage.extraLarge}
                          alt={`${title} AniList cover`}
                          className="tv-card-image h-full w-full object-cover"
                          loading="lazy"
                        />
                        <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[0.625rem] text-white">
                          AniList
                        </span>
                      </div>
                    </button>
                  )}
                  {(tmdb?.artwork?.posters || []).map((item) => (
                    <button
                      key={item.url}
                      type="button"
                      onClick={() => setLightboxUrl(item.url)}
                      className="group tv-panel tv-card-feedback overflow-hidden p-2 text-left cursor-pointer"
                    >
                      <div className="card-artwork relative aspect-[2/3] overflow-hidden rounded-xl bg-muted">
                        <img
                          src={item.url}
                          alt={`${title} TMDB poster`}
                          className="tv-card-image h-full w-full object-cover"
                          loading="lazy"
                        />
                        <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[0.625rem] uppercase text-white">
                          {item.width ? `${item.width}×${item.height}` : 'TMDB'}
                          {item.lang ? ` · ${item.lang}` : ''}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {(artworkFilter === 'all' || artworkFilter === 'logos') &&
              (tmdb?.artwork?.logos?.length ?? 0) > 0 && (
                <div className="space-y-3">
                  <h2 className="text-lg font-bold tracking-tight">Logos</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {tmdb!.artwork.logos.map((item) => (
                      <button
                        key={item.url}
                        type="button"
                        onClick={() => setLightboxUrl(item.url)}
                        className="group tv-panel tv-card-feedback relative flex h-40 items-center justify-center overflow-hidden p-6 bg-black/45 cursor-pointer"
                      >
                        <img
                          src={item.url}
                          alt={`${title} logo`}
                          className="max-h-full max-w-full object-contain drop-shadow-[0_4px_14px_rgba(0,0,0,0.65)] transition-transform duration-300 group-hover:scale-105"
                          loading="lazy"
                        />
                        <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[0.625rem] uppercase text-white">
                          {item.width ? `${item.width}×${item.height}` : 'Logo'}
                          {item.lang ? ` · ${item.lang}` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
          </div>
        )}

        {tab === 'recommended' && (
          <div className="hz-fade">
            {recommendations.length === 0 ? (
              <div className="tv-panel p-10 text-center text-sm text-muted-foreground">
                No recommendations available on AniList for this title yet.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {recommendations.map((rec) => (
                  <AnimeCard key={rec.id} anime={rec} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {lightboxUrl &&
        createPortal(
          <div
            role="presentation"
            onClick={() => setLightboxUrl(null)}
            className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Artwork preview"
              onClick={(e) => e.stopPropagation()}
              className="relative max-h-[90dvh] max-w-[92vw] flex flex-col items-center gap-3"
            >
              <div className="flex w-full items-center justify-end gap-2">
                <a
                  href={lightboxUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="tv-control tv-glass tv-compact-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-white"
                >
                  <span>Open original</span>
                  <ExternalLink className="size-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxUrl(null)}
                  aria-label="Close preview"
                  className="tv-control tv-glass tv-compact-glass grid size-9 place-items-center rounded-full text-white cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              </div>
              <img
                src={lightboxUrl}
                alt={`${title} full artwork`}
                className="max-h-[80dvh] max-w-full rounded-2xl object-contain shadow-2xl"
              />
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
