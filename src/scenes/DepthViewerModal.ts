import type * as THREE from 'three';
import type { Manifest, Photo } from '../types';
import { assetUrl, clamp, prefersReducedMotion } from '../asset';

export interface DepthViewerOptions {
  onView?: (photoId: string) => void;
  /** Gọi ngay sau khi modal mở (dùng để tạm dừng scene phía sau). */
  onOpen?: (photoId: string) => void;
  /** Gọi sau khi modal đóng hẳn. */
  onClose?: () => void;
}

interface TexEntry {
  full: THREE.Texture;
  depth: THREE.Texture;
  aspect: number;
}

interface Particle {
  x: number;
  y: number;
  depth: number;
  speed: number;
  swayAmp: number;
  swayFreq: number;
  phase: number;
}

const SLIDE_MS = 4600;

const VERT_IMAGE = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG_IMAGE = /* glsl */ `
  precision highp float;
  uniform sampler2D uTexture;
  uniform sampler2D uDepthMap;
  uniform vec2 uMouse;
  uniform float uStrength;
  uniform float uZoom;
  varying vec2 vUv;
  void main() {
    // uZoom > 1 để chừa biên cho parallax, ảnh không bị cắt mất nội dung
    vec2 uv = (vUv - 0.5) * uZoom + 0.5;
    vec2 baseUv = clamp(uv, 0.002, 0.998);
    float depth = texture2D(uDepthMap, baseUv).r; // 1 = gần, 0 = xa
    vec2 parallax = uMouse * uStrength * (depth - 0.42);
    vec2 suv = clamp(uv + parallax, 0.002, 0.998);
    vec3 col = texture2D(uTexture, suv).rgb;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const VERT_SNOW = /* glsl */ `
  attribute float aDepth;
  attribute float aSize;
  uniform sampler2D uDepthMap;
  uniform vec2 uMeshScale;
  uniform float uZoom;
  uniform float uPixelRatio;
  varying float vDepth;
  varying float vAlpha;
  void main() {
    vec2 baseUv = (position.xy / max(uMeshScale, vec2(0.0001))) * 0.5 + 0.5;
    vec2 imageUv = (baseUv - 0.5) * uZoom + 0.5;
    float sceneD = 0.0;
    if (imageUv.x >= 0.0 && imageUv.x <= 1.0 && imageUv.y >= 0.0 && imageUv.y <= 1.0) {
      sceneD = texture2D(uDepthMap, imageUv).r;
    }
    // Hạt chỉ hiện khi nằm trước bề mặt ảnh tại pixel đó; hạt nằm sau chủ thể bị che khuất
    float visible = step(sceneD - 0.035, aDepth);
    vDepth = aDepth;
    vAlpha = visible * mix(0.16, 0.55, aDepth);
    if (visible < 0.5) {
      gl_PointSize = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    } else {
      gl_PointSize = mix(2.5, 17.0, aDepth) * aSize * uPixelRatio;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, 0.0, 1.0);
    }
  }
`;

const FRAG_SNOW = /* glsl */ `
  precision highp float;
  uniform float uTime;
  varying float vDepth;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float r = length(p) * 2.0;
    if (r > 1.0) discard;
    float soft = smoothstep(1.0, 0.0, r);
    float core = smoothstep(0.6, 0.0, r);
    float ring = smoothstep(1.0, 0.78, r) * (1.0 - smoothstep(0.78, 0.95, r));
    float shape = mix(soft * soft, core * 0.58 + ring * 0.4, vDepth);
    vec3 farCol = vec3(0.86, 0.92, 1.0);
    vec3 nearCol = vec3(1.0, 0.96, 0.84);
    vec3 col = mix(farCol, nearCol, vDepth);
    float tw = 0.82 + 0.18 * sin(uTime * 2.4 + gl_PointCoord.x * 9.0 + gl_PointCoord.y * 7.0);
    gl_FragColor = vec4(col * tw, shape * vAlpha);
  }
