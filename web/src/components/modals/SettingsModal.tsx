import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Brush,
  Database,
  Eye,
  Film,
  History,
  Keyboard,
  Languages,
  Link2,
  RefreshCw,
  Search,
  User,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useApp, type SettingsTab } from '../../context/AppContext';
import type {
  BackdropDarkening,
  EpisodeListLayout,
  PlayerColorMode,
  ThemeMode,
  TitleLanguage,
} from '../../types/anime';
import { isDesktopApp } from '../../lib/nativeBridge';
import { SlidingPill } from '../ui/SlidingPill';

const SIDEBAR_GROUPS: Array<{
  heading: string;
  items: Array<{
    id: SettingsTab;
    label: string;
    keywords: string;
    Icon: React.ComponentType<{ className?: string }>;
  }>;
}> = [
    {
      heading: 'Account',
      items: [
        { id: 'profile', label: 'Profile', keywords: 'account user privacy', Icon: User },
        { id: 'accounts', label: 'Connected accounts', keywords: 'anilist mal sync', Icon: Link2 },
        { id: 'data', label: 'Data management', keywords: 'clear history reset defaults backup', Icon: Database },
      ],
    },
    {
      heading: 'Preferences',
      items: [
        { id: 'browsing', label: 'Browsing', keywords: 'scoring spoiler adult content', Icon: Eye },
        {
          id: 'appearance',
          label: 'Appearance',
          keywords: 'theme light dark black full glass backdrop blur navigation top side player color',
          Icon: Brush,
        },
        { id: 'language', label: 'Language', keywords: 'english romaji native audio sub dub', Icon: Languages },
        {
          id: 'watching',
          label: 'Watching',
          keywords: 'provider autoplay skip intro outro episode layout comments pin',
          Icon: Film,
        },
        { id: 'history', label: 'History & progress', keywords: 'pause history continue watching sync threshold', Icon: History },
      ],
    },
    {
      heading: 'Help',
      items: [
        { id: 'shortcuts', label: 'Shortcuts', keywords: 'keyboard keys hotkeys player', Icon: Keyboard },
      ],
    },
  ];

function SwitchRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-border/60 last:border-b-0">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">{label}</p>
        {description && (
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 cursor-pointer ${checked ? 'bg-primary' : 'bg-secondary border border-border'
          }`}
      >
        <span
          className="switch-thumb block size-5 rounded-full shadow-sm transition-transform duration-[280ms]"
          style={{
            backgroundColor: checked ? 'var(--primary-foreground)' : 'var(--muted-foreground)',
            transform: checked ? 'translateX(20px)' : 'translateX(0px)',
            transitionTimingFunction: 'cubic-bezier(.28, 1.6, .64, 1)',
          }}
        />
      </button>
    </div>
  );
}

export function SettingsModal() {
  const {
    settings,
    updateSettings,
    resetSettings,
    clearHistory,
    settingsOpen,
    settingsTab,
    openSettings,
    closeSettings,
    user,
    anilistUser,
    anilistSyncing,
    syncAniListWatchlist,
    logoutDemo,
    openAuth,
    openEditProfile,
    connectAniListToken,
    disconnectAniList,
    watchlist,
  } = useApp();

  const [filterText, setFilterText] = useState('');
  const [alTokenInput, setAlTokenInput] = useState('');
  const [alConnecting, setAlConnecting] = useState(false);

  const filteredGroups = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return SIDEBAR_GROUPS;
    return SIDEBAR_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (i) => i.label.toLowerCase().includes(q) || i.keywords.toLowerCase().includes(q)
      ),
    })).filter((g) => g.items.length > 0);
  }, [filterText]);

  if (!settingsOpen) return null;

  return createPortal(
    <div
      role="presentation"
      onClick={closeSettings}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 backdrop-blur-sm p-3 sm:p-6"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-placement="center"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="settings-dialog tv-dialog-glass tv-modal grid h-[min(760px,calc(100dvh-1.5rem))] w-[min(1120px,100%)] overflow-hidden rounded-[var(--tv-radius-dialog)] grid-cols-1 md:grid-cols-[238px_minmax(0,1fr)_58px]"
      >
        {/* Left Sidebar */}
        <aside className="flex flex-col border-b md:border-b-0 md:border-r border-border/80 bg-black/10 p-3.5 overflow-y-auto">
          <div className="mb-3 flex items-center justify-between md:justify-start gap-2">
            <h2 className="text-base font-bold tracking-tight px-1">Settings</h2>
            <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[0.6875rem] text-muted-foreground">
              v1.5.1
            </span>
            <button
              type="button"
              onClick={closeSettings}
              aria-label="Close settings"
              className="md:hidden ml-auto grid size-8 place-items-center rounded-full bg-secondary cursor-pointer"
            >
              <X className="size-4" />
            </button>
          </div>

          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
            <input
              type="search"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Search settings"
              className="h-9 w-full rounded-xl border border-border bg-secondary/70 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground outline-none focus:border-ring"
            />
          </div>

          <div className="space-y-4">
            {filteredGroups.map((group) => (
              <div key={group.heading}>
                <p className="mb-1 px-2 text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  {group.heading}
                </p>
                <div className="flex md:flex-col gap-1 overflow-x-auto scrollbar-none">
                  {group.items.map(({ id, label, Icon }) => {
                    const active = settingsTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => openSettings(id)}
                        className={`flex shrink-0 items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs sm:text-[0.8125rem] font-semibold transition-colors cursor-pointer ${active
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:bg-accent/70 hover:text-foreground'
                          }`}
                      >
                        <Icon className="size-4 shrink-0" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </aside>

        {/* Center Content Panel */}
        <main className="overflow-y-auto p-5 sm:p-7">
          {settingsTab === 'appearance' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Appearance</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Customize surface polarity, Full Glass translucency, ambient canvas blur, and navigation layout.
                </p>
              </div>

              <div className="tv-panel p-4 space-y-4">
                <div>
                  <p className="text-sm font-semibold mb-2">Theme Mode</p>
                  <SlidingPill className="tv-segmented tv-compact-glass w-full sm:w-auto">
                    {(['black', 'dark', 'light', 'system'] as ThemeMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={settings.theme === mode}
                        onClick={() => updateSettings({ theme: mode }, { viewTransition: true })}
                        className="capitalize"
                      >
                        {mode}
                      </button>
                    ))}
                  </SlidingPill>
                </div>

                <div>
                  <p className="text-sm font-semibold mb-2">Desktop Navigation Layout</p>
                  <SlidingPill className="tv-segmented tv-compact-glass">
                    <button
                      type="button"
                      aria-pressed={settings.navPosition === 'top'}
                      onClick={() => updateSettings({ navPosition: 'top' }, { viewTransition: true })}
                    >
                      Top Floating Pill
                    </button>
                    <button
                      type="button"
                      aria-pressed={settings.navPosition === 'side'}
                      onClick={() => updateSettings({ navPosition: 'side' }, { viewTransition: true })}
                    >
                      Left Side Rail
                    </button>
                  </SlidingPill>
                </div>

                <SwitchRow
                  label="Full Glass"
                  description="Applies translucent backdrop-blurred glass surfaces (#747474 at 18% opacity) across cards and panels."
                  checked={settings.fullGlass}
                  onChange={(v) => updateSettings({ fullGlass: v }, { viewTransition: true })}
                />

                <SwitchRow
                  label="Artwork backdrop"
                  description="Draws a downscaled blurred canvas of active hero and anime artwork behind pages."
                  checked={settings.artworkBackdrop}
                  onChange={(v) => updateSettings({ artworkBackdrop: v })}
                />

                <div className="pt-1">
                  <p className="text-sm font-semibold mb-2">Backdrop Darkening</p>
                  <SlidingPill className="tv-segmented tv-compact-glass">
                    {(['light', 'medium', 'heavy'] as BackdropDarkening[]).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        aria-pressed={settings.backdropDarkening === lvl}
                        onClick={() => updateSettings({ backdropDarkening: lvl })}
                        className="capitalize"
                      >
                        {lvl}
                      </button>
                    ))}
                  </SlidingPill>
                </div>

                <div className="pt-1">
                  <p className="text-sm font-semibold mb-2">Player accent color</p>
                  <div className="flex flex-wrap items-center gap-3">
                    <SlidingPill className="tv-segmented tv-compact-glass">
                      {(['default', 'anime', 'custom'] as PlayerColorMode[]).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={settings.playerColorMode === mode}
                          onClick={() => updateSettings({ playerColorMode: mode })}
                          className="capitalize"
                        >
                          {mode === 'anime' ? 'Anime accent' : mode}
                        </button>
                      ))}
                    </SlidingPill>
                    {settings.playerColorMode === 'custom' && (
                      <input
                        type="color"
                        value={settings.customPlayerColor}
                        onChange={(e) => updateSettings({ customPlayerColor: e.target.value })}
                        className="h-9 w-12 rounded-xl border border-border bg-transparent cursor-pointer"
                      />
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'browsing' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Browsing</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Configure AniList scoring format, spoiler overlays, and catalog filtering.
                </p>
              </div>
              <div className="tv-panel p-4 space-y-2">
                <div className="pb-3 border-b border-border/60">
                  <p className="text-sm font-semibold mb-2">Scoring System</p>
                  <SlidingPill className="tv-segmented tv-compact-glass">
                    {(['100', '10', '5'] as const).map((sys) => (
                      <button
                        key={sys}
                        type="button"
                        aria-pressed={settings.scoringSystem === sys}
                        onClick={() => updateSettings({ scoringSystem: sys })}
                      >
                        {sys} Point
                      </button>
                    ))}
                  </SlidingPill>
                </div>
                <SwitchRow
                  label="Spoiler protection"
                  description="Blur episode stills and hide synopsis/tags flagged as media spoilers on AniList."
                  checked={settings.spoilerProtection}
                  onChange={(v) => updateSettings({ spoilerProtection: v })}
                />
                <SwitchRow
                  label="Show 18+ AniList entries"
                  description="Include adult-flagged titles in AniList GraphQL queries."
                  checked={settings.adultContent}
                  onChange={(v) => updateSettings({ adultContent: v })}
                />
              </div>
            </div>
          )}

          {settingsTab === 'language' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Language</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Choose preferred AniList title localization and default audio preference.
                </p>
              </div>
              <div className="tv-panel p-4 space-y-5">
                <div>
                  <p className="text-sm font-semibold mb-2">Title Language</p>
                  <SlidingPill className="tv-segmented tv-compact-glass">
                    {(['english', 'romaji', 'native'] as TitleLanguage[]).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        aria-pressed={settings.titleLanguage === lang}
                        onClick={() => updateSettings({ titleLanguage: lang })}
                        className="capitalize"
                      >
                        {lang}
                      </button>
                    ))}
                  </SlidingPill>
                </div>
                <div>
                  <p className="text-sm font-semibold mb-2">Character Name Language</p>
                  <SlidingPill className="tv-segmented tv-compact-glass">
                    {(['romaji', 'native'] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        aria-pressed={settings.characterLanguage === lang}
                        onClick={() => updateSettings({ characterLanguage: lang })}
                        className="capitalize"
                      >
                        {lang}
                      </button>
                    ))}
                  </SlidingPill>
                </div>
                <div>
                  <p className="text-sm font-semibold mb-2">Default Audio</p>
                  <SlidingPill className="tv-segmented tv-compact-glass">
                    <button
                      type="button"
                      aria-pressed={settings.defaultAudio === 'sub'}
                      onClick={() => updateSettings({ defaultAudio: 'sub' })}
                    >
                      Sub
                    </button>
                    <button
                      type="button"
                      aria-pressed={settings.defaultAudio === 'dub'}
                      onClick={() => updateSettings({ defaultAudio: 'dub' })}
                    >
                      Dub
                    </button>
                  </SlidingPill>
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'watching' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Watching</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Configure watch page layout, episode drawer defaults, and Kaizoku player behavior.
                </p>
              </div>
              <div className="tv-panel p-4 space-y-2">
                <div className="pb-3 border-b border-border/60">
                  <p className="text-sm font-semibold mb-2">Preferred Server</p>
                  <SlidingPill className="tv-segmented tv-compact-glass flex-wrap !rounded-2xl">
                    {(['Kaizoku 1', 'Kaizoku 2', 'Kaizoku 3', 'Hard Sub'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        aria-pressed={settings.preferredProvider === p}
                        onClick={() => updateSettings({ preferredProvider: p })}
                        className="shrink-0 whitespace-nowrap"
                      >
                        {p}
                      </button>
                    ))}
                  </SlidingPill>
                </div>

                <div className="py-3 border-b border-border/60">
                  <p className="text-sm font-semibold mb-2">Default Quality</p>
                  <SlidingPill className="tv-segmented tv-compact-glass flex-wrap">
                    {(['Auto', '1080', '720', '480'] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        aria-pressed={(settings.defaultQuality || 'Auto') === q}
                        onClick={() => updateSettings({ defaultQuality: q })}
                      >
                        {q === 'Auto' ? 'Auto' : `${q}p`}
                      </button>
                    ))}
                  </SlidingPill>
                </div>

                <div className="py-3 border-b border-border/60">
                  <p className="text-sm font-semibold mb-2">Episode List Layout</p>
                  <SlidingPill className="tv-segmented tv-compact-glass">
                    {(
                      [
                        ['grid', 'Number Grid'],
                        ['compact', 'Compact List'],
                        ['image', 'Image List'],
                      ] as Array<[EpisodeListLayout, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={settings.episodeListLayout === id}
                        onClick={() => updateSettings({ episodeListLayout: id })}
                      >
                        {label}
                      </button>
                    ))}
                  </SlidingPill>
                </div>

                {!isDesktopApp() && (
                  <>
                    <SwitchRow
                      label="Pin player on mobile"
                      description="Keep the 16:9 YouTube-style player docked at the top while scrolling on mobile."
                      checked={settings.pinPlayerOnMobile}
                      onChange={(v) => updateSettings({ pinPlayerOnMobile: v })}
                    />
                    <SwitchRow
                      label="Docked Miniplayer"
                      description="Minimize player into a docked bar when swiping down or browsing other pages."
                      checked={settings.miniplayer !== false}
                      onChange={(v) => updateSettings({ miniplayer: v })}
                    />
                  </>
                )}
                <SwitchRow
                  label="Ambient Mode"
                  description="Subtle video color glow radiating softly behind the player frame."
                  checked={Boolean(settings.ambientMode)}
                  onChange={(v) => updateSettings({ ambientMode: v })}
                />
                <div className="py-3 border-b border-border/60">
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span>Audio Boost</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {settings.audioBoost ?? 100}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={250}
                    step={10}
                    value={settings.audioBoost ?? 100}
                    onChange={(e) => updateSettings({ audioBoost: Number(e.target.value) })}
                    className="mt-2 w-full accent-primary cursor-pointer"
                  />
                </div>
                <SwitchRow
                  label="Autoplay"
                  checked={settings.autoplay}
                  onChange={(v) => updateSettings({ autoplay: v })}
                />
                <SwitchRow
                  label="Autoplay next episode"
                  checked={settings.autoplayNext}
                  onChange={(v) => updateSettings({ autoplayNext: v })}
                />
                <SwitchRow
                  label="Auto-skip intro / outro"
                  checked={settings.autoSkipIntroOutro}
                  onChange={(v) => updateSettings({ autoSkipIntroOutro: v })}
                />
                <SwitchRow
                  label="Show comments section"
                  checked={settings.showComments}
                  onChange={(v) => updateSettings({ showComments: v })}
                />
              </div>
            </div>
          )}

          {settingsTab === 'history' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-bold tracking-tight">History &amp; progress</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Manage local Continue Watching history and automatic progress tracking.
                </p>
              </div>
              <div className="tv-panel p-4 space-y-2">
                <SwitchRow
                  label="Pause watch history"
                  description="Stop recording new episodes into Continue Watching and History."
                  checked={settings.pauseHistory}
                  onChange={(v) => updateSettings({ pauseHistory: v })}
                />
                <SwitchRow
                  label="Show Continue Watching on Home"
                  checked={settings.showContinueWatching}
                  onChange={(v) => updateSettings({ showContinueWatching: v })}
                />
                <SwitchRow
                  label="Auto sync progress"
                  description="Automatically update episode progress on your connected AniList list."
                  checked={settings.autoSync}
                  onChange={(v) => updateSettings({ autoSync: v })}
                />
                <div className="pt-3">
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span>Sync threshold</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {settings.syncThreshold}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={50}
                    max={95}
                    step={5}
                    value={settings.syncThreshold}
                    onChange={(e) => updateSettings({ syncThreshold: Number(e.target.value) })}
                    className="mt-2 w-full accent-primary cursor-pointer"
                  />
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'profile' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Profile</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Local study session profile and list summary ({Object.keys(watchlist).length} saved anime).
                </p>
              </div>
              <div className="tv-panel p-5 flex flex-wrap items-center justify-between gap-4">
                {user ? (
                  <>
                    <div className="flex items-center gap-3">
                      {user.avatarUrl ? (
                        <img
                          src={user.avatarUrl}
                          alt={user.username}
                          className="size-11 rounded-full object-cover"
                        />
                      ) : (
                        <span
                          className="grid size-11 place-items-center rounded-full text-base font-bold text-black"
                          style={{ backgroundColor: user.avatarColor }}
                        >
                          {user.username[0]?.toUpperCase()}
                        </span>
                      )}
                      <div>
                        <p className="font-semibold">{user.username}</p>
                        <p className="text-xs text-muted-foreground">
                          {user.email ||
                            (user.provider === 'anilist'
                              ? 'Connected via AniList'
                              : `Signed in via ${user.provider}`)}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {user.provider === 'firebase' && (
                        <button
                          type="button"
                          onClick={openEditProfile}
                          className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground cursor-pointer"
                        >
                          Edit Profile
                        </button>
                      )}
                      {anilistUser && (
                        <button
                          type="button"
                          disabled={anilistSyncing}
                          onClick={() => void syncAniListWatchlist()}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#02a9ff]/15 px-3.5 py-2 text-xs font-semibold text-[#38bdf8] hover:bg-[#02a9ff]/25 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className={`size-3.5 ${anilistSyncing ? 'animate-spin' : ''}`} />
                          <span>{anilistSyncing ? 'Syncing...' : 'Sync AniList'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={logoutDemo}
                        className="rounded-full bg-secondary px-4 py-2 text-xs font-semibold hover:bg-accent cursor-pointer"
                      >
                        Sign out
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <p className="font-semibold">Guest session</p>
                      <p className="text-xs text-muted-foreground">
                        Sign in with Kaizoku Cloud or AniList to sync progress &amp; lists.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        closeSettings();
                        openAuth('signin');
                      }}
                      className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground cursor-pointer"
                    >
                      Sign in
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          {settingsTab === 'accounts' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Connected accounts</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Connect your AniList account to sync your watchlist, episode progress, comments, reactions, and profile.
                </p>
              </div>
              <div className="tv-panel p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-secondary/50 p-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 place-items-center rounded-xl font-bold text-white text-xs bg-[#02a9ff]">
                      AL
                    </span>
                    <div>
                      <p className="text-sm font-semibold">
                        {anilistUser ? `AniList · ${anilistUser.name}` : 'AniList'}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {anilistUser
                          ? 'Connected · Watchlist, progress, comments & profile synced'
                          : 'Generate an OAuth token and paste below'}
                      </p>
                    </div>
                  </div>
                  {anilistUser ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={anilistSyncing}
                        onClick={() => void syncAniListWatchlist()}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#02a9ff] px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
                      >
                        <RefreshCw className={`size-3.5 ${anilistSyncing ? 'animate-spin' : ''}`} />
                        <span>{anilistSyncing ? 'Syncing...' : 'Sync List'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void disconnectAniList()}
                        className="rounded-full bg-secondary px-3.5 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    <a
                      href="https://anilist.co/api/v2/oauth/authorize?client_id=20970&response_type=token"
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full bg-[#02a9ff] px-3.5 py-1.5 text-xs font-semibold text-white"
                    >
                      Get Token
                    </a>
                  )}
                </div>

                {!anilistUser && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={alTokenInput}
                      onChange={(e) => setAlTokenInput(e.target.value)}
                      placeholder="Paste AniList token or redirect URL..."
                      className="h-9 flex-1 rounded-xl border border-border bg-background/60 px-3 text-xs outline-none focus:border-ring"
                    />
                    <button
                      type="button"
                      disabled={alConnecting}
                      onClick={async () => {
                        if (!alTokenInput.trim()) return;
                        setAlConnecting(true);
                        try {
                          await connectAniListToken(alTokenInput.trim());
                          setAlTokenInput('');
                        } catch (err: any) {
                          toast.error(err?.message || 'Invalid AniList token');
                        } finally {
                          setAlConnecting(false);
                        }
                      }}
                      className="rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground cursor-pointer"
                    >
                      {alConnecting ? '...' : 'Connect'}
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 rounded-xl bg-secondary/50 p-3">
                  <div className="flex items-center gap-3">
                    <span className="grid size-9 place-items-center rounded-xl font-bold text-white text-xs bg-[#6088d8]">
                      MAL
                    </span>
                    <div>
                      <p className="text-sm font-semibold">MyAnimeList</p>
                      <p className="text-xs text-muted-foreground">
                        MAL ID cross-referenced via AniList Media.idMal
                      </p>
                    </div>
                  </div>
                  <span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-muted-foreground">
                    Auto-linked
                  </span>
                </div>
              </div>
            </div>
          )}

          {settingsTab === 'data' && (
            <div className="space-y-6">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Data management</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Clear local watch history, export backup JSON, or restore UI defaults.
                </p>
              </div>
              <div className="tv-panel p-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={clearHistory}
                  className="rounded-full bg-secondary px-4 py-2 text-xs font-semibold hover:bg-accent cursor-pointer"
                >
                  Clear watch history
                </button>
                <button
                  type="button"
                  onClick={resetSettings}
                  className="rounded-full bg-secondary px-4 py-2 text-xs font-semibold hover:bg-accent cursor-pointer"
                >
                  Restore default settings
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob(
                      [JSON.stringify({ settings, watchlist }, null, 2)],
                      { type: 'application/json' }
                    );
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'kaizoku-study-backup.json';
                    a.click();
                    URL.revokeObjectURL(url);
                    toast.success('Exported local study backup');
                  }}
                  className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground cursor-pointer"
                >
                  Download backup JSON
                </button>
              </div>
            </div>
          )}

          {settingsTab === 'shortcuts' && (
            <div className="space-y-5">
              <div>
                <h3 className="text-lg font-bold tracking-tight">Keyboard Shortcuts</h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  Replicating kaizoku.cx navigation &amp; player keyboard controls.
                </p>
              </div>

              {(
                [
                  {
                    group: 'General',
                    rows: [
                      ['/', 'Focus search bar'],
                      ['Shift + ?', 'Open shortcuts dialog'],
                      ['Shift + , / Ctrl + ,', 'Open settings'],
                      ['Shift + M', 'Toggle top / side navigation'],
                      ['Shift + D', 'Cycle Black / Dark / Light theme'],
                    ],
                  },
                  {
                    group: 'Player (on Watch Page)',
                    rows: [
                      ['K / Space', 'Play / Pause simulated stream'],
                      ['J / ←', 'Seek backward 10 seconds'],
                      ['L / →', 'Seek forward 10 seconds'],
                      ['T', 'Toggle Theater Mode'],
                      ['M', 'Toggle Mute'],
                      ['F', 'Toggle Fullscreen'],
                      ['Shift + S', 'Skip Intro / Outro'],
                      ['Shift + N', 'Jump to next episode'],
                    ],
                  },
                ] as const
              ).map((sec) => (
                <div key={sec.group} className="tv-panel p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {sec.group}
                  </p>
                  <div className="divide-y divide-border/60">
                    {sec.rows.map(([keys, desc]) => (
                      <div key={keys} className="flex items-center justify-between py-2 text-xs sm:text-sm">
                        <span>{desc}</span>
                        <kbd className="rounded-lg border border-border bg-secondary px-2 py-0.5 font-mono text-[0.75rem]">
                          {keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>

        {/* Right Close Rail (58px on desktop) */}
        <div className="hidden md:flex flex-col items-center border-l border-border/80 pt-4">
          <button
            type="button"
            onClick={closeSettings}
            aria-label="Close settings"
            className="tv-control grid size-9 place-items-center rounded-full bg-secondary/70 hover:bg-accent cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
