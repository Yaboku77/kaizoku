import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import {
  ANILIST_GENRES,
  ANILIST_TAGS,
  searchAnimeCatalog,
  searchCharacters,
  searchStaff,
} from '../api/anilist';
import { AnimeCard } from '../components/AnimeCard';
import { SectionSkeleton } from '../components/SectionSkeleton';
import { CustomSelect } from '../components/ui/CustomSelect';
import { SlidingPill } from '../components/ui/SlidingPill';
import { useApp } from '../context/AppContext';
import type {
  AniListAnime,
  CharacterSearchItem,
  MediaFormat,
  MediaSeason,
  MediaStatus,
  StaffSearchItem,
} from '../types/anime';

const FORMAT_OPTIONS: Array<{ value: MediaFormat; label: string }> = [
  { value: 'TV', label: 'TV Series' },
  { value: 'MOVIE', label: 'Movie' },
  { value: 'OVA', label: 'OVA' },
  { value: 'ONA', label: 'ONA' },
  { value: 'SPECIAL', label: 'Special' },
  { value: 'TV_SHORT', label: 'TV Short' },
  { value: 'MUSIC', label: 'Music' },
];

const STATUS_OPTIONS: Array<{ value: MediaStatus; label: string }> = [
  { value: 'RELEASING', label: 'Airing' },
  { value: 'FINISHED', label: 'Finished' },
  { value: 'NOT_YET_RELEASED', label: 'Upcoming' },
  { value: 'CANCELLED', label: 'Cancelled' },
  { value: 'HIATUS', label: 'Hiatus' },
];

const SORT_OPTIONS = [
  { value: 'TRENDING_DESC', label: 'Trending' },
  { value: 'POPULARITY_DESC', label: 'Most Popular' },
  { value: 'SCORE_DESC', label: 'Highest Score' },
  { value: 'FAVOURITES_DESC', label: 'Most Favorited' },
  { value: 'START_DATE_DESC', label: 'Newest First' },
  { value: 'START_DATE', label: 'Oldest First' },
  { value: 'TITLE_ROMAJI', label: 'Title (A–Z)' },
];