`;

const MAX_CACHE = 6;

export class DepthViewerModal {
  private readonly overlay: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly wrap: HTMLDivElement;
  private readonly glCanvas: HTMLCanvasElement;
  private readonly fallbackImg: HTMLImageElement;
  private readonly captionEl: HTMLParagraphElement;
  private readonly counterEl: HTMLSpanElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly gyroBtn: HTMLButtonElement;
  private readonly snowBtn: HTMLButtonElement;
  private readonly autoBtn: HTMLButtonElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly fullBtn: HTMLButtonElement;
  private readonly playLabel: HTMLSpanElement;
  private readonly fullLabel: HTMLSpanElement;
  private readonly progressEl: HTMLElement;
  private readonly photos: Photo[];
  private readonly reduced = prefersReducedMotion();
  private readonly cache = new Map<string, TexEntry>();
  private readonly pending = new Map<string, Promise<TexEntry>>();
  private isOpen = false;
  private current = -1;
  private loadToken = 0;
  private lastFocus: HTMLElement | null = null;
  private three: typeof import('three') | null = null;
  private threePromise: Promise<boolean> | null = null;
  private webglFailed = false;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.OrthographicCamera | null = null;
  private mesh: THREE.Mesh | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private snowMat: THREE.ShaderMaterial | null = null;
  private points: THREE.Points | null = null;
  private pointsGeom: THREE.BufferGeometry | null = null;
  private positions: Float32Array | null = null;
  private particles: Particle[] = [];
  private resizeObserver: ResizeObserver | null = null;
  private hasTexture = false;
  private currentAspect = 1;
  private viewW = 1;
  private viewH = 1;
  private raf = 0;
  private time = 0;
  private lastT = 0;
  private target = { x: 0, y: 0 };
  private cur = { x: 0, y: 0 };
  private orientationListening = false;
  private snowOn = true;
  private autoOn = false;
  private playing = false;
  private slideStart = 0;
  private swipe: { id: number; x: number; y: number; t: number } | null = null;

  constructor(
    root: HTMLElement,
    manifest: Manifest,
    private readonly opts: DepthViewerOptions = {},
  ) {
    this.photos = manifest.photos;
    this.overlay = document.createElement('div');
    this.overlay.className = 'modal';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.overlay.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-caption">
        <div class="viewer-wrap">
          <canvas class="viewer-canvas" aria-hidden="true"></canvas>
          <img class="viewer-fallback" alt="" />
          <div class="viewer-loading" aria-hidden="true"><span class="spinner"></span><span>Đang mở khoảnh khắc…</span></div>
          <div class="viewer-top">
            <span class="modal-counter" aria-live="polite"></span>
            <button class="modal-close" type="button" aria-label="Đóng" title="Đóng (Esc)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </div>
          <button class="modal-nav modal-prev" type="button" aria-label="Ảnh trước" title="Ảnh trước (←)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
          </button>
          <button class="modal-nav modal-next" type="button" aria-label="Ảnh sau" title="Ảnh sau (→)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
          </button>
          <div class="viewer-tools" role="group" aria-label="Điều khiển xem ảnh">
            <button class="viewer-tool is-on" type="button" data-tool="snow" aria-pressed="true" title="Bật/tắt tuyết (S)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M3.8 7.5l16.4 9M20.2 7.5 3.8 16.5M9.5 4.2 12 6.7l2.5-2.5M9.5 19.8 12 17.3l2.5 2.5" /></svg>
              <span>Tuyết</span>
            </button>
            <button class="viewer-tool" type="button" data-tool="auto" aria-pressed="false" title="Tự động nghiêng ảnh (A)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2" /><path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3M19.5 12a7.5 7.5 0 0 1-12.8 5.3M17.3 3.2v3.8h-3.8M6.7 20.8V17h3.8" /></svg>
              <span>Tự động</span>
            </button>
            <button class="viewer-tool" type="button" data-tool="play" aria-pressed="false" title="Trình chiếu (Space)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path class="ic-play" d="M8 5.2v13.6L19 12 8 5.2Z" /><path class="ic-pause" d="M8.5 5.5v13M15.5 5.5v13" /></svg>
              <span class="play-label">Trình chiếu</span>
            </button>
            <button class="viewer-tool" type="button" data-tool="full" aria-pressed="false" title="Toàn màn hình (F)">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15" /></svg>
              <span class="full-label">Toàn màn hình</span>
            </button>
          </div>
          <div class="slide-progress" aria-hidden="true"><i></i></div>
        </div>
        <div class="modal-footer">
          <p class="modal-caption" id="modal-caption"></p>
          <div class="modal-meta">
            <button class="btn-gyro" type="button" hidden>Nghiêng máy để xem 2.5D</button>
          </div>
        </div>
      </div>`;
    root.appendChild(this.overlay);

    const q = <T extends Element>(sel: string): T => this.overlay.querySelector(sel) as T;
    this.card = q<HTMLDivElement>('.modal-card');
    this.wrap = q<HTMLDivElement>('.viewer-wrap');
    this.glCanvas = q<HTMLCanvasElement>('.viewer-canvas');
    this.fallbackImg = q<HTMLImageElement>('.viewer-fallback');
    this.captionEl = q<HTMLParagraphElement>('.modal-caption');
    this.counterEl = q<HTMLSpanElement>('.modal-counter');
    this.closeBtn = q<HTMLButtonElement>('.modal-close');
    this.prevBtn = q<HTMLButtonElement>('.modal-prev');
    this.nextBtn = q<HTMLButtonElement>('.modal-next');
    this.gyroBtn = q<HTMLButtonElement>('.btn-gyro');
    this.snowBtn = q<HTMLButtonElement>('[data-tool="snow"]');
    this.autoBtn = q<HTMLButtonElement>('[data-tool="auto"]');
    this.playBtn = q<HTMLButtonElement>('[data-tool="play"]');
    this.fullBtn = q<HTMLButtonElement>('[data-tool="full"]');
    this.playLabel = q<HTMLSpanElement>('.play-label');
    this.fullLabel = q<HTMLSpanElement>('.full-label');
    this.progressEl = q<HTMLElement>('.slide-progress i');

    this.closeBtn.addEventListener('click', () => this.close());
    this.prevBtn.addEventListener('click', () => this.step(-1));
    this.nextBtn.addEventListener('click', () => this.step(1));
    this.snowBtn.addEventListener('click', () => this.setSnow(!this.snowOn));
    this.autoBtn.addEventListener('click', () => this.setAuto(!this.autoOn));
    this.playBtn.addEventListener('click', () => this.setPlaying(!this.playing));
    this.fullBtn.addEventListener('click', () => void this.toggleFullscreen());
    this.overlay.addEventListener('pointerdown', (e) => {
      if (e.target === this.overlay) this.close();
    });
    this.wrap.addEventListener('pointermove', this.onPointerMove);
    this.wrap.addEventListener('pointerleave', this.onPointerLeave);
    this.wrap.addEventListener('pointerdown', this.onSwipeStart);
    this.wrap.addEventListener('pointerup', this.onSwipeEnd);
    this.wrap.addEventListener('pointercancel', this.onSwipeCancel);
    this.gyroBtn.addEventListener('click', () => void this.requestOrientation());
    this.setupOrientationAvailability();
    if (typeof document.documentElement.requestFullscreen !== 'function' || document.fullscreenEnabled === false) {
      this.fullBtn.hidden = true;
    } else {
      document.addEventListener('fullscreenchange', this.onFullscreenChange);
    }
  }

  // ---------- Orientation & fullscreen ----------
  private setupOrientationAvailability(): void {
    if (typeof window.DeviceOrientationEvent === 'undefined') return;
    const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    const isTouch = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
    if (typeof DOE.requestPermission === 'function' && isTouch) {
      this.gyroBtn.hidden = false;
    } else {
      window.addEventListener('deviceorientation', this.onDeviceOrientation);
      this.orientationListening = true;
    }
  }

  private async requestOrientation(): Promise<void> {
    const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (!DOE || typeof DOE.requestPermission !== 'function') return;
    try {
      const res = await DOE.requestPermission();
      if (res === 'granted') {
        if (!this.orientationListening) {
          window.addEventListener('deviceorientation', this.onDeviceOrientation);
          this.orientationListening = true;
        }
        this.gyroBtn.hidden = true;
      }
    } catch {
      /* bỏ qua */
    }
  }

  private onDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (!this.isOpen || this.autoOn) return;
    if (e.gamma == null || e.beta == null) return;
    this.target.x = clamp(e.gamma / 30, -1, 1);
    this.target.y = clamp((e.beta - 45) / 30, -1, 1);
  };

  private async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement === this.card) {
        await document.exitFullscreen();
      } else {
        await this.card.requestFullscreen();
      }
    } catch {
      /* trình duyệt không cho phép */
    }
  }

  private onFullscreenChange = (): void => {
    const fs = document.fullscreenElement === this.card;
    this.fullBtn.classList.toggle('is-on', fs);
    this.fullBtn.setAttribute('aria-pressed', String(fs));
    this.fullLabel.textContent = fs ? 'Thoát toàn màn hình' : 'Toàn màn hình';
  };

  // ---------- Tools ----------
  private setPressed(btn: HTMLButtonElement, on: boolean): void {
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', String(on));
  }

  private setSnow(on: boolean): void {
    this.snowOn = on;
    if (this.points) this.points.visible = on;
    this.setPressed(this.snowBtn, on);
  }

  private setAuto(on: boolean): void {
    this.autoOn = on;
    if (!on) {
      this.target.x = 0;
      this.target.y = 0;
    }
    this.setPressed(this.autoBtn, on);
  }

  private setPlaying(on: boolean): void {
    this.playing = on;
    this.slideStart = performance.now();
    this.wrap.classList.toggle('playing', on);
    this.setPressed(this.playBtn, on);
    this.playLabel.textContent = on ? 'Tạm dừng' : 'Trình chiếu';
  }

  // ---------- Parallax / swipe ----------
  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isOpen || this.autoOn || e.pointerType === 'touch') return;
    const rect = this.wrap.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    this.target.x = clamp(nx, -1, 1);
    this.target.y = clamp(-ny, -1, 1);
  };

  private onPointerLeave = (): void => {
    if (this.orientationListening || this.autoOn) return;
    this.target.x = 0;
    this.target.y = 0;
  };

  private onSwipeStart = (e: PointerEvent): void => {
    if (!this.isOpen) return;
    if (e.target instanceof Element && e.target.closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
  };

  private onSwipeEnd = (e: PointerEvent): void => {
    const s = this.swipe;
    this.swipe = null;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    const dt = performance.now() - s.t;
    if (dt < 650 && Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      this.step(dx < 0 ? 1 : -1);
    }
  };

  private onSwipeCancel = (): void => {
    this.swipe = null;
  };

  // ---------- Open / close / navigation ----------
  open(photoId: string): void {
    const idx = this.photos.findIndex((p) => p.id === photoId);
    if (idx < 0) return;
    if (!this.isOpen) {
      this.isOpen = true;
      this.lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.overlay.classList.add('open');
      this.overlay.setAttribute('aria-hidden', 'false');
      document.body.classList.add('modal-open');
      window.addEventListener('keydown', this.onKeyDown);
      this.lastT = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    }
    this.showPhoto(idx);
    this.opts.onOpen?.(photoId);
    this.closeBtn.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.overlay.classList.remove('open');
    this.overlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('modal-open');
    window.removeEventListener('keydown', this.onKeyDown);
    cancelAnimationFrame(this.raf);
    this.loadToken++;
    this.swipe = null;
    if (this.playing) this.setPlaying(false);
    if (this.autoOn) this.setAuto(false);
    this.target.x = 0;
    this.target.y = 0;
    if (document.fullscreenElement === this.card) {
      void document.exitFullscreen().catch(() => undefined);
    }
    this.lastFocus?.focus({ preventScroll: true });
    this.opts.onClose?.();
  }

  private step(dir: number): void {
    if (this.current < 0) return;
    this.showPhoto(this.current + dir);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.isOpen) return;
    if (e.key === 'Escape') {
      if (document.fullscreenElement === this.card) return; // trình duyệt tự thoát fullscreen trước
      e.preventDefault();
      this.close();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      this.step(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      this.step(-1);
    } else if (e.key === 'Tab') {
      this.trapFocus(e);
    } else if (e.code === 'Space' && !(document.activeElement instanceof HTMLButtonElement)) {
      e.preventDefault();
      this.setPlaying(!this.playing);
    } else if (e.key === 's' || e.key === 'S') {
      this.setSnow(!this.snowOn);
    } else if (e.key === 'a' || e.key === 'A') {
      this.setAuto(!this.autoOn);
    } else if (e.key === 'f' || e.key === 'F') {
      if (!this.fullBtn.hidden) void this.toggleFullscreen();
    }
  };

  private trapFocus(e: KeyboardEvent): void {
    const items = [...this.card.querySelectorAll<HTMLButtonElement>('button')].filter(
      (el) => !el.hidden && el.getClientRects().length > 0,
    );
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (e.shiftKey) {
      if (!active || active === first || !this.card.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !this.card.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  }

  private showPhoto(index: number): void {
    const n = this.photos.length;
    if (!n) return;
    this.current = ((index % n) + n) % n;
    const photo = this.photos[this.current];
    this.captionEl.textContent = photo.caption || 'Một khoảnh khắc đáng nhớ ❄️';
    this.counterEl.textContent = `${String(this.current + 1).padStart(2, '0')} / ${String(n).padStart(2, '0')}`;
    this.fallbackImg.src = assetUrl(photo.full);
    this.fallbackImg.alt = photo.caption || 'Ảnh kỷ niệm';
    this.slideStart = performance.now();
    this.progressEl.style.width = '0%';
    this.opts.onView?.(photo.id);

    const token = ++this.loadToken;
    if (this.webglFailed) {
      this.setFallback(true);
      return;
    }
    const firstLoad = !this.hasTexture;
    if (firstLoad) this.wrap.classList.remove('ready', 'fallback');
    void this.ensureThree()
      .then(async (ok) => {
        if (!ok) {
          if (token === this.loadToken) this.setFallback(true);
          return;
        }
        if (token !== this.loadToken || !this.isOpen) return;
        try {
          const entry = await this.getTextures(photo);
          if (token !== this.loadToken || !this.isOpen) return;
          this.applyTextures(entry, photo);
          this.preloadNeighbours();
        } catch (err) {
          console.warn('Không tải được texture, dùng ảnh tĩnh:', err);
          if (token === this.loadToken) this.setFallback(true);
        }
      })
      .catch((err) => {
        console.warn('Lỗi khởi tạo WebGL:', err);
        if (token === this.loadToken) this.setFallback(true);
      });
  }

  private setFallback(enabled: boolean): void {
    this.wrap.classList.toggle('fallback', enabled);
    if (enabled) this.wrap.classList.remove('ready');
  }

  private preloadNeighbours(): void {
    const n = this.photos.length;
    if (n < 2) return;
    for (const off of [1, -1]) {
      const id = this.photos[(this.current + off + n) % n].id;
      if (this.cache.has(id) || this.pending.has(id)) continue;
      const photo = this.photos.find((p) => p.id === id);
      if (photo && !this.webglFailed) {
        void this.ensureThree().then((ok) => {
          if (ok) this.getTextures(photo).catch(() => undefined);
        });
      }
    }
  }

  /** Preload module Three.js khi trình duyệt rảnh để mở ảnh 2.5D lần đầu nhanh hơn. */
  preload(): void {
    if (this.three || this.webglFailed) return;
    void import('three')
      .then((THREE) => {
        this.three = THREE;
      })
      .catch(() => undefined);
  }

  // ---------- Three.js ----------
  private ensureThree(): Promise<boolean> {
    if (this.renderer) return Promise.resolve(true);
    if (this.webglFailed) return Promise.resolve(false);
    if (!this.threePromise) this.threePromise = this.initThree();
    return this.threePromise;
  }

  private async initThree(): Promise<boolean> {
    try {
      const THREE = await import('three');
      this.three = THREE;
      const renderer = new THREE.WebGLRenderer({
        canvas: this.glCanvas,
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
      this.glCanvas.addEventListener('webglcontextlost', this.onContextLost, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(0x0b1411, 1);
      this.renderer = renderer;
      const scene = new THREE.Scene();
      this.scene = scene;
      const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
      camera.position.z = 1;
      this.camera = camera;
      const geometry = new THREE.PlaneGeometry(2, 2);
      const material = new THREE.ShaderMaterial({
        uniforms: {
          uTexture: { value: null },
          uDepthMap: { value: null },
          uMouse: { value: new THREE.Vector2(0, 0) },
          uStrength: { value: 0.024 },
          uZoom: { value: 1.06 },
          uTime: { value: 0 },
        },
        vertexShader: VERT_IMAGE,
        fragmentShader: FRAG_IMAGE,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.scale.set(1, 1, 1);
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.mesh = mesh;
      this.material = material;
      this.initSnow(THREE, scene, renderer);
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.wrap);
      this.handleResize();
      return true;
    } catch (err) {
      console.warn('WebGL không khả dụng, chuyển sang ảnh tĩnh:', err);
      this.webglFailed = true;
      this.renderer = null;
      return false;
    }
  }

  private initSnow(THREE: typeof import('three'), scene: THREE.Scene, renderer: THREE.WebGLRenderer): void {
    const count = this.reduced ? 0 : window.innerWidth < 700 ? 80 : 130;
    if (count === 0) {
      this.snowBtn.hidden = true;
      return;
    }
    const positions = new Float32Array(count * 3);
    const depths = new Float32Array(count);
    const sizes = new Float32Array(count);
    this.particles = [];
    for (let i = 0; i < count; i++) {
      const depth = Math.random();
      const x = (Math.random() * 2 - 1) * 1.06;
      const y = (Math.random() * 2 - 1) * 1.08;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = 0;
      depths[i] = depth;
      sizes[i] = 0.7 + Math.random() * 0.7;
      this.particles.push({
        x,
        y,
        depth,
        speed: 0.048 + depth * 0.14 + Math.random() * 0.03,
        swayAmp: 0.008 + Math.random() * 0.02,
        swayFreq: 0.4 + Math.random() * 0.9,
        phase: Math.random() * Math.PI * 2,
      });
    }
    this.positions = positions;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
    geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    this.pointsGeom = geom;
    const snowMat = new THREE.ShaderMaterial({
      uniforms: {
        uDepthMap: { value: null },
        uMeshScale: { value: new THREE.Vector2(1, 1) },
        uZoom: { value: 1.06 },
        uTime: { value: 0 },
        uPixelRatio: { value: renderer.getPixelRatio() },
      },
      vertexShader: VERT_SNOW,
      fragmentShader: FRAG_SNOW,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.snowMat = snowMat;
    const points = new THREE.Points(geom, snowMat);
    points.frustumCulled = false;
    points.renderOrder = 2;
    points.visible = this.snowOn;
    scene.add(points);
    this.points = points;
  }

  private handleResize(): void {
    if (!this.renderer) return;
    const w = this.wrap.clientWidth;
    const h = this.wrap.clientHeight;
    if (!w || !h) return;
    this.viewW = w;
    this.viewH = h;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    if (this.snowMat) this.snowMat.uniforms.uPixelRatio.value = pr;
    this.updateMeshScale();
  }

  private updateMeshScale(): void {
    if (!this.mesh || !this.snowMat) return;
    const va = this.viewW / Math.max(1, this.viewH);
    const a = this.currentAspect;
    if (a > va) this.mesh.scale.set(1, va / a, 1);
    else this.mesh.scale.set(a / va, 1, 1);
    this.snowMat.uniforms.uMeshScale.value.set(this.mesh.scale.x, this.mesh.scale.y);
  }

  private applyTextures(entry: TexEntry, photo: Photo): void {
    if (!this.material) return;
    this.material.uniforms.uTexture.value = entry.full;
    this.material.uniforms.uDepthMap.value = entry.depth;
    if (this.snowMat) this.snowMat.uniforms.uDepthMap.value = entry.depth;
    this.currentAspect = entry.aspect;
    this.hasTexture = true;
    this.updateMeshScale();
    this.setFallback(false);
    this.wrap.classList.add('ready');
    // refresh LRU
    this.cache.delete(photo.id);
    this.cache.set(photo.id, entry);
    this.evictCache();
  }

  private getTextures(photo: Photo): Promise<TexEntry> {
    const cached = this.cache.get(photo.id);
    if (cached) {
      this.cache.delete(photo.id);
      this.cache.set(photo.id, cached);
      return Promise.resolve(cached);
    }
    const inFlight = this.pending.get(photo.id);
    if (inFlight) return inFlight;
    const THREE = this.three;
    if (!THREE) return Promise.reject(new Error('Three.js chưa khởi tạo'));
    const promise = new Promise<TexEntry>((resolve, reject) => {
      const loader = new THREE.TextureLoader();
      let full: THREE.Texture | null = null;
      let depth: THREE.Texture | null = null;
      let loaded = 0;
      let failed = false;
      const fail = (err: unknown) => {
        if (failed) return;
        failed = true;
        full?.dispose();
        depth?.dispose();
        this.pending.delete(photo.id);
        reject(err);
      };
      const done = () => {
        if (failed) return;
        loaded++;
        if (loaded < 2 || !full || !depth) return;
        full.colorSpace = THREE.SRGBColorSpace;
        depth.colorSpace = THREE.NoColorSpace;
        for (const t of [full, depth]) {
          t.generateMipmaps = false;
          t.minFilter = THREE.LinearFilter;
          t.magFilter = THREE.LinearFilter;
          t.wrapS = THREE.ClampToEdgeWrapping;
          t.wrapT = THREE.ClampToEdgeWrapping;
        }
        const img = full.image as { naturalWidth?: number; naturalHeight?: number; width?: number; height?: number };
        const iw = img.naturalWidth ?? img.width ?? 1;
        const ih = img.naturalHeight ?? img.height ?? 1;
        const entry: TexEntry = { full, depth, aspect: iw / Math.max(1, ih) };
        this.pending.delete(photo.id);
        this.cache.set(photo.id, entry);
        resolve(entry);
      };
      loader.load(
        assetUrl(photo.full),
        (t) => {
          full = t;
          done();
        },
        undefined,
        (err) => fail(err),
      );
      loader.load(
        assetUrl(photo.depth),
        (t) => {
          depth = t;
          done();
        },
        undefined,
        (err) => fail(err),
      );
    });
    this.pending.set(photo.id, promise);
    return promise;
  }

  private evictCache(): void {
    if (this.cache.size <= MAX_CACHE) return;
    const n = this.photos.length;
    const important = new Set<string>();
    if (this.current >= 0) {
      important.add(this.photos[this.current].id);
      important.add(this.photos[(this.current + 1) % n].id);
      important.add(this.photos[(this.current - 1 + n) % n].id);
    }
    for (const [id, entry] of this.cache) {
      if (this.cache.size <= MAX_CACHE) break;
      if (important.has(id)) continue;
      entry.full.dispose();
      entry.depth.dispose();
      this.cache.delete(id);
    }
  }

  private updateParticles(dt: number): void {
    if (!this.snowOn || !this.pointsGeom || !this.positions || !this.particles.length) return;
    const pos = this.positions;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.y -= p.speed * dt;
      if (p.y < -1.1) {
        p.y = 1.1 + Math.random() * 0.04;
        p.x = (Math.random() * 2 - 1) * 1.06;
      }
      pos[i * 3] = clamp(p.x + Math.sin(this.time * p.swayFreq + p.phase) * p.swayAmp, -1.1, 1.1);
      pos[i * 3 + 1] = p.y;
    }
    this.pointsGeom.getAttribute('position').needsUpdate = true;
  }

  private tick = (): void => {
    if (!this.isOpen) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0, (now - this.lastT) / 1000));
    this.lastT = now;
    this.time += dt;

    if (this.autoOn) {
      this.target.x = Math.sin(this.time * 0.42) * 0.7;
      this.target.y = Math.cos(this.time * 0.31) * 0.42;
    }
    const k = Math.min(1, dt * 6);
    this.cur.x += (this.target.x - this.cur.x) * k;
    this.cur.y += (this.target.y - this.cur.y) * k;

    if (this.material) {
      this.material.uniforms.uMouse.value.set(this.cur.x, this.cur.y);
      this.material.uniforms.uTime.value = this.time;
    }
    if (this.snowMat) this.snowMat.uniforms.uTime.value = this.time;
    this.updateParticles(dt);

    if (this.playing) {
      const elapsed = now - this.slideStart;
      const p = clamp(elapsed / SLIDE_MS, 0, 1);
      this.progressEl.style.width = `${(p * 100).toFixed(1)}%`;
      if (elapsed >= SLIDE_MS) this.step(1);
    }

    if (this.renderer && this.scene && this.camera && this.hasTexture) {
      this.renderer.render(this.scene, this.camera);
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.webglFailed = true;
    this.hasTexture = false;
    this.setFallback(true);
  };

  destroy(): void {
    this.close();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.glCanvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    document.removeEventListener('fullscreenchange', this.onFullscreenChange);
    if (this.orientationListening) {
      window.removeEventListener('deviceorientation', this.onDeviceOrientation);
      this.orientationListening = false;
    }
    for (const entry of this.cache.values()) {
      entry.full.dispose();
      entry.depth.dispose();
    }
    this.cache.clear();
    this.pending.clear();
    this.mesh?.geometry.dispose();
    this.material?.dispose();
    this.pointsGeom?.dispose();
    this.snowMat?.dispose();
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.mesh = null;
    this.material = null;
    this.points = null;
    this.pointsGeom = null;
    this.snowMat = null;
  }
}
