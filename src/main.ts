import './style.css';
import type { Manifest } from './types';
import { resolveStory } from './types';
import { assetUrl, prefersReducedMotion } from './asset';
import { AmbientAudio } from './audio';
import { FrostReveal } from './scenes/FrostReveal';
import { Snowglobe, type SnowMode } from './scenes/Snowglobe';
import { TreeMosaic } from './scenes/TreeMosaic';
import { DepthViewerModal } from './scenes/DepthViewerModal';

type ViewName = 'globe' | 'tree';

const VISITED_KEY = 'xmas-gift:visited';

function $<T extends HTMLElement>(sel: string): T {
  const el = document.querySelector(sel);
  if (!el) throw new Error(`Thiếu phần tử ${sel}`);
  return el as T;
}

function setText(sel: string, text: string): void {
  const el = document.querySelector(sel);
  if (el) el.textContent = text;
}

function trapFocusIn(container: HTMLElement, e: KeyboardEvent): void {
  const items = [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
    (el) => !el.hidden && el.getClientRects().length > 0,
  );
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (e.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (!active || active === last || !container.contains(active)) {
    e.preventDefault();
    first.focus();
  }
}

const CARD_MARKUP = `
  <div class="card-overlay" id="card-overlay" aria-hidden="true">
    <article class="greeting-card" id="greeting-card" role="dialog" aria-modal="true" aria-labelledby="card-title" tabindex="-1">
      <button class="card-close" id="card-close" type="button" aria-label="Đóng thiệp" title="Đóng (Esc)">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      <p class="card-eyebrow" id="card-eyebrow">Thiệp chúc Giáng Sinh</p>
      <div class="card-triptych" aria-hidden="true">
        <figure class="card-print card-print-a"><img alt="" /></figure>
        <figure class="card-print card-print-b"><img alt="" /></figure>
        <figure class="card-print card-print-c"><img alt="" /></figure>
      </div>
      <h2 class="card-title" id="card-title">Gửi <em id="card-recipient">bạn</em>,</h2>
      <p class="card-greeting" id="card-greeting"></p>
      <p class="card-closing" id="card-closing"></p>
      <div class="card-sign">
        <span class="card-sign-rule" aria-hidden="true"></span>
        <p id="card-signature"></p>
      </div>
      <p class="card-stats" id="card-stats"></p>
      <div class="card-actions">
        <button id="card-globe-btn" class="btn btn-primary" type="button">Về quả cầu kỷ niệm</button>
        <button id="card-replay-btn" class="btn btn-quiet" type="button">Xem lại từ đầu</button>
      </div>
    </article>
  </div>`;

async function boot(): Promise<void> {
  const manifestUrl = new URL('assets/manifest.json', document.baseURI).href;

  let manifest: Manifest;
  try {
    const res = await fetch(manifestUrl, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    manifest = (await res.json()) as Manifest;
  } catch (err) {
    document.body.innerHTML =
      '<div class="fatal">Không tải được dữ liệu ảnh.<br><small>Hãy chạy <code>python scripts/preprocess.py</code> rồi thử lại.</small></div>';
    console.error(err);
    return;
  }

  if (!manifest.photos || manifest.photos.length === 0) {
    document.body.innerHTML =
      '<div class="fatal">Chưa có ảnh nào trong manifest.<br><small>Hãy bỏ ảnh vào <code>raw_photos/</code> rồi chạy lại <code>python scripts/preprocess.py</code>.</small></div>';
    return;
  }

  const story = resolveStory(manifest);
  const total = manifest.photos.length;
  const mainRoot = $<HTMLDivElement>('#main-root');
  const globeView = $<HTMLElement>('#globe-view');
  const treeView = $<HTMLElement>('#tree-view');

  // Chiều cao topbar (đổi theo breakpoint) → CSS căn màn cây thông tràn viền vừa đúng 1 màn hình.
  const topbarEl = document.querySelector<HTMLElement>('.topbar');
  if (topbarEl) {
    const syncTopbarH = (): void => {
      document.documentElement.style.setProperty('--topbar-h', `${topbarEl.offsetHeight}px`);
    };
    syncTopbarH();
    new ResizeObserver(syncTopbarH).observe(topbarEl);
  }

  // ---------- Nội dung kịch bản (lấy từ manifest.story, có thể sửa trong manifest.json) ----------
  document.title = `${manifest.title} · ${manifest.recipientName}`;
  setText('#frost-eyebrow', `Thiệp mời Giáng Sinh · ${story.year}`);
  setText('#frost-title', story.frostTitle);
  setText('#frost-sub', story.frostSub);
  setText('#frost-name', manifest.recipientName);
  setText('#topbar-recipient', `Gửi ${manifest.recipientName}`);
  setText('#globe-title', story.globeTitle);
  setText('#globe-lead', story.globeLead);
  setText('#tree-title', story.treeTitle);
  setText('#tree-lead', story.treeLead);
  setText('#photo-count', String(total));

  // ---------- Tiến độ đã xem (sessionStorage theo tab, tự lọc theo ảnh còn tồn tại) ----------
  const validIds = new Set(manifest.photos.map((p) => p.id));
  const loadVisited = (): Set<string> => {
    try {
      const raw = sessionStorage.getItem(VISITED_KEY);
      if (raw) {
        const arr = JSON.parse(raw) as unknown;
        if (Array.isArray(arr)) {
          return new Set(arr.filter((x): x is string => typeof x === 'string' && validIds.has(x)));
        }
      }
    } catch {
      /* bỏ qua */
    }
    return new Set();
  };
  const visited = loadVisited();
  const persistVisited = (): void => {
    try {
      sessionStorage.setItem(VISITED_KEY, JSON.stringify([...visited]));
    } catch {
      /* bỏ qua */
    }
  };

  const visitedCountEl = $<HTMLSpanElement>('#visited-count');
  const progressChip = $<HTMLSpanElement>('.progress-chip');

  // ---------- Web Audio: nhạc nền + hiệu ứng chuông ----------
  const bgm = $<HTMLAudioElement>('#bgm');
  const soundBtn = $<HTMLButtonElement>('#sound-btn');
  const audio = new AmbientAudio(
    bgm,
    manifest.audio ? manifest.audio : null,
    (enabled) => {
      soundBtn.classList.toggle('is-on', enabled);
      soundBtn.setAttribute('aria-pressed', String(enabled));
      soundBtn.setAttribute('aria-label', enabled ? 'Tắt âm thanh' : 'Bật âm thanh');
      soundBtn.title = enabled ? 'Tắt âm thanh' : 'Bật âm thanh';
    },
    document.baseURI,
  );
  let userMuted = false;
  soundBtn.addEventListener('click', () => {
    void audio.toggle().then(() => {
      const on = soundBtn.getAttribute('aria-pressed') === 'true';
      userMuted = !on;
      if (on) audio.sfx('tick');
    });
  });
  // Nhạc Giáng Sinh tự phát sau tương tác đầu tiên, trừ khi người xem đã chủ động tắt loa.
  const unlockAudio = (e: Event): void => {
    if (userMuted) return;
    if (soundBtn.getAttribute('aria-pressed') === 'true') return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest('#sound-btn')) return;
    void audio.toggle();
  };
  window.addEventListener('pointerdown', unlockAudio, { capture: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { capture: true });

  // ---------- Toast thông báo nhỏ ----------
  const toast = $<HTMLDivElement>('#toast');
  const toastMsg = $<HTMLSpanElement>('#toast-msg');
  const toastAction = $<HTMLButtonElement>('#toast-action');
  let toastActionFn: (() => void) | null = null;
  let toastTimer = 0;
  const hideToast = (): void => {
    window.clearTimeout(toastTimer);
    toast.classList.remove('is-visible');
    toastActionFn = null;
  };
  const showToast = (msg: string, actionLabel: string, action: () => void, ms = 15000): void => {
    window.clearTimeout(toastTimer);
    toastMsg.textContent = msg;
    toastAction.textContent = actionLabel;
    toastActionFn = action;
    toast.classList.add('is-visible');
    toastTimer = window.setTimeout(() => hideToast(), ms);
  };
  toastAction.addEventListener('click', () => {
    const fn = toastActionFn;
    hideToast();
    fn?.();
  });

  // ---------- State ----------
  let currentView: ViewName = 'globe';
  let modalOpen = false;
  let cardOpen = false;
  let completeNotified = total > 0 && visited.size >= total;

  // ---------- Scenes ----------
  let modal: DepthViewerModal;
  const openPhoto = (id: string): void => modal.open(id);

  const globe = new Snowglobe({
    stage: $<HTMLDivElement>('#globe-stage'),
    manifest,
    onOpenPhoto: openPhoto,
  });

  const tree = new TreeMosaic({
    stage: $<HTMLDivElement>('#tree-stage'),
    manifest,
    tip: $<HTMLDivElement>('#tree-tip'),
    header: $<HTMLElement>('.tree-head'),
    onOpenPhoto: openPhoto,
  });

  // ---------- Card refs ----------
  const cardRoot = $<HTMLDivElement>('#card-root');
  cardRoot.innerHTML = CARD_MARKUP;
  const cardOverlay = $<HTMLDivElement>('#card-overlay');
  const cardEl = $<HTMLElement>('#greeting-card');
  const cardCloseBtn = $<HTMLButtonElement>('#card-close');
  const cardGlobeBtn = $<HTMLButtonElement>('#card-globe-btn');
  const cardReplayBtn = $<HTMLButtonElement>('#card-replay-btn');

  const printImgs = [...cardEl.querySelectorAll<HTMLImageElement>('.card-print img')];
  const picks =
    manifest.photos.length >= 3
      ? [manifest.photos[0], manifest.photos[Math.floor(manifest.photos.length / 2)], manifest.photos[manifest.photos.length - 1]]
      : manifest.photos;
  printImgs.forEach((img, i) => {
    const figure = img.closest('figure');
    const photo = picks[i];
    if (!photo) {
      if (figure) figure.hidden = true;
      return;
    }
    img.src = assetUrl(photo.thumb);
    img.alt = '';
  });

  const updateCardText = (): void => {
    setText('#card-eyebrow', `Thiệp chúc Giáng Sinh · ${story.year}`);
    setText('#card-recipient', manifest.recipientName);
    setText('#card-greeting', manifest.greeting);
    setText('#card-closing', story.cardClosing);
    setText('#card-signature', story.signature);
    const stat =
      visited.size >= total
        ? `Đã mở trọn vẹn ${visited.size}/${total} khoảnh khắc`
        : `Đã mở ${visited.size}/${total} khoảnh khắc`;
    setText('#card-stats', `${stat} · ${manifest.mosaic.cells.length} ô ảnh trên cây thông`);
  };

  // ---------- Progress ----------
  const notifyComplete = (): void => {
    if (completeNotified || total === 0 || visited.size < total) return;
    completeNotified = true;
    audio.sfx('complete');
    showToast(`Bạn đã mở hết ${total} khoảnh khắc!`, 'Mở thiệp chúc', () => openCard(), 16000);
  };

  const updateVisited = (): void => {
    visitedCountEl.textContent = String(visited.size);
    const p = total ? visited.size / total : 0;
    progressChip.style.setProperty('--p', p.toFixed(4));
    progressChip.classList.toggle('is-complete', total > 0 && visited.size >= total);
    globe.setVisited(visited);
    tree.setVisited(visited);
    if (!modalOpen) notifyComplete();
  };

  const markVisited = (id: string): void => {
    if (visited.has(id)) return;
    visited.add(id);
    persistVisited();
    updateVisited();
  };

  // ---------- Scene activity / view switching ----------
  const syncSceneActivity = (): void => {
    if (modalOpen || cardOpen) {
      globe.setActive(false);
      tree.setActive(false);
      return;
    }
    if (currentView === 'globe') {
      tree.setActive(false);
      globe.setActive(true);
    } else {
      globe.setActive(false);
      tree.setActive(true);
    }
  };

  const navGlobe = $<HTMLButtonElement>('#nav-globe');
  const navTree = $<HTMLButtonElement>('#nav-tree');

  const showView = (view: ViewName): void => {
    currentView = view;
    const isTree = view === 'tree';
    globeView.classList.toggle('active', !isTree);
    treeView.classList.toggle('active', isTree);
    globeView.setAttribute('aria-hidden', String(isTree));
    treeView.setAttribute('aria-hidden', String(!isTree));
    navGlobe.classList.toggle('is-active', !isTree);
    navTree.classList.toggle('is-active', isTree);
    mainRoot.classList.toggle('tree-mode', isTree);
    hideToast();

    if (isTree) {
      // Đợi layout cập nhật rồi mới fit lại cây
      window.requestAnimationFrame(() => {
        if (currentView !== 'tree' || modalOpen || cardOpen) return;
        tree.resetView(false);
        tree.setVisited(visited);
        syncSceneActivity();
      });
    } else {
      syncSceneActivity();
    }
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  };

  // ---------- Greeting card ----------
  let lastCardTrigger: HTMLElement | null = null;
  const openCard = (): void => {
    if (cardOpen) return;
    cardOpen = true;
    lastCardTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    updateCardText();
    cardOverlay.classList.add('open');
    cardOverlay.setAttribute('aria-hidden', 'false');
    document.body.classList.add('card-open');
    hideToast();
    syncSceneActivity();
    audio.sfx('tick');
    window.setTimeout(() => cardCloseBtn.focus({ preventScroll: true }), 60);
  };

  const closeCard = (restoreFocus = true): void => {
    if (!cardOpen) return;
    cardOpen = false;
    cardOverlay.classList.remove('open');
    cardOverlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('card-open');
    if (restoreFocus) lastCardTrigger?.focus({ preventScroll: true });
    syncSceneActivity();
  };

  // ---------- Modal ----------
  modal = new DepthViewerModal($<HTMLDivElement>('#modal-root'), manifest, {
    onView: markVisited,
    onOpen: () => {
      modalOpen = true;
      syncSceneActivity();
      audio.sfx('open');
    },
    onClose: () => {
      modalOpen = false;
      syncSceneActivity();
      notifyComplete();
    },
  });

  // ---------- Bind UI ----------
  updateVisited();
  globe.setActive(false);
  tree.setActive(false);
  globeView.setAttribute('aria-hidden', 'true');
  treeView.setAttribute('aria-hidden', 'true');

  $<HTMLButtonElement>('#brand-home').addEventListener('click', () => {
    closeCard(false);
    showView('globe');
  });
  navGlobe.addEventListener('click', () => {
    closeCard(false);
    showView('globe');
  });
  navTree.addEventListener('click', () => {
    closeCard(false);
    showView('tree');
  });
  $<HTMLButtonElement>('#nav-card').addEventListener('click', () => openCard());
  $<HTMLButtonElement>('#to-tree-btn').addEventListener('click', () => showView('tree'));
  $<HTMLButtonElement>('#card-btn').addEventListener('click', () => openCard());

  $<HTMLButtonElement>('#shake-btn').addEventListener('click', () => {
    globe.shake();
    audio.sfx('shake');
  });

  $<HTMLButtonElement>('#random-btn').addEventListener('click', () => {
    const unseen = manifest.photos.filter((p) => !visited.has(p.id));
    const pool = unseen.length ? unseen : manifest.photos;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick) modal.open(pick.id);
  });

  const snowBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-snow]')];
  const applySnowMode = (mode: SnowMode, activeBtn: HTMLButtonElement | null): void => {
    globe.setSnowMode(mode);
    for (const b of snowBtns) {
      const on = b === activeBtn || b.dataset.snow === mode;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  snowBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = (btn.dataset.snow ?? 'normal') as SnowMode;
      applySnowMode(mode, btn);
      audio.sfx('tick');
    });
  });
  // đồng bộ aria-pressed ban đầu
  applySnowMode('normal', null);

  $<HTMLButtonElement>('#tree-reset-btn').addEventListener('click', () => {
    tree.resetView(true);
    audio.sfx('tick');
  });
  $<HTMLButtonElement>('#tree-zoom-in').addEventListener('click', () => tree.zoomBy(1.35));
  $<HTMLButtonElement>('#tree-zoom-out').addEventListener('click', () => tree.zoomBy(0.74));

  const unseenBtn = $<HTMLButtonElement>('#unseen-btn');
  const unseenLabel = unseenBtn.textContent ?? 'Khám phá ảnh chưa xem';
  let seeking = false;
  unseenBtn.addEventListener('click', () => {
    if (seeking) return;
    if (visited.size >= total) {
      openCard();
      return;
    }
    seeking = true;
    unseenBtn.disabled = true;
    unseenBtn.classList.add('is-busy');
    unseenBtn.textContent = 'Đang tìm khoảnh khắc…';
    void tree
      .focusNextUnseen(new Set(visited))
      .then((id) => {
        if (!id) return undefined;
        return new Promise<void>((resolve) => {
          window.setTimeout(() => {
            modal.open(id);
            resolve();
          }, 180);
        });
      })
      .finally(() => {
        seeking = false;
        unseenBtn.disabled = false;
        unseenBtn.classList.remove('is-busy');
        unseenBtn.textContent = unseenLabel;
      });
  });

  cardCloseBtn.addEventListener('click', () => closeCard());
  cardGlobeBtn.addEventListener('click', () => {
    closeCard(false);
    showView('globe');
  });
  cardReplayBtn.addEventListener('click', () => {
    try {
      sessionStorage.removeItem(VISITED_KEY);
    } catch {
      /* bỏ qua */
    }
    window.location.reload();
  });
  cardOverlay.addEventListener('pointerdown', (e) => {
    if (e.target === cardOverlay) closeCard();
  });

  // ---------- Phím tắt toàn trang (khi không mở modal) ----------
  window.addEventListener('keydown', (e) => {
    if (document.body.classList.contains('modal-open')) return;
    if (cardOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeCard();
      } else if (e.key === 'Tab') {
        trapFocusIn(cardEl, e);
      }
      return;
    }
    if (mainRoot.classList.contains('hidden-start')) return;
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'g' || e.key === 'G') {
      showView('globe');
    } else if (e.key === 't' || e.key === 'T') {
      showView('tree');
    } else if (e.key === 'c' || e.key === 'C') {
      openCard();
    } else if (e.code === 'Space' && currentView === 'globe') {
      const onControl = target?.closest('button, a, [role="button"]');
      if (!onControl) {
        e.preventDefault();
        globe.shake();
        audio.sfx('shake');
      }
    }
  });

  // ---------- Màn 1: Frost Reveal ----------
  document.body.classList.add('frost-open');
  const frostRoot = $<HTMLDivElement>('#frost-root');
  const progressBar = $<HTMLElement>('#frost-progress-bar');
  const progressLabel = $<HTMLElement>('#frost-progress-label');
  let frost: FrostReveal;
  frost = new FrostReveal({
    root: frostRoot,
    canvas: $<HTMLCanvasElement>('#frost-canvas'),
    fxCanvas: $<HTMLCanvasElement>('#frost-fx'),
    skipBtn: $<HTMLButtonElement>('#frost-skip'),
    onFirstInteraction: () => undefined,
    onProgress: (ratio) => {
      const shown = Math.min(1, ratio / 0.65);
      progressBar.style.width = `${Math.round(shown * 100)}%`;
      if (shown >= 1) progressLabel.textContent = 'Đang mở quà…';
      else if (shown >= 0.72) progressLabel.textContent = 'Sắp mở được rồi…';
      else progressLabel.textContent = 'Lau lớp sương để mở quà';
    },
    onComplete: () => {
      document.body.classList.remove('frost-open');
      mainRoot.classList.remove('hidden-start');
      showView('globe');
      window.setTimeout(() => {
        frost.destroy();
        frostRoot.remove();
        // Preload Three.js sau khi người dùng đã vào màn chính
        const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
        if (ric) ric(() => modal.preload());
        else modal.preload();
      }, 1150);
    },
  });
}

void boot();