export function SearchPage() {
  const { settings } = useApp();
  const [params, setParams] = useSearchParams();

  const [entity, setEntity] = useState<'anime' | 'staff' | 'characters'>('anime');
  const [searchText, setSearchText] = useState(params.get('q') || '');
  const [genres, setGenres] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [formats, setFormats] = useState<MediaFormat[]>([]);
  const [statuses, setStatuses] = useState<MediaStatus[]>(() => {
    const s = params.get('status') as MediaStatus | null;
    return s ? [s] : [];
  });
  const [year, setYear] = useState<number | null>(null);
  const [season, setSeason] = useState<MediaSeason | null>(null);
  const [country, setCountry] = useState<string | null>(null);
  const [minScore, setMinScore] = useState<number | null>(null);
  const [sort, setSort] = useState<string>('TRENDING_DESC');

  const [openFilter, setOpenFilter] = useState<'genres' | 'tags' | null>(null);
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  const [animeResults, setAnimeResults] = useState<AniListAnime[]>([]);
  const [charResults, setCharResults] = useState<CharacterSearchItem[]>([]);
  const [staffResults, setStaffResults] = useState<StaffSearchItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const qParam = params.get('q') || '';
    if (qParam !== searchText) setSearchText(qParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const yearsList = useMemo(() => {
    const list: number[] = [];
    for (let y = 2027; y >= 1970; y--) list.push(y);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        if (entity === 'anime') {
          const res = await searchAnimeCatalog({
            search: searchText,
            genres,
            tags,
            formats,
            statuses,
            seasonYear: year,
            season,
            countryOfOrigin: country,
            minScore,
            sort: searchText.trim() && sort === 'TRENDING_DESC' ? 'SEARCH_MATCH' : sort,
            isAdult: settings.adultContent,
          });
          if (!cancelled) setAnimeResults(res.items);
        } else if (entity === 'characters') {
          const res = await searchCharacters(searchText);
          if (!cancelled) setCharResults(res);
        } else {
          const res = await searchStaff(searchText);
          if (!cancelled) setStaffResults(res);
        }
      } catch {
        if (!cancelled) {
          setAnimeResults([]);
          setCharResults([]);
          setStaffResults([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    entity,
    searchText,
    genres,
    tags,
    formats,
    statuses,
    year,
    season,
    country,
    minScore,
    sort,
    settings.adultContent,
  ]);

  const toggleItem = <T extends string>(
    list: T[],
    setter: (next: T[]) => void,
    val: T
  ) => {
    setter(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  };

  const resetAll = () => {
    setSearchText('');
    setGenres([]);
    setTags([]);
    setFormats([]);
    setStatuses([]);
    setYear(null);
    setSeason(null);
    setCountry(null);
    setMinScore(null);
    setSort('TRENDING_DESC');
    setOpenFilter(null);
    setParams({});
  };

  const hasFilters =
    Boolean(searchText.trim()) ||
    genres.length > 0 ||
    tags.length > 0 ||
    formats.length > 0 ||
    statuses.length > 0 ||
    year !== null ||
    season !== null ||
    country !== null ||
    minScore !== null;

  return (
    <div
      className="pt-[calc(58px+max(var(--tv-safe-top,0px),env(safe-area-inset-top,0px))+var(--banner-height)+1.25rem)] min-[900px]:pt-[calc(var(--tv-nav-top)+var(--tv-nav-height)+var(--banner-height)+1.5rem)] pb-12"
      style={{
        paddingInline: 'var(--tv-gutter)',
        marginLeft: 'var(--rail-width)',
      }}
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 hz-rise">
        <div>
          <h1 className="tv-page-title">Explore</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Filter AniList catalog across Anime, Staff, and Characters
          </p>
        </div>

        <SlidingPill className="tv-segmented tv-compact-glass">
          {(['anime', 'staff', 'characters'] as const).map((ent) => (
            <button
              key={ent}
              type="button"
              aria-pressed={entity === ent}
              onClick={() => setEntity(ent)}
              className="capitalize !min-h-9 !px-4 !text-xs sm:!text-sm"
            >
              {ent}
            </button>
          ))}
        </SlidingPill>
      </div>

      {/* Filter Bar */}
      <div className="tv-panel p-4 mb-6 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[210px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={`Search ${entity}...`}
              className="h-10 w-full rounded-full border border-border bg-secondary/70 pl-10 pr-4 text-sm outline-none focus:border-ring"
            />
          </div>

          {entity === 'anime' && (
            <>
              <button
                type="button"
                onClick={() => setOpenFilter(openFilter === 'genres' ? null : 'genres')}
                className={`tv-control inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-semibold cursor-pointer ${
                  genres.length || openFilter === 'genres'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-foreground'
                }`}
              >
                <span>Genres{genres.length ? ` (${genres.length})` : ''}</span>
                <ChevronDown
                  className={`size-3.5 transition-transform ${
                    openFilter === 'genres' ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={() => setOpenFilter(openFilter === 'tags' ? null : 'tags')}
                className={`tv-control inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-semibold cursor-pointer ${
                  tags.length || openFilter === 'tags'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-secondary text-foreground'
                }`}
              >
                <span>Tags{tags.length ? ` (${tags.length})` : ''}</span>
                <ChevronDown
                  className={`size-3.5 transition-transform ${
                    openFilter === 'tags' ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <CustomSelect
                ariaLabel="Format filter"
                value={formats[0] || ''}
                minMenuWidth={150}
                onChange={(v) => setFormats(v ? [v as MediaFormat] : [])}
                options={[{ value: '', label: 'All Formats' }, ...FORMAT_OPTIONS]}
                className="h-10 rounded-full border border-border bg-secondary px-3.5 text-xs font-semibold"
              />

              <CustomSelect
                ariaLabel="Status filter"
                value={statuses[0] || ''}
                minMenuWidth={144}
                onChange={(v) => setStatuses(v ? [v as MediaStatus] : [])}
                options={[{ value: '', label: 'Any Status' }, ...STATUS_OPTIONS]}
                className="h-10 rounded-full border border-border bg-secondary px-3.5 text-xs font-semibold"
              />

              <CustomSelect
                ariaLabel="Year filter"
                value={year ?? ''}
                minMenuWidth={130}
                onChange={(v) => setYear(v ? Number(v) : null)}
                options={[
                  { value: '', label: 'Any Year' },
                  ...yearsList.map((y) => ({ value: y, label: String(y) })),
                ]}
                className="h-10 rounded-full border border-border bg-secondary px-3.5 text-xs font-semibold"
              />

              <CustomSelect
                ariaLabel="Sort order"
                value={sort}
                minMenuWidth={156}
                onChange={(v) => setSort(String(v))}
                options={SORT_OPTIONS}
                className="h-10 rounded-full border border-border bg-secondary px-3.5 text-xs font-semibold"
              />

              <button
                type="button"
                onClick={() => setShowMoreFilters((v) => !v)}
                className="tv-control inline-flex h-10 items-center gap-1.5 rounded-full bg-secondary px-3.5 text-xs font-semibold hover:bg-accent cursor-pointer"
              >
                <SlidersHorizontal className="size-3.5" />
                <span>More</span>
              </button>
            </>
          )}

          {hasFilters && (
            <button
              type="button"
              onClick={resetAll}
              className="tv-control inline-flex h-10 items-center gap-1.5 rounded-full bg-destructive/15 px-3.5 text-xs font-semibold text-destructive cursor-pointer"
            >
              <RotateCcw className="size-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>

        {/* Multi-select Genres / Tags drawer */}
        {entity === 'anime' && openFilter === 'genres' && (
          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-border/70">
            {ANILIST_GENRES.map((g) => {
              const active = genres.includes(g);
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => toggleItem(genres, setGenres, g)}
                  className={`tv-control rounded-full px-3 py-1 text-xs font-semibold cursor-pointer ${
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary/80 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {g}
                </button>
              );
            })}
          </div>
        )}

        {entity === 'anime' && openFilter === 'tags' && (
          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-border/70">
            {ANILIST_TAGS.map((t) => {
              const active = tags.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggleItem(tags, setTags, t)}
                  className={`tv-control rounded-full px-3 py-1 text-xs font-semibold cursor-pointer ${
                    active
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-secondary/80 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
        )}

        {/* Secondary Filter Row */}
        {entity === 'anime' && showMoreFilters && (
          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-border/70">
            <CustomSelect
              ariaLabel="Season"
              value={season || ''}
              minMenuWidth={138}
              onChange={(v) => setSeason((v as MediaSeason) || null)}
              options={[
                { value: '', label: 'Any Season' },
                { value: 'WINTER', label: 'Winter' },
                { value: 'SPRING', label: 'Spring' },
                { value: 'SUMMER', label: 'Summer' },
                { value: 'FALL', label: 'Fall' },
              ]}
              className="h-9 rounded-full border border-border bg-secondary px-3 text-xs font-semibold"
            />

            <CustomSelect
              ariaLabel="Country of origin"
              value={country || ''}
              minMenuWidth={154}
              onChange={(v) => setCountry(v ? String(v) : null)}
              options={[
                { value: '', label: 'Any Country' },
                { value: 'JP', label: 'Japan (JP)' },
                { value: 'KR', label: 'South Korea (KR)' },
                { value: 'CN', label: 'China (CN)' },
              ]}
              className="h-9 rounded-full border border-border bg-secondary px-3 text-xs font-semibold"
            />

            <CustomSelect
              ariaLabel="Minimum Score"
              value={minScore ?? ''}
              minMenuWidth={172}
              onChange={(v) => setMinScore(v ? Number(v) : null)}
              options={[
                { value: '', label: 'Any Score' },
                { value: 85, label: '85%+ Masterpiece' },
                { value: 75, label: '75%+ Great' },
                { value: 65, label: '65%+ Good' },
              ]}
              className="h-9 rounded-full border border-border bg-secondary px-3 text-xs font-semibold"
            />
          </div>
        )}
      </div>

      {/* Results Grid */}
      {loading ? (
        <SectionSkeleton count={12} mode="grid" />
      ) : entity === 'anime' ? (
        animeResults.length === 0 ? (
          <div className="tv-panel p-12 text-center text-sm text-muted-foreground">
            No anime matched your filter criteria.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-x-4 gap-y-6">
            {animeResults.map((anime) => (
              <AnimeCard key={anime.id} anime={anime} />
            ))}
          </div>
        )
      ) : entity === 'characters' ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {charResults.map((ch) => {
            const firstMedia = ch.media?.nodes?.[0];
            return (
              <Link
                key={ch.id}
                to={firstMedia ? `/info/${firstMedia.id}/character` : '/search'}
                className="group tv-card-feedback flex flex-col gap-2"
              >
                <div className="card-artwork aspect-[2/3] overflow-hidden rounded-[var(--tv-radius-control)] bg-muted">
                  <img
                    src={ch.image?.large || ch.image?.medium || ''}
                    alt={ch.name.full || ''}
                    className="tv-card-image h-full w-full object-cover"
                    loading="lazy"
                  />
                </div>
                <div>
                  <p className="line-clamp-1 text-sm font-semibold">
                    {settings.characterLanguage === 'native' && ch.name.native
                      ? ch.name.native
                      : ch.name.full}
                  </p>
                  {firstMedia && (
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {firstMedia.title.english || firstMedia.title.romaji}
                    </p>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {staffResults.map((st) => (
            <div key={st.id} className="tv-panel p-3 flex flex-col gap-2.5">
              <div className="aspect-[2/3] overflow-hidden rounded-xl bg-muted">
                <img
                  src={st.image?.large || st.image?.medium || ''}
                  alt={st.name.full || ''}
                  className="h-full w-full object-cover"
                  loading="lazy"
                />
              </div>
              <div>
                <p className="line-clamp-1 text-sm font-semibold">{st.name.full}</p>
                {st.primaryOccupations?.[0] && (
                  <p className="line-clamp-1 text-xs text-muted-foreground">
                    {st.primaryOccupations.slice(0, 2).join(', ')}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
