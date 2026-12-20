export type MediaFormat =
  | 'TV'
  | 'TV_SHORT'
  | 'MOVIE'
  | 'SPECIAL'
  | 'OVA'
  | 'ONA'
  | 'MUSIC';

export type MediaStatus =
  | 'FINISHED'
  | 'RELEASING'
  | 'NOT_YET_RELEASED'
  | 'CANCELLED'
  | 'HIATUS';

export type MediaSeason = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';

export interface MediaTitle {
  romaji?: string | null;
  english?: string | null;
  native?: string | null;
  userPreferred?: string | null;
}

export interface MediaCoverImage {
  extraLarge?: string | null;
  large?: string | null;
  medium?: string | null;
  color?: string | null;
}

export interface AiringEpisodeInfo {
  airingAt: number;
  timeUntilAiring: number;
  episode: number;
}

export interface MediaTrailer {
  id?: string | null;
  site?: string | null;
  thumbnail?: string | null;
}

export interface StreamingEpisode {
  title?: string | null;
  thumbnail?: string | null;
  url?: string | null;
  site?: string | null;
}

export interface MediaTag {
  id: number;
  name: string;
  rank?: number | null;
  isMediaSpoiler?: boolean | null;
}

export interface StudioNode {
  id: number;
  name: string;
  isAnimationStudio?: boolean;
}

export interface CharacterEdge {
  role: 'MAIN' | 'SUPPORTING' | 'BACKGROUND';
  node: {
    id: number;
    name: {
      full?: string | null;
      native?: string | null;
    };
    image?: {
      large?: string | null;
      medium?: string | null;
    } | null;
  };
  voiceActors: Array<{
    id: number;
    name: {
      full?: string | null;
      native?: string | null;
    };
    image?: {
      large?: string | null;
      medium?: string | null;
    } | null;
  }>;
}

export interface StaffEdge {
  role?: string | null;
  node: {
    id: number;
    name: {
      full?: string | null;
      native?: string | null;
    };
    image?: {
      large?: string | null;
      medium?: string | null;
    } | null;
  };
}

export interface RelationEdge {
  relationType: string;
  node: AniListAnime;
}

export interface RecommendationNode {
  mediaRecommendation: AniListAnime | null;
}

export interface AniListAnime {
  id: number;
  idMal?: number | null;
  title: MediaTitle;
  coverImage: MediaCoverImage;
  bannerImage?: string | null;
  description?: string | null;
  format?: MediaFormat | null;
  status?: MediaStatus | null;
  episodes?: number | null;
  duration?: number | null;
  season?: MediaSeason | null;
  seasonYear?: number | null;
  startDate?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null;
  synonyms?: string[] | null;
  source?: string | null;
  countryOfOrigin?: string | null;
  averageScore?: number | null;
  meanScore?: number | null;
  popularity?: number | null;
  favourites?: number | null;
  trending?: number | null;
  isAdult?: boolean | null;
  genres?: string[] | null;
  tags?: MediaTag[] | null;
  studios?: {
    nodes: StudioNode[];
  } | null;
  nextAiringEpisode?: AiringEpisodeInfo | null;
  trailer?: MediaTrailer | null;
  streamingEpisodes?: StreamingEpisode[] | null;
  relations?: {
    edges: RelationEdge[];
  } | null;
  recommendations?: {
    nodes: RecommendationNode[];
  } | null;
  characters?: {
    edges: CharacterEdge[];
  } | null;
  staff?: {
    edges: StaffEdge[];
  } | null;
  /** Synthesized educational sub/dub metadata derived deterministically */
  subCount?: number;
  dubCount?: number;
}

export interface AiringScheduleItem {
  id: number;
  airingAt: number;
  timeUntilAiring: number;
  episode: number;
  media: AniListAnime;
}

export interface CharacterSearchItem {
  id: number;
  name: {
    full?: string | null;
    native?: string | null;
  };
  image?: {
    large?: string | null;
    medium?: string | null;
  } | null;
  favourites?: number | null;
  media?: {
    nodes: Array<{
      id: number;
      title: MediaTitle;
    }>;
  } | null;
}

export interface StaffSearchItem {
  id: number;
  name: {
    full?: string | null;
    native?: string | null;
  };
  image?: {
    large?: string | null;
    medium?: string | null;
  } | null;
  primaryOccupations?: string[] | null;
  favourites?: number | null;
}

export type WatchlistStatus =
  | 'WATCHING'
  | 'PLANNING'
  | 'COMPLETED'
  | 'REWATCHING'
  | 'PAUSED'
  | 'DROPPED';

export interface WatchlistEntry {
  anime: AniListAnime;
  status: WatchlistStatus;
  progress: number;
  score: number;
  favorite: boolean;
  notes?: string;
  fromAniList?: boolean;
  updatedAt: number;
}

export interface HistoryItem {
  anime: AniListAnime;
  episode: number;
  totalEpisodes: number;
  watchedSeconds: number;
  durationSeconds: number;
  audio: 'sub' | 'dub';
  watchedAt: number;
}

export type ThemeMode = 'black' | 'dark' | 'light' | 'system';
export type TitleLanguage = 'english' | 'romaji' | 'native';
export type NavPosition = 'top' | 'side';
export type EpisodeListLayout = 'grid' | 'compact' | 'image';
export type BackdropDarkening = 'light' | 'medium' | 'heavy';
export type PlayerColorMode = 'default' | 'anime' | 'custom';

export interface AppSettings {
  theme: ThemeMode;
  fullGlass: boolean;
  artworkBackdrop: boolean;
  backdropDarkening: BackdropDarkening;
  navPosition: NavPosition;
  titleLanguage: TitleLanguage;
  characterLanguage: 'romaji' | 'native';
  defaultAudio: 'sub' | 'dub';
  preferredProvider: string;
  pinPlayerOnMobile: boolean;
  autoplay: boolean;
  autoplayNext: boolean;
  autoSkipIntroOutro: boolean;
  episodeListLayout: EpisodeListLayout;
  showComments: boolean;
  pauseHistory: boolean;
  showContinueWatching: boolean;
  autoSync: boolean;
  syncThreshold: number;
  spoilerProtection: boolean;
  adultContent: boolean;
  scoringSystem: '100' | '10' | '5';
  playerColorMode: PlayerColorMode;
  customPlayerColor: string;
  miniplayer?: boolean;
  ambientMode?: boolean;
  audioBoost?: number;
  defaultQuality?: string;
  pinMigratedV2?: boolean;
  episodeLayoutMigratedV1?: boolean;
}

export interface TmdbEpisodeInfo {
  episodeNumber: number;
  absoluteEpisodeNumber?: number;
  name: string;
  overview: string;
  stillUrl: string | null;
  stillLargeUrl: string | null;
  airDate: string | null;
  runtime: number | null;
  voteAverage: number | null;
}

export interface TmdbArtworkItem {
  url: string;
  width: number;
  height: number;
  lang: string | null;
}

export interface TmdbAnimeEnrichment {
  tmdbId: number | null;
  mediaType: 'tv' | 'movie';
  seasonNumber: number | null;
  logoUrl: string | null;
  backdropUrl: string | null;
  backdropSmallUrl: string | null;
  backdropSrcSet: string | null;
  artwork: {
    backdrops: TmdbArtworkItem[];
    posters: TmdbArtworkItem[];
    logos: TmdbArtworkItem[];
  };
  tagline: string | null;
  tmdbOverview: string | null;
  episodes: Record<number, TmdbEpisodeInfo>;
  episodeCount?: number;
  fetchedAt: number;
}
