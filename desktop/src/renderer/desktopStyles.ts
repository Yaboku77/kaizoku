export const DESKTOP_OVERLAY_CSS = String.raw`
/* Desktop host overrides over mobile-webview assumptions */
html[data-desktop-app="true"] {
  --tv-safe-top: 0px !important;
  --tv-safe-bottom: 0px !important;
}

html[data-desktop-app="true"] .mobile-top-header,
html[data-desktop-app="true"] nav.mobile-tab-bar {
  display: none !important;
  pointer-events: none !important;
}

html[data-desktop-app="true"] header.site-chrome {
  display: flex !important;
}

html[data-desktop-app="true"],
html[data-desktop-app="true"] body,
html[data-desktop-app="true"] p,
html[data-desktop-app="true"] h1,
html[data-desktop-app="true"] h2,
html[data-desktop-app="true"] h3,
html[data-desktop-app="true"] span {
  -webkit-user-select: text;
  user-select: text;
}

html[data-desktop-app="true"] button,
html[data-desktop-app="true"] img,
html[data-desktop-app="true"] .inertia-rail,
html[data-desktop-app="true"] .kz-player-root {
  -webkit-user-select: none !important;
  user-select: none !important;
}

html[data-desktop-app="true"] a,
html[data-desktop-app="true"] img {
  -webkit-user-drag: none;
}

/* Desktop custom subtle scrollbars */
html[data-desktop-app="true"] ::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
html[data-desktop-app="true"] ::-webkit-scrollbar-track {
  background: transparent;
}
html[data-desktop-app="true"] ::-webkit-scrollbar-thumb {
  background: rgba(160, 160, 175, 0.28);
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: content-box;
}
html[data-desktop-app="true"] ::-webkit-scrollbar-thumb:hover {
  background: rgba(200, 200, 215, 0.48);
  border: 2px solid transparent;
  background-clip: content-box;
}

/* Ambient Mode Glow */
.kz-ambient-glow {
  position: fixed;
  pointer-events: none;
  z-index: 29;
  border-radius: 28px;
  overflow: hidden;
  filter: blur(52px) saturate(1.4);
  opacity: 0;
  transition: opacity 0.35s ease;
}
.kz-ambient-glow.visible {
  opacity: 0.42;
}
.kz-ambient-glow img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* Main Player Container */
.kz-player-root {
  position: fixed;
  z-index: 31;
  background: #000;
  overflow: hidden;
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.55);
  transition: border-radius 0.2s ease, opacity 0.16s ease;
  font-family: var(--font-sans, "Geist Variable", system-ui, -apple-system, sans-serif);
  color: #fff;
}
.kz-player-root.lights-off {
  z-index: 50;
}
.kz-player-root.hidden {
  opacity: 0;
  pointer-events: none !important;
  visibility: hidden;
}
.kz-player-root.fullscreen {
  inset: 0 !important;
  width: 100vw !important;
  height: 100vh !important;
  border-radius: 0 !important;
  z-index: 9999 !important;
}
.kz-player-root.idle-cursor {
  cursor: none;
}

.kz-video {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #000;
  cursor: pointer;
}
.kz-player-root.idle-cursor .kz-video {
  cursor: none;
}

/* Loader */
.kz-loader {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  background: rgba(8, 8, 12, 0.84);
  z-index: 12;
  pointer-events: none;
}
.kz-loader-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.42;
}
.kz-loader-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(0,0,0,0.45), rgba(0,0,0,0.25), rgba(0,0,0,0.68));
}
.kz-loader-logo-wrap {
  position: relative;
  z-index: 2;
  max-width: min(52%, 280px);
  max-height: 108px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}
.kz-loader-logo {
  max-width: 100%;
  max-height: 92px;
  object-fit: contain;
  filter: drop-shadow(0 6px 20px rgba(0,0,0,0.85));
  animation: kz-shimmer 1.1s ease-in-out infinite alternate;
}
.kz-loader-title {
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.02em;
  text-shadow: 0 2px 14px rgba(0,0,0,0.9);
  animation: kz-shimmer 1.1s ease-in-out infinite alternate;
}
.kz-spinner {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: 2.5px solid rgba(255,255,255,0.22);
  border-top-color: var(--kz-accent, #ffffff);
  animation: kz-spin 0.75s linear infinite;
}

@keyframes kz-shimmer {
  from { opacity: 0.48; transform: scale(0.99); }
  to { opacity: 1; transform: scale(1.01); }
}
@keyframes kz-spin {
  to { transform: rotate(360deg); }
}

/* Error overlay */
.kz-error {
  position: absolute;
  inset: 0;
  z-index: 15;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: rgba(8, 8, 10, 0.86);
  padding: 24px;
  text-align: center;
}
.kz-error-msg {
  font-size: 13px;
  color: rgba(255,255,255,0.88);
  max-width: 360px;
}
.kz-retry-btn {
  border: 0;
  border-radius: 999px;
  padding: 8px 18px;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  background: var(--kz-accent, #ffffff);
  color: #080808;
}

/* Seek feedback & Speed badge */
.kz-seek-toast {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 14;
  padding: 10px 18px;
  border-radius: 999px;
  background: rgba(12, 12, 16, 0.78);
  border: 1px solid rgba(255, 255, 255, 0.16);
  backdrop-filter: blur(16px);
  font-size: 13px;
  font-weight: 800;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.15s ease;
}
.kz-seek-toast.left { left: 10%; }
.kz-seek-toast.right { right: 10%; }
.kz-seek-toast.center { left: 50%; transform: translate(-50%, -50%); top: 14%; }
.kz-seek-toast.visible { opacity: 1; }

/* Skip Intro / Outro */
.kz-skip-pill {
  position: absolute;
  right: 16px;
  bottom: 72px;
  z-index: 20;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: 999px;
  padding: 8px 15px;
  background: #ffffff;
  color: #080808;
  font-size: 12.5px;
  font-weight: 800;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
  cursor: pointer;
  transition: bottom 0.2s ease, transform 0.12s ease;
}
.kz-skip-pill:hover { transform: scale(1.04); }
.kz-player-root.controls-hidden .kz-skip-pill {
  bottom: 20px;
}

/* Controls Overlay */
.kz-controls {
  position: absolute;
  inset: 0;
  z-index: 16;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: linear-gradient(
    180deg,
    rgba(0,0,0,0.72) 0%,
    rgba(0,0,0,0.0) 28%,
    rgba(0,0,0,0.0) 64%,
    rgba(0,0,0,0.88) 100%
  );
  opacity: 1;
  transition: opacity 0.2s ease;
  pointer-events: none;
}
.kz-player-root.controls-hidden .kz-controls {
  opacity: 0;
}
.kz-controls-top,
.kz-controls-bottom {
  pointer-events: auto;
}
.kz-player-root.controls-hidden .kz-controls-top,
.kz-player-root.controls-hidden .kz-controls-bottom {
  pointer-events: none;
}

.kz-controls-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
}
.kz-title-meta {
  min-width: 0;
  flex: 1;
}
.kz-title-main {
  font-size: 13.5px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kz-title-sub {
  font-size: 11px;
  color: rgba(255,255,255,0.72);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kz-top-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.kz-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 999px;
  border: 0;
  background: transparent;
  color: #ffffff;
  cursor: pointer;
  transition: background-color 0.15s ease, transform 0.1s ease;
}
.kz-icon-btn:hover {
  background: rgba(255, 255, 255, 0.16);
}
.kz-icon-btn:active {
  transform: scale(0.92);
}
.kz-icon-btn.active {
  color: var(--kz-accent, #ffffff);
}
.kz-icon-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

/* Center play hint on pause */
.kz-center-play {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 60px;
  height: 60px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(12, 12, 16, 0.68);
  backdrop-filter: blur(18px);
  color: #fff;
  display: grid;
  place-items: center;
  cursor: pointer;
  pointer-events: auto;
  transition: transform 0.14s ease, opacity 0.18s ease;
}
.kz-center-play:hover {
  transform: translate(-50%, -50%) scale(1.07);
}
.kz-player-root.controls-hidden .kz-center-play {
  opacity: 0;
  pointer-events: none;
}

/* Bottom Progress & Row */
.kz-controls-bottom {
  padding: 0 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.kz-progress-wrap {
  position: relative;
  height: 18px;
  display: flex;
  align-items: center;
  cursor: pointer;
}
.kz-progress-track {
  position: relative;
  width: 100%;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  overflow: visible;
  transition: height 0.12s ease;
}
.kz-progress-wrap:hover .kz-progress-track,
.kz-progress-wrap.scrubbing .kz-progress-track {
  height: 6px;
}
.kz-progress-buffered {
  position: absolute;
  top: 0;
  left: 0;
  height: 100%;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.36);
  pointer-events: none;
}
.kz-progress-marker {
  position: absolute;
  top: 0;
  height: 100%;
  background: rgba(251, 191, 36, 0.85);
  border-radius: 999px;
  pointer-events: none;
}
.kz-progress-fill {
  position: absolute;
  top: 0;
  left: 0;
  height: 100%;
  border-radius: 999px;
  background: var(--kz-accent, #ffffff);
  pointer-events: none;
}
.kz-progress-thumb {
  position: absolute;
  top: 50%;
  width: 13px;
  height: 13px;
  border-radius: 999px;
  background: var(--kz-accent, #ffffff);
  transform: translate(-50%, -50%) scale(0);
  transition: transform 0.12s ease;
  pointer-events: none;
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.7);
}
.kz-progress-wrap:hover .kz-progress-thumb,
.kz-progress-wrap.scrubbing .kz-progress-thumb {
  transform: translate(-50%, -50%) scale(1);
}
.kz-progress-tooltip {
  position: absolute;
  bottom: 20px;
  transform: translateX(-50%);
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(12, 12, 16, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.15);
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  opacity: 0;
}
.kz-progress-wrap:hover .kz-progress-tooltip,
.kz-progress-wrap.scrubbing .kz-progress-tooltip {
  opacity: 1;
}

.kz-bottom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.kz-bottom-left,
.kz-bottom-right {
  display: flex;
  align-items: center;
  gap: 4px;
}

.kz-volume-group {
  display: flex;
  align-items: center;
  gap: 2px;
}
.kz-volume-slider {
  width: 0;
  opacity: 0;
  overflow: hidden;
  transition: width 0.18s ease, opacity 0.18s ease;
  accent-color: var(--kz-accent, #ffffff);
  cursor: pointer;
}
.kz-volume-group:hover .kz-volume-slider,
.kz-volume-group:focus-within .kz-volume-slider {
  width: 72px;
  opacity: 1;
  margin-right: 6px;
}

.kz-clock {
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: rgba(255, 255, 255, 0.9);
  padding: 0 6px;
}

/* Settings Popover inside Player */
.kz-settings-popover {
  position: absolute;
  right: 12px;
  bottom: 58px;
  z-index: 25;
  width: 286px;
  max-height: calc(100% - 76px);
  overflow-y: auto;
  border-radius: 16px;
  background: rgba(14, 14, 20, 0.92);
  border: 1px solid rgba(255, 255, 255, 0.16);
  backdrop-filter: blur(26px) saturate(1.4);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.7);
  padding: 8px;
  font-size: 12.5px;
}
.kz-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  margin-bottom: 4px;
  font-weight: 700;
}
.kz-settings-row {
  width: 100%;
  border: 0;
  background: transparent;
  color: #f4f4f5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  cursor: pointer;
  text-align: left;
  font-size: 12.5px;
  font-weight: 600;
}
.kz-settings-row:hover {
  background: rgba(255, 255, 255, 0.1);
}
.kz-settings-val {
  color: rgba(255, 255, 255, 0.65);
  font-weight: 600;
}
.kz-range-block {
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.kz-range-block input[type="range"] {
  width: 100%;
  accent-color: var(--kz-accent, #ffffff);
  cursor: pointer;
}

.kz-mini-btn {
  width: 26px;
  height: 26px;
  border-radius: 999px;
  border: 0;
  background: rgba(12, 12, 16, 0.78);
  color: #fff;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.kz-mini-btn:hover {
  background: rgba(255, 255, 255, 0.24);
}

/* Desktop Account Quick Popover & Modals */
.kz-account-backdrop {
  position: fixed;
  inset: 0;
  z-index: 95;
  background: transparent;
}
.kz-account-popover {
  position: fixed;
  z-index: 96;
  width: 264px;
  border-radius: 20px;
  background: color-mix(in oklab, var(--popover, #141414) 86%, transparent);
  border: 1px solid var(--tv-glass-stroke, rgba(255,255,255,0.16));
  backdrop-filter: blur(28px) saturate(1.4);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
  padding: 8px;
  color: var(--foreground, #eeeeee);
  transform-origin: top right;
  animation: kz-pop-in 0.16s cubic-bezier(0.22, 1, 0.36, 1);
}
.kz-account-popover.wide {
  width: 332px;
}
html[data-desktop-navigation="side"] .kz-account-popover {
  transform-origin: bottom left;
}
@keyframes kz-pop-in {
  from { opacity: 0; transform: translateY(-6px) scale(0.97); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

.kz-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0, 0, 0, 0.62);
  backdrop-filter: blur(10px);
}
.kz-modal-card {
  width: min(440px, 100%);
  max-height: 85vh;
  overflow-y: auto;
  border-radius: var(--tv-radius-dialog, 24px);
  background: color-mix(in oklab, var(--popover, #141414) 92%, transparent);
  border: 1px solid var(--tv-glass-stroke, rgba(255,255,255,0.16));
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
  padding: 22px;
  color: var(--foreground, #eeeeee);
}
`;
