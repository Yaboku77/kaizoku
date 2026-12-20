import { computeAccountPopoverPosition, type AnchorRectLike } from './playerUtils';

interface DesktopModalsApi {
  updateSettings: (patch: Record<string, any>) => Promise<any>;
  updateProfile: (opts: {
    displayName?: string;
    photoBase64?: string | null;
    removePhoto?: boolean;
  }) => Promise<any>;
  pickAvatarFile: () => Promise<string | null>;
  signOutAll: () => Promise<void>;
  dismissNotice: (kind: 'notification' | 'update', idOrTag: string) => Promise<void>;
  openExternal: (url: string) => Promise<boolean>;
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createDesktopModalsController(
  desktop: DesktopModalsApi,
  dispatchToWeb: (type: string, payload?: unknown) => void
) {
  let hostState: {
    firebaseUser: any;
    anilistUser: any;
    settings: Record<string, any>;
    appVersion: string;
  } = {
    firebaseUser: null,
    anilistUser: null,
    settings: {},
    appVersion: '1.5.1',
  };

  let accountOpen = false;
  let accountView: 'menu' | 'settings' | 'detail' = 'menu';
  let detailSection: 'appearance' | 'browsing' | 'watching' = 'appearance';
  let lastAccountTriggerEl: HTMLElement | null = null;

  const ACCOUNT_TRIGGER_SELECTOR =
    'button[aria-label="Account profile"], button[aria-label="Login"], button[aria-label="Account menu"]';

  const accountBackdrop = document.createElement('div');
  accountBackdrop.className = 'kz-account-backdrop';
  accountBackdrop.style.display = 'none';

  const accountPopover = document.createElement('div');
  accountPopover.className = 'kz-account-popover';
  accountPopover.style.display = 'none';

  document.body.appendChild(accountBackdrop);
  document.body.appendChild(accountPopover);

  document.addEventListener(
    'pointerdown',
    (e) => {
      const btn = (e.target as HTMLElement | null)?.closest(
        ACCOUNT_TRIGGER_SELECTOR
      ) as HTMLElement | null;
      if (btn) {
        lastAccountTriggerEl = btn;
      }
    },
    true
  );

  function findAccountAnchorRect(): AnchorRectLike | null {
    const candidates: HTMLElement[] = [];
    if (lastAccountTriggerEl && document.contains(lastAccountTriggerEl)) {
      candidates.push(lastAccountTriggerEl);
    }
    document.querySelectorAll<HTMLElement>(ACCOUNT_TRIGGER_SELECTOR).forEach((el) => {
      if (!candidates.includes(el)) candidates.push(el);
    });
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return {
          left: r.left,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          width: r.width,
          height: r.height,
        };
      }
    }
    return null;
  }

  function positionAccountPopover() {
    if (!accountOpen) return;
    const isSideNav =
      document.documentElement.getAttribute('data-desktop-navigation') === 'side';
    const pos = computeAccountPopoverPosition({
      anchorRect: findAccountAnchorRect(),
      popoverWidth: accountPopover.offsetWidth || (accountView === 'menu' ? 264 : 332),
      popoverHeight: accountPopover.offsetHeight || 230,
      winWidth: window.innerWidth,
      winHeight: window.innerHeight,
      isSideNav,
    });
    accountPopover.style.left = `${pos.left}px`;
    accountPopover.style.top = `${pos.top}px`;
    accountPopover.style.right = 'auto';
    accountPopover.style.bottom = 'auto';
  }

  const closeAccount = () => {
    accountOpen = false;
    accountView = 'menu';
    accountBackdrop.style.display = 'none';
    accountPopover.style.display = 'none';
  };

  window.addEventListener('resize', () => {
    if (accountOpen) positionAccountPopover();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && accountOpen) {
      closeAccount();
    }
  });

  accountBackdrop.addEventListener('click', closeAccount);

  function renderAccountPopover() {
    if (!accountOpen) {
      accountBackdrop.style.display = 'none';
      accountPopover.style.display = 'none';
      return;
    }
    accountBackdrop.style.display = 'block';
    accountPopover.style.display = 'block';
    accountPopover.classList.toggle('wide', accountView !== 'menu');

    const fb = hostState.firebaseUser;
    const al = hostState.anilistUser;
    const isSignedIn = Boolean(fb || al);
    const label = fb?.displayName || al?.name || fb?.email?.split('@')[0] || 'Account';
    const s = hostState.settings || {};

    if (accountView === 'menu') {
      accountPopover.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:2px;">
          <button type="button" class="kz-settings-row" data-nav="/profile"><span>Profile</span></button>
          <button type="button" class="kz-settings-row" data-nav="/history"><span>History</span></button>
          <button type="button" class="kz-settings-row" data-view="settings"><span>Quick Settings</span><span class="kz-settings-val">›</span></button>
          <button type="button" class="kz-settings-row" data-full-settings="appearance"><span>All Settings</span><span class="kz-settings-val">›</span></button>
          <div style="height:1px;background:rgba(255,255,255,0.1);margin:4px 6px;"></div>
          ${
            isSignedIn
              ? `<button type="button" class="kz-settings-row" style="color:#f87171" data-act="signout"><span>Sign out (${escapeHtml(label)})</span></button>`
              : `<button type="button" class="kz-settings-row" data-act="signin"><span>Sign in / Connect AniList</span></button>`
          }
        </div>
      `;
    } else if (accountView === 'settings') {
      accountPopover.innerHTML = `
        <div class="kz-settings-head">
          <button type="button" class="kz-mini-btn" data-view="menu">‹</button>
          <span>Quick Settings</span>
          <span style="font-size:11px;opacity:0.6">v${escapeHtml(hostState.appVersion)}</span>
        </div>
        <button type="button" class="kz-settings-row" data-detail="appearance"><span>Appearance &amp; Glass</span><span class="kz-settings-val">›</span></button>
        <button type="button" class="kz-settings-row" data-detail="browsing"><span>Browsing &amp; Spoilers</span><span class="kz-settings-val">›</span></button>
        <button type="button" class="kz-settings-row" data-detail="watching"><span>Playback &amp; Audio</span><span class="kz-settings-val">›</span></button>
        <button type="button" class="kz-settings-row" data-full-settings="appearance" style="justify-content:center;background:rgba(255,255,255,0.1);margin-top:4px;">Open full settings modal</button>
      `;
    } else {
      let body = '';
      if (detailSection === 'appearance') {
        const themes = ['black', 'dark', 'light', 'system'];
        body = `
          <div style="padding:6px 8px;">
            <div style="font-size:11px;opacity:0.7;margin-bottom:6px;">Theme</div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:4px;">
              ${themes
                .map(
                  (t) =>
                    `<button type="button" data-patch-key="theme" data-patch-val="${t}" style="border:0;border-radius:8px;padding:6px 4px;font-size:11px;font-weight:700;text-transform:capitalize;cursor:pointer;background:${
                      s.theme === t ? '#ffffff' : 'rgba(255,255,255,0.12)'
                    };color:${s.theme === t ? '#080808' : '#eeeeee'}">${t}</button>`
                )
                .join('')}
            </div>
          </div>
          <button type="button" class="kz-settings-row" data-toggle-key="fullGlass"><span>Full Glass</span><span class="kz-settings-val">${s.fullGlass ? 'ON' : 'OFF'}</span></button>
          <button type="button" class="kz-settings-row" data-toggle-key="artworkBackdrop"><span>Artwork Backdrop</span><span class="kz-settings-val">${s.artworkBackdrop !== false ? 'ON' : 'OFF'}</span></button>
        `;
      } else if (detailSection === 'browsing') {
        const langs = ['english', 'romaji', 'native'];
        body = `
          <div style="padding:6px 8px;">
            <div style="font-size:11px;opacity:0.7;margin-bottom:6px;">Title Language</div>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px;">
              ${langs
                .map(
                  (l) =>
                    `<button type="button" data-patch-key="titleLanguage" data-patch-val="${l}" style="border:0;border-radius:8px;padding:6px 4px;font-size:11px;font-weight:700;text-transform:capitalize;cursor:pointer;background:${
                      s.titleLanguage === l ? '#ffffff' : 'rgba(255,255,255,0.12)'
                    };color:${s.titleLanguage === l ? '#080808' : '#eeeeee'}">${l}</button>`
                )
                .join('')}
            </div>
          </div>
          <button type="button" class="kz-settings-row" data-toggle-key="spoilerProtection"><span>Spoiler Protection</span><span class="kz-settings-val">${s.spoilerProtection ? 'ON' : 'OFF'}</span></button>
        `;
      } else {
        body = `
          <button type="button" class="kz-settings-row" data-toggle-key="autoSkipIntroOutro"><span>Auto-skip Intro / Outro</span><span class="kz-settings-val">${s.autoSkipIntroOutro ? 'ON' : 'OFF'}</span></button>
          <button type="button" class="kz-settings-row" data-toggle-key="autoplayNext"><span>Autoplay Next Episode</span><span class="kz-settings-val">${s.autoplayNext !== false ? 'ON' : 'OFF'}</span></button>
          <button type="button" class="kz-settings-row" data-toggle-key="ambientMode"><span>Ambient Mode</span><span class="kz-settings-val">${s.ambientMode ? 'ON' : 'OFF'}</span></button>
        `;
      }
      accountPopover.innerHTML = `
        <div class="kz-settings-head">
          <button type="button" class="kz-mini-btn" data-view="settings">‹</button>
          <span style="text-transform:capitalize">${detailSection}</span>
          <button type="button" class="kz-mini-btn" data-act="close">×</button>
        </div>
        ${body}
      `;
    }
    positionAccountPopover();
  }

  accountPopover.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement)?.closest('button') as HTMLElement | null;
    if (!btn) return;
    if (btn.dataset.nav) {
      closeAccount();
      dispatchToWeb('HEADER_OPEN_ROUTE', btn.dataset.nav);
    } else if (btn.dataset.fullSettings) {
      closeAccount();
      dispatchToWeb('HEADER_OPEN_SETTINGS', btn.dataset.fullSettings);
    } else if (btn.dataset.view) {
      accountView = btn.dataset.view as any;
      renderAccountPopover();
    } else if (btn.dataset.detail) {
      detailSection = btn.dataset.detail as any;
      accountView = 'detail';
      renderAccountPopover();
    } else if (btn.dataset.act === 'signin') {
      closeAccount();
      dispatchToWeb('HEADER_OPEN_AUTH', 'signin');
    } else if (btn.dataset.act === 'signout') {
      closeAccount();
      void desktop.signOutAll();
    } else if (btn.dataset.act === 'close') {
      closeAccount();
    } else if (btn.dataset.patchKey && btn.dataset.patchVal !== undefined) {
      const patch = { [btn.dataset.patchKey]: btn.dataset.patchVal };
      hostState.settings = { ...hostState.settings, ...patch };
      void desktop.updateSettings(patch);
      renderAccountPopover();
    } else if (btn.dataset.toggleKey) {
      const key = btn.dataset.toggleKey;
      const patch = { [key]: !hostState.settings[key] };
      hostState.settings = { ...hostState.settings, ...patch };
      void desktop.updateSettings(patch);
      renderAccountPopover();
    }
  });

  function showEditProfileModal(fbUser: any) {
    const backdrop = document.createElement('div');
    backdrop.className = 'kz-modal-backdrop';
    let pickedBase64: string | null = null;
    let removePhoto = false;
    let previewUrl = fbUser?.photoURL || '';

    const render = () => {
      const initial = escapeHtml((fbUser?.displayName || fbUser?.email || 'K')[0].toUpperCase());
      backdrop.innerHTML = `
        <div class="kz-modal-card" role="dialog" aria-modal="true" aria-label="Edit Profile">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
            <h2 style="font-size:18px;font-weight:800;margin:0;">Edit Profile</h2>
            <button type="button" class="kz-mini-btn" data-close="1">×</button>
          </div>
          <div style="display:flex;flex-direction:column;align-items:center;gap:12px;margin-bottom:18px;">
            <div style="width:92px;height:92px;border-radius:999px;overflow:hidden;border:2px solid rgba(255,255,255,0.2);background:#1e1b4b;display:grid;place-items:center;font-size:32px;font-weight:800;">
              ${
                previewUrl && !removePhoto
                  ? `<img src="${escapeHtml(previewUrl)}" style="width:100%;height:100%;object-fit:cover;" alt="" />`
                  : initial
              }
            </div>
            <div style="display:flex;gap:8px;">
              <button type="button" data-pick="1" style="border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.08);color:#fff;border-radius:999px;padding:7px 14px;font-size:12px;font-weight:600;cursor:pointer;">Choose Photo</button>
              ${
                previewUrl && !removePhoto
                  ? `<button type="button" data-remove="1" style="border:1px solid rgba(239,68,68,0.4);background:rgba(239,68,68,0.12);color:#f87171;border-radius:999px;padding:7px 14px;font-size:12px;font-weight:600;cursor:pointer;">Remove</button>`
                  : ''
              }
            </div>
          </div>
          <label style="display:block;font-size:11px;font-weight:700;opacity:0.7;text-transform:uppercase;margin-bottom:6px;">Display Name</label>
          <input type="text" id="kz-ep-name" value="${escapeHtml(fbUser?.displayName || '')}" maxlength="32" style="width:100%;height:42px;border-radius:12px;border:1px solid rgba(255,255,255,0.14);background:rgba(255,255,255,0.06);color:#fff;padding:0 12px;font-size:14px;outline:none;margin-bottom:14px;" />
          <div id="kz-ep-err" style="color:#f87171;font-size:12px;min-height:16px;margin-bottom:10px;"></div>
          <button type="button" data-save="1" style="width:100%;height:42px;border:0;border-radius:999px;background:#fff;color:#080808;font-size:14px;font-weight:700;cursor:pointer;">Save Changes</button>
        </div>
      `;
    };
    render();
    document.body.appendChild(backdrop);

    backdrop.addEventListener('click', async (e) => {
      if (e.target === backdrop || (e.target as HTMLElement)?.closest('[data-close]')) {
        backdrop.remove();
        return;
      }
      if ((e.target as HTMLElement)?.closest('[data-pick]')) {
        const b64 = await desktop.pickAvatarFile();
        if (b64) {
          pickedBase64 = b64;
          removePhoto = false;
          previewUrl = `data:image/jpeg;base64,${b64}`;
          render();
        }
        return;
      }
      if ((e.target as HTMLElement)?.closest('[data-remove]')) {
        pickedBase64 = null;
        removePhoto = true;
        previewUrl = '';
        render();
        return;
      }
      const saveBtn = (e.target as HTMLElement)?.closest('[data-save]') as HTMLButtonElement | null;
      if (saveBtn) {
        const nameInput = backdrop.querySelector('#kz-ep-name') as HTMLInputElement | null;
        const errEl = backdrop.querySelector('#kz-ep-err') as HTMLElement | null;
        const name = String(nameInput?.value || '').trim();
        if (!name) {
          if (errEl) errEl.textContent = 'Display name cannot be empty.';
          return;
        }
        saveBtn.disabled = true;
        saveBtn.textContent = pickedBase64 ? 'Uploading & Saving...' : 'Saving...';
        try {
          await desktop.updateProfile({
            displayName: name,
            photoBase64: pickedBase64,
            removePhoto,
          });
          backdrop.remove();
        } catch (err: any) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Save Changes';
          if (errEl) errEl.textContent = err?.message || 'Failed to update profile';
        }
      }
    });
  }

  function showNoticeModal(opts: {
    kind: 'notification' | 'update';
    idOrTag: string;
    title: string;
    message: string;
    actionLabel?: string;
    actionUrl?: string;
    dismissLabel: string;
  }) {
    const backdrop = document.createElement('div');
    backdrop.className = 'kz-modal-backdrop';
    backdrop.innerHTML = `
      <div class="kz-modal-card" role="dialog" aria-modal="true">
        <h2 style="font-size:18px;font-weight:800;margin:0 0 8px;">${escapeHtml(opts.title)}</h2>
        <p style="font-size:13px;line-height:1.55;opacity:0.86;white-space:pre-wrap;margin:0 0 18px;">${escapeHtml(opts.message)}</p>
        <div style="display:flex;gap:10px;justify-content:flex-end;">
          <button type="button" data-dismiss="1" style="border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.08);color:#fff;border-radius:999px;padding:8px 16px;font-size:12.5px;font-weight:600;cursor:pointer;">${escapeHtml(opts.dismissLabel)}</button>
          ${
            opts.actionUrl && opts.actionLabel
              ? `<button type="button" data-action="1" style="border:0;background:#fff;color:#080808;border-radius:999px;padding:8px 16px;font-size:12.5px;font-weight:700;cursor:pointer;">${escapeHtml(opts.actionLabel)}</button>`
              : ''
          }
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const dismiss = () => {
      if (opts.idOrTag) void desktop.dismissNotice(opts.kind, opts.idOrTag);
      backdrop.remove();
    };

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop || (e.target as HTMLElement)?.closest('[data-dismiss]')) {
        dismiss();
      } else if ((e.target as HTMLElement)?.closest('[data-action]') && opts.actionUrl) {
        void desktop.openExternal(opts.actionUrl);
        dismiss();
      }
    });
  }

  return {
    onHostState(next: any) {
      hostState = {
        ...hostState,
        ...next,
      };
      if (accountOpen) renderAccountPopover();
    },
    onDesktopEvent(msg: { type: string; payload?: any }) {
      const p = msg.payload || {};
      switch (msg.type) {
        case 'DESKTOP_ACCOUNT_MENU': {
          if (p.action === 'open') accountOpen = true;
          else if (p.action === 'close') accountOpen = false;
          else accountOpen = !accountOpen;
          if (!accountOpen) accountView = 'menu';
          renderAccountPopover();
          break;
        }
        case 'DESKTOP_OPEN_EDIT_PROFILE': {
          showEditProfileModal(p.firebaseUser || hostState.firebaseUser);
          break;
        }
        case 'DESKTOP_GLOBAL_NOTIFICATION': {
          showNoticeModal({
            kind: 'notification',
            idOrTag: p.showOnce && p.id ? String(p.id) : '',
            title: p.title || 'Announcement',
            message: p.message || '',
            actionLabel: p.buttonText || 'Open',
            actionUrl: p.link || undefined,
            dismissLabel: p.link ? 'Dismiss' : 'Got it',
          });
          break;
        }
        case 'DESKTOP_APP_UPDATE': {
          showNoticeModal({
            kind: 'update',
            idOrTag: String(p.tag_name || ''),
            title: `Kaizoku ${p.tag_name || ''} Available`,
            message: `Current version: v${p.currentVersion || hostState.appVersion}\n\n${String(
              p.body || 'A new release is available on GitHub.'
            ).slice(0, 800)}`,
            actionLabel: 'View Release',
            actionUrl: p.html_url || undefined,
            dismissLabel: 'Later',
          });
          break;
        }
      }
    },
  };
}
