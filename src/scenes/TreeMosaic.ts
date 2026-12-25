import type { Manifest, MosaicCell, MosaicRole, Photo } from '../types';
import { assetUrl, clamp, prefersReducedMotion } from '../asset';

export interface TreeMosaicOptions {
  stage: HTMLElement;
  manifest: Manifest;
  tip?: HTMLElement;
  /** Tiêu đề nổi phía trên canvas — dùng để canh cây không bị tiêu đề che. */
  header?: HTMLElement;
  onOpenPhoto: (photoId: string) => void;
}

interface SnowFlake {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
  alpha: number;
}

interface Bokeh {
  x: number;
  y: number;
  r: number;
  color: string;
  alpha: number;
  speed: number;
  drift: number;
  phase: number;
  twinkle: number;
}

interface GarlandBulb {
  x: number;
  y: number;
  color: string;
  phase: number;
  speed: number;
  size: number;
  alpha: number;
}

interface ViewState {
  scale: number;
  tx: number;
  ty: number;
}

interface ViewAnim {
  start: number;
  dur: number;
  from: ViewState;
  to: ViewState;
  resolve: (completed: boolean) => void;
}

interface ViewInsets {
  top: number;
  side: number;
  bottom: number;
}

const TILE_GAP = 4;
const TILE_RADIUS = 10;
const BORDER_W: Record<MosaicRole, number> = { star: 6, leaves: 4.5, ornament: 6, trunk: 4.5 };
const BORDER_A: Record<MosaicRole, number> = { star: 0.95, leaves: 0.82, ornament: 0.92, trunk: 0.9 };
const TAU = Math.PI * 2;

/** Cùng tham số với TREE_TIERS trong scripts/preprocess.py (đơn vị: ô). */
const TREE_TIERS = [
  { apex: 7.1, base: 13.9, half: 5.6, pow: 1.22, swags: [0.62] },
  { apex: 11.2, base: 20.3, half: 9.0, pow: 1.28, swags: [0.72] },
  { apex: 17.4, base: 27.6, half: 11.8, pow: 1.32, swags: [0.62, 0.92] },
];
const BULB_COLORS = ['#ffe3a3', '#ffd27d', '#fff4dd', '#ffd27d', '#ffc06b', '#ffe9bd', '#ff9f86'];
const BOKEH_COLORS = ['#ffd98f', '#ffe9c4', '#9fd9c0', '#e9c27a', '#cfe8d8'];

function hexToRgba(hex: string, alpha: number): string {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return `rgba(255,255,255,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function easeInOutCubic(p: number): number {
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rải đèn dây theo các đường võng (swag) trên từng tầng cây. */
function buildBulbs(cols: number): GarlandBulb[] {
  const cx = cols / 2;
  const bulbs: GarlandBulb[] = [];
  let i = 0;
  for (const tier of TREE_TIERS) {
    for (const f of tier.swags) {
      const yMid = tier.apex + (tier.base - tier.apex) * f;
      const w = tier.half * Math.pow((yMid - tier.apex) / (tier.base - tier.apex), tier.pow);
      const n = Math.max(3, Math.round(w * 1.15));
      for (let k = 0; k < n; k++) {
        const u = -0.92 + (1.84 * k) / (n - 1);
        bulbs.push({
          x: cx + u * w * 0.95,
          y: yMid + 0.85 * (1 - u * u),
          color: BULB_COLORS[i % BULB_COLORS.length],
          phase: i * 1.73,
          speed: 1.5 + (i % 3) * 0.55,
          size: 0.78 + ((i * 7) % 3) * 0.12,
          alpha: 0.78 + ((i * 5) % 3) * 0.07,
        });
        i += 1;
      }
    }
  }
  return bulbs;
}

export class TreeMosaic {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly grid = new Map<number, MosaicCell>();
  private readonly photoMap = new Map<string, Photo>();
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly flakes: SnowFlake[] = [];
  private readonly bulbs: GarlandBulb[];
  private readonly bokeh: Bokeh[] = [];
  private readonly sprites = new Map<string, HTMLCanvasElement>();
  private readonly tileSprites = new Map<string, HTMLCanvasElement>();
  private readonly atmoSprites = new Map<string, HTMLCanvasElement>();
  private readonly header?: HTMLElement;
  private readonly reduced = prefersReducedMotion();
  private readonly resizeObserver: ResizeObserver;
  private readonly cols: number;
  private readonly rows: number;
  private readonly cs: number;
  private readonly worldW: number;
  private readonly worldH: number;
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;
  private scale = 1;
  private tx = 0;
  private ty = 0;
  private minScale = 0.1;
  private maxScale = 2.4;
  private active = false;
  private raf = 0;
  private lastTime = 0;
  private time = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private moved = 0;
  private downTime = 0;
  private pinch: { startDist: number; worldX: number; worldY: number; startScale: number } | null = null;
  private hoverKey: string | null = null;
  private visited: Set<string> = new Set();
  private anim: ViewAnim | null = null;
  private highlight: { x: number; y: number; until: number } | null = null;
  private tipTimer = 0;

  constructor(private readonly opts: TreeMosaicOptions) {
    const { manifest } = opts;
    this.header = opts.header;
    this.cols = manifest.mosaic.cols;
    this.rows = manifest.mosaic.rows;
    this.cs = manifest.mosaic.cellSize;
    this.worldW = this.cols * this.cs;
    this.worldH = this.rows * this.cs;
    for (const cell of manifest.mosaic.cells) {
      this.grid.set(cell.y * this.cols + cell.x, cell);
    }
    for (const photo of manifest.photos) {
      this.photoMap.set(photo.id, photo);
      const img = new Image();
      img.decoding = 'async';
      img.src = assetUrl(photo.thumb);
      this.images.set(photo.id, img);
    }
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'tree-canvas';
    this.canvas.setAttribute(
      'aria-label',
      'Cây thông ghép từ ảnh kỷ niệm — kéo, zoom và bấm vào ảnh để xem chi tiết',
    );
    opts.stage.appendChild(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D không được hỗ trợ');
    this.ctx = ctx;

    const isSmall = window.innerWidth < 700;
    const count = this.reduced ? 0 : isSmall ? 48 : 84;
    for (let i = 0; i < count; i++) {
      this.flakes.push({
        x: Math.random(),
        y: Math.random(),
        r: 0.8 + Math.random() * 2.4,
        speed: 0.018 + Math.random() * 0.05,
        drift: (Math.random() - 0.5) * 0.03,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.28 + Math.random() * 0.45,
      });
    }

    this.bulbs = buildBulbs(this.cols);

    const rng = makeRng(0x5eed1225);
    const bokehCount = this.reduced ? 0 : isSmall ? 12 : 20;
    for (let i = 0; i < bokehCount; i++) {
      this.bokeh.push({
        x: 0.04 + rng() * 0.92,
        y: 0.06 + rng() * 0.88,
        r: 0.014 + rng() * 0.042,
        color: BOKEH_COLORS[Math.floor(rng() * BOKEH_COLORS.length)],
        alpha: 0.1 + rng() * 0.17,
        speed: 0.0007 + rng() * 0.0014,
        drift: 0.008 + rng() * 0.014,
        phase: rng() * TAU,
        twinkle: 0.3 + rng() * 0.5,
      });
    }

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointermove', this.onHoverMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerUp);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(opts.stage);
    if (opts.header) this.resizeObserver.observe(opts.header);
    this.handleResize();
  }

  // ---------- Public API ----------
  setVisited(ids: Set<string>): void {
    this.visited = new Set(ids);
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      this.lastTime = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    } else {
      cancelAnimationFrame(this.raf);
      this.pointers.clear();
      this.pinch = null;
      this.cancelAnim();
      this.showTip(null);
    }
  }

  resetView(animate = false): void {
    if (this.cssW <= 1 || this.cssH <= 1) return;
    const ins = this.viewInsets();
    const availW = Math.max(60, this.cssW - ins.side * 2);
    const availH = Math.max(60, this.cssH - ins.top - ins.bottom);
    const fit = Math.min(availW / this.worldW, availH / this.worldH) * 0.985;
    this.minScale = fit * 0.86;
    this.maxScale = Math.max(2.6, fit * 15);
    const target: ViewState = {
      scale: fit,
      tx: (this.cssW - this.worldW * fit) / 2,
      ty: ins.top + (availH - this.worldH * fit) / 2,
    };
    this.highlight = null;
    if (animate && this.active) {
      void this.animateTo(target, 420);
    } else {
      this.cancelAnim();
      this.scale = target.scale;
      this.tx = target.tx;
      this.ty = target.ty;
      this.clampPan();
    }
  }

  zoomBy(factor: number): void {
    this.cancelAnim();
    const ins = this.viewInsets();
    const cy = ins.top + (this.cssH - ins.top - ins.bottom) / 2;
    this.zoomAt(this.cssW / 2, cy, this.scale * factor);
  }

  /** Tìm một ô ảnh chưa xem, bay tới đó rồi trả về photoId để mở modal. */
  async focusNextUnseen(visited: Set<string>): Promise<string | null> {
    const candidates = [...this.grid.values()].filter((c) => !visited.has(c.photoId));
    if (!candidates.length) return null;
    const cell = candidates[Math.floor(Math.random() * candidates.length)];
    const targetPx = this.cssW < 640 ? 76 : 108;
    const ns = clamp(targetPx / this.cs, this.minScale, this.maxScale);
    const wx = (cell.x + 0.5) * this.cs;
    const wy = (cell.y + 0.5) * this.cs;
    const target = this.clampView(ns, this.cssW / 2 - wx * ns, this.cssH / 2 - wy * ns);
    const ok = await this.animateTo(target, 420);
    if (!ok) return null;
    this.highlight = { x: cell.x, y: cell.y, until: this.time + 3 };
    this.showTipFor(cell, 3000);
    return cell.photoId;
  }

  // ---------- View helpers ----------
  /** Khoảng trống phía trên (cho tiêu đề nổi) và hai bên/dưới để cây luôn nằm trọn trong màn hình. */
  private viewInsets(): ViewInsets {
    const narrow = this.cssW < 640;
    let top = narrow ? 12 : 16;
    if (this.header) {
      const hr = this.header.getBoundingClientRect();
      const sr = this.opts.stage.getBoundingClientRect();
      if (hr.height > 0 && sr.height > 0) {
        top = Math.max(top, hr.bottom - sr.top + (narrow ? 8 : 10));
      }
    }
    return { top, side: narrow ? 12 : 28, bottom: narrow ? 68 : 26 };
  }

  private clampView(scale: number, tx: number, ty: number): ViewState {
    const ins = this.viewInsets();
    const cw = this.worldW * scale;
    const ch = this.worldH * scale;
    const availW = this.cssW - ins.side * 2;
    const availH = this.cssH - ins.top - ins.bottom;
    if (cw <= availW) tx = (this.cssW - cw) / 2;
    else tx = clamp(tx, Math.min(0, this.cssW - cw), Math.max(0, this.cssW - cw));
    if (ch <= availH) ty = ins.top + (availH - ch) / 2;
    else ty = clamp(ty, Math.min(0, this.cssH - ch), Math.max(0, this.cssH - ch));
    return { scale, tx, ty };
  }

  private clampTarget(scale: number, tx: number, ty: number): ViewState {
    return this.clampView(scale, tx, ty);
  }

  private cancelAnim(): void {
    if (!this.anim) return;
    const done = this.anim.resolve;
    this.anim = null;
    done(false);
  }

  private animateTo(target: ViewState, dur: number): Promise<boolean> {
    this.cancelAnim();
    const to = this.clampTarget(target.scale, target.tx, target.ty);
    const from: ViewState = { scale: this.scale, tx: this.tx, ty: this.ty };
    return new Promise<boolean>((resolve) => {
      this.anim = { start: performance.now(), dur, from, to, resolve };
    });
  }

  private handleResize(): void {
    const rect = this.opts.stage.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    this.cssW = w;
    this.cssH = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.resetView(false);
  }

  private clampPan(): void {
    const v = this.clampView(this.scale, this.tx, this.ty);
    this.tx = v.tx;
    this.ty = v.ty;
  }

  private localPos(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private cellAt(screenX: number, screenY: number): MosaicCell | null {
    const wx = (screenX - this.tx) / this.scale;
    const wy = (screenY - this.ty) / this.scale;
    if (wx < 0 || wy < 0 || wx >= this.worldW || wy >= this.worldH) return null;
    const col = Math.floor(wx / this.cs);
    const row = Math.floor(wy / this.cs);
    return this.grid.get(row * this.cols + col) ?? null;
  }

  // ---------- Tooltip ----------
  private showTip(cell: MosaicCell | null): void {
    const tip = this.opts.tip;
    if (!tip) return;
    window.clearTimeout(this.tipTimer);
    if (!cell) {
      tip.classList.remove('is-visible');
      return;
    }
    const photo = this.photoMap.get(cell.photoId);
    const caption = photo?.caption?.trim() || 'Một khoảnh khắc đáng nhớ';
    tip.textContent = `“${caption}”`;
    tip.classList.add('is-visible');
  }

  private showTipFor(cell: MosaicCell, ms: number): void {
    this.showTip(cell);
    this.tipTimer = window.setTimeout(() => this.showTip(null), ms);
  }

  // ---------- Pointer / wheel ----------
  private startPinch(): void {
    const pts = [...this.pointers.values()];
    if (pts.length < 2) return;
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
    const cx = (pts[0].x + pts[1].x) / 2;
    const cy = (pts[0].y + pts[1].y) / 2;
    this.pinch = {
      startDist: dist,
      startScale: this.scale,
      worldX: (cx - this.tx) / this.scale,
      worldY: (cy - this.ty) / this.scale,
    };
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.active) return;
    this.cancelAnim();
    this.highlight = null;
    this.hoverKey = null;
    this.showTip(null);
    const p = this.localPos(e);
    this.pointers.set(e.pointerId, p);
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (this.pointers.size === 1) {
      this.moved = 0;
      this.downTime = performance.now();
      this.pinch = null;
      this.canvas.style.cursor = 'grabbing';
    } else if (this.pointers.size === 2) {
      this.moved = 999;
      this.startPinch();
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.active) return;
    const prev = this.pointers.get(e.pointerId);
    if (!prev) return;
    const p = this.localPos(e);
    this.pointers.set(e.pointerId, p);
    if (this.pointers.size === 1) {
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      this.tx += dx;
      this.ty += dy;
      this.moved += Math.abs(dx) + Math.abs(dy);
      this.clampPan();
    } else if (this.pointers.size === 2) {
      if (!this.pinch) {
        this.startPinch();
        return;
      }
      const pts = [...this.pointers.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      const ns = clamp((this.pinch.startScale * dist) / this.pinch.startDist, this.minScale, this.maxScale);
      this.scale = ns;
      this.tx = cx - this.pinch.worldX * ns;
      this.ty = cy - this.pinch.worldY * ns;
      this.clampPan();
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      this.canvas.style.cursor = 'grab';
      const dt = performance.now() - this.downTime;
      const isClick = this.moved < 9 && dt < 500 && this.pinch === null && e.type === 'pointerup';
      this.pinch = null;
      if (isClick) this.hitTest(p.x, p.y);
      if (this.moved > 9) this.hoverKey = null;
    } else if (this.pointers.size === 1) {
      this.pinch = null;
      this.moved = 999;
    } else {
      this.startPinch();
    }
  };

  private onHoverMove = (e: PointerEvent): void => {
    if (!this.active || this.pointers.size > 0 || e.pointerType === 'touch') return;
    const p = this.localPos(e);
    const cell = this.cellAt(p.x, p.y);
    const key = cell ? `${cell.x},${cell.y}` : null;
    if (key !== this.hoverKey) {
      this.hoverKey = key;
      if (cell) {
        this.showTip(cell);
        this.canvas.style.cursor = 'pointer';
      } else {
        this.showTip(null);
        this.canvas.style.cursor = 'grab';
      }
    }
  };

  private onPointerLeave = (): void => {
    if (this.pointers.size > 0) return;
    this.hoverKey = null;
    this.showTip(null);
    this.canvas.style.cursor = 'grab';
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.active) return;
    e.preventDefault();
    this.cancelAnim();
    this.highlight = null;
    const p = this.localPos(e);
    const factor = Math.exp(-e.deltaY * 0.0014);
    this.zoomAt(p.x, p.y, this.scale * factor);
  };

  private zoomAt(cx: number, cy: number, nextScale: number): void {
    const ns = clamp(nextScale, this.minScale, this.maxScale);
    const wx = (cx - this.tx) / this.scale;
    const wy = (cy - this.ty) / this.scale;
    this.scale = ns;
    this.tx = cx - wx * ns;
    this.ty = cy - wy * ns;
    this.clampPan();
    this.hoverKey = null;
    this.showTip(null);
  }

  private hitTest(x: number, y: number): void {
    const cell = this.cellAt(x, y);
    if (cell) this.opts.onOpenPhoto(cell.photoId);
  }

  // ---------- Loop ----------
  private tick = (now: number): void => {
    if (!this.active) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.time += dt;

    if (this.anim) {
      const a = this.anim;
      const p = clamp((now - a.start) / a.dur, 0, 1);
      const e = easeInOutCubic(p);
      this.scale = a.from.scale + (a.to.scale - a.from.scale) * e;
      this.tx = a.from.tx + (a.to.tx - a.from.tx) * e;
      this.ty = a.from.ty + (a.to.ty - a.from.ty) * e;
      if (p >= 1) {
        this.scale = a.to.scale;
        this.tx = a.to.tx;
        this.ty = a.to.ty;
        this.anim = null;
        a.resolve(true);
      }
    }
    if (this.highlight && this.time > this.highlight.until) this.highlight = null;

    for (const f of this.flakes) {
      f.y += f.speed * dt;
      f.x += (f.drift + Math.sin(this.time * 0.7 + f.phase) * 0.006) * dt;
      if (f.y > 1.02) {
        f.y = -0.02;
        f.x = Math.random();
      }
      if (f.x < -0.02) f.x = 1.02;
      if (f.x > 1.02) f.x = -0.02;
    }
    this.draw();
    this.raf = requestAnimationFrame(this.tick);
  };

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  private drawCheck(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
    ctx.save();
    ctx.fillStyle = 'rgba(243,237,226,0.95)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(22,34,29,0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.strokeStyle = '#143b31';
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x - r * 0.42, y + 0.3);
    ctx.lineTo(x - r * 0.08, y + r * 0.36);
    ctx.lineTo(x + r * 0.46, y - r * 0.36);
    ctx.stroke();
    ctx.restore();
  }

  /** Sprite mềm (đèn, bokeh, hào quang) vẽ sẵn 1 lần cho mỗi màu để giữ 60fps. */
  private lightSprite(color: string): HTMLCanvasElement {
    let sprite = this.sprites.get(color);
    if (sprite) return sprite;
    sprite = document.createElement('canvas');
    sprite.width = 64;
    sprite.height = 64;
    const c = sprite.getContext('2d');
    if (c) {
      const grad = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255, 252, 242, 1)');
      grad.addColorStop(0.1, hexToRgba(color, 0.95));
      grad.addColorStop(0.3, hexToRgba(color, 0.4));
      grad.addColorStop(0.62, hexToRgba(color, 0.11));
      grad.addColorStop(1, hexToRgba(color, 0));
      c.fillStyle = grad;
      c.fillRect(0, 0, 64, 64);
    }
    this.sprites.set(color, sprite);
    return sprite;
  }

  private drawSprite(
    ctx: CanvasRenderingContext2D,
    color: string,
    x: number,
    y: number,
    radius: number,
    alpha: number,
  ): void {
    if (alpha <= 0.004 || radius <= 0.2) return;
    const sprite = this.lightSprite(color);
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
    ctx.globalAlpha = 1;
  }

  /** Cache sprite ảnh đã bo góc + bóng đổ + viền vai trò để tránh clip()/roundRect() 249 lần mỗi frame. */
  private getTileSprite(cell: MosaicCell, img: HTMLImageElement | undefined): HTMLCanvasElement | null {
    if (!img || !img.complete || img.naturalWidth === 0) return null;
    const key = `${cell.photoId}|${cell.role}|${cell.tint}`;
    const cached = this.tileSprites.get(key);
    if (cached) return cached;
    const pad = 10;
    const size = this.cs - TILE_GAP * 2;
    const c = document.createElement('canvas');
    c.width = this.cs + pad * 2;
    c.height = this.cs + pad * 2;
    const g = c.getContext('2d');
    if (!g) return null;
    const px = pad + TILE_GAP;
    const py = pad + TILE_GAP;

    // bóng đổ mảnh (không blur)
    g.fillStyle = 'rgba(0,0,0,0.36)';
    this.roundRect(g, px + 3, py + 6, size, size, TILE_RADIUS);
    g.fill();

    // ảnh gốc bo góc, không phủ tint
    g.save();
    this.roundRect(g, px, py, size, size, TILE_RADIUS);
    g.clip();
    g.drawImage(img, px, py, size, size);
    g.restore();

    // viền màu theo vai trò
    const bw = Math.min(BORDER_W[cell.role], size / 4);
    g.strokeStyle = hexToRgba(cell.tint, BORDER_A[cell.role]);
    g.lineWidth = bw;
    this.roundRect(g, px + bw / 2, py + bw / 2, size - bw, size - bw, Math.max(2, TILE_RADIUS - bw / 2));
    g.stroke();

    this.tileSprites.set(key, c);
    return c;
  }

  /** Cache tia sáng ngôi sao 1 lần để tránh tạo 4 LinearGradient mới mỗi frame. */
  private getStarRaySprite(): HTMLCanvasElement {
    const key = 'star-ray';
    const cached = this.atmoSprites.get(key);
    if (cached) return cached;
    const w = 64;
    const h = 256;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (g) {
      const grad = g.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, 'rgba(255, 236, 190, 0)');
      grad.addColorStop(0.5, 'rgba(255, 240, 200, 1)');
      grad.addColorStop(1, 'rgba(255, 236, 190, 0)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(w / 2, 0);
      g.quadraticCurveTo(w, h / 2, w / 2, h);
      g.quadraticCurveTo(0, h / 2, w / 2, 0);
      g.fill();
    }
    this.atmoSprites.set(key, c);
    return c;
  }

  /** Cache gradient lớn (quầng sáng, mặt tuyết) 1 lần để drawAtmosphere không tạo gradient mỗi frame. */
  private getRadialSprite(key: string, stops: [number, string][]): HTMLCanvasElement {
    const cached = this.atmoSprites.get(key);
    if (cached) return cached;
    const s = 256;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const g = c.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      for (const [pos, col] of stops) grad.addColorStop(pos, col);
      g.fillStyle = grad;
      g.fillRect(0, 0, s, s);
    }
    this.atmoSprites.set(key, c);
    return c;
  }

  /** Quầng sáng, cột sáng, bokeh, hào quang ngôi sao và mặt tuyết — vẽ trong toạ độ màn hình. */
  private drawAtmosphere(ctx: CanvasRenderingContext2D, cssW: number, cssH: number): void {
    const { cs, scale, tx, ty, time, worldW, worldH } = this;
    const minDim = Math.min(cssW, cssH);
    const unit = cs * scale;
    const cx = tx + (worldW / 2) * scale;
    const treeW = worldW * scale;
    const treeH = worldH * scale;
    const topY = ty;

    // Quầng sáng ấm mềm rọi từ đỉnh xuống (sprite cache sẵn)
    const beamSprite = this.getRadialSprite('beam', [
      [0, 'rgba(255, 232, 178, 0.22)'],
      [0.28, 'rgba(220, 214, 168, 0.09)'],
      [0.62, 'rgba(92, 160, 128, 0.04)'],
      [1, 'rgba(20, 60, 48, 0)'],
    ]);
    ctx.save();
    ctx.translate(cx, topY + treeH * 0.36);
    ctx.scale(0.86, 1.24);
    const beamR = treeW * 0.88;
    ctx.drawImage(beamSprite, -beamR, -beamR * 1.28, beamR * 2, beamR * 2);
    ctx.restore();

    // Quầng xanh ngọc ấm phía sau thân cây
    const glowSprite = this.getRadialSprite('glow', [
      [0, 'rgba(96, 176, 138, 0.26)'],
      [0.45, 'rgba(58, 122, 98, 0.11)'],
      [1, 'rgba(24, 68, 56, 0)'],
    ]);
    const gy = ty + treeH * 0.46;
    const glowR = Math.max(treeW, treeH) * 0.66;
    ctx.drawImage(glowSprite, cx - glowR, gy - glowR, glowR * 2, glowR * 2);

    // Bokeh trôi lơ lửng
    for (const b of this.bokeh) {
      const y = ((((b.y - time * b.speed) % 1) + 1) % 1) * cssH;
      const x = (b.x + Math.sin(time * 0.12 + b.phase) * b.drift) * cssW;
      const tw = 0.6 + 0.4 * Math.sin(time * b.twinkle + b.phase);
      this.drawSprite(ctx, b.color, x, y, b.r * minDim, b.alpha * tw);
    }

    // Hào quang + tia sáng ngôi sao trên đỉnh
    const sx = cx;
    const sy = ty + 3.3 * unit;
    const halo = 0.56 + 0.1 * Math.sin(time * 2.2);
    this.drawSprite(ctx, '#ffd27d', sx, sy, unit * 5.6, halo);
    const pulse = 0.76 + 0.24 * Math.sin(time * 2.1);
    const len = unit * (4.4 + 0.6 * pulse);
    const wid = unit * 0.24;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(Math.sin(time * 0.32) * 0.06);
    const raySprite = this.getStarRaySprite();
    const ray = (angle: number, length: number, width: number, alpha: number): void => {
      ctx.save();
      ctx.rotate(angle);
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.drawImage(raySprite, -width, -length, width * 2, length * 2);
      ctx.restore();
    };
    ray(0, len, wid, 0.7 * pulse);
    ray(Math.PI / 2, len * 1.06, wid, 0.7 * pulse);
    ray(Math.PI / 4, len * 0.46, wid * 0.72, 0.34 * pulse);
    ray(-Math.PI / 4, len * 0.46, wid * 0.72, 0.34 * pulse);
    ctx.restore();

    // Mặt tuyết sáng dịu dưới chân cây
    const snowSprite = this.getRadialSprite('snow', [
      [0, 'rgba(228, 238, 226, 0.36)'],
      [0.55, 'rgba(190, 214, 200, 0.12)'],
      [1, 'rgba(160, 190, 176, 0)'],
    ]);
    const baseY = ty + worldH * scale - unit * 0.16;
    ctx.save();
    ctx.translate(cx, baseY);
    ctx.scale(1, 0.16);
    const snowR = treeW * 0.54;
    ctx.drawImage(snowSprite, -snowR, -snowR, snowR * 2, snowR * 2);
    ctx.restore();
  }

  /** Đèn dây nhấp nháy quấn quanh các tầng cây (vẽ trong toạ độ world, sau ảnh). */
  private drawGarland(ctx: CanvasRenderingContext2D, time: number): void {
    const { cs } = this;
    for (const b of this.bulbs) {
      const tw = this.reduced ? 0.84 : 0.56 + 0.44 * Math.sin(time * b.speed + b.phase);
      const x = b.x * cs;
      const y = b.y * cs;
      this.drawSprite(ctx, b.color, x, y, b.size * 0.72 * cs, Math.min(1, b.alpha * tw * 1.15));
      ctx.fillStyle = `rgba(255, 252, 240, ${(0.72 + 0.28 * tw).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, cs * 0.06, 0, TAU);
      ctx.fill();
    }
  }

  private draw(): void {
    const { ctx, cssW, cssH, dpr, cs, cols, rows, scale, tx, ty, time } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // ---- Không khí phía sau cây ----
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this.drawAtmosphere(ctx, cssW, cssH);
    ctx.restore();

    // ---- Cây thông (toạ độ world) ----
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);
    const col0 = Math.max(0, Math.floor(-tx / scale / cs) - 1);
    const col1 = Math.min(cols - 1, Math.floor((cssW - tx) / scale / cs) + 1);
    const row0 = Math.max(0, Math.floor(-ty / scale / cs) - 1);
    const row1 = Math.min(rows - 1, Math.floor((cssH - ty) / scale / cs) + 1);
    const hl = this.highlight;
    const hover = this.hoverKey;

    for (let row = row0; row <= row1; row++) {
      for (let col = col0; col <= col1; col++) {
        const cell = this.grid.get(row * cols + col);
        if (!cell) continue;
        const px = col * cs + TILE_GAP;
        const py = row * cs + TILE_GAP;
        const size = cs - TILE_GAP * 2;
        const photo = this.photoMap.get(cell.photoId);
        const img = this.images.get(cell.photoId);
        const bw = Math.min(BORDER_W[cell.role], size / 4);
        const tileSprite = this.getTileSprite(cell, img);

        if (tileSprite) {
          ctx.drawImage(tileSprite, col * cs - 10, row * cs - 10);
        } else {
          ctx.fillStyle = 'rgba(0,0,0,0.36)';
          this.roundRect(ctx, px + 3, py + 6, size, size, TILE_RADIUS);
          ctx.fill();
          const c = photo ? photo.avgColor : [120, 140, 120];
          ctx.fillStyle = `rgb(${c[0]},${c[1]},${c[2]})`;
          this.roundRect(ctx, px, py, size, size, TILE_RADIUS);
          ctx.fill();
          ctx.strokeStyle = hexToRgba(cell.tint, BORDER_A[cell.role]);
          ctx.lineWidth = bw;
          this.roundRect(ctx, px + bw / 2, py + bw / 2, size - bw, size - bw, Math.max(2, TILE_RADIUS - bw / 2));
          ctx.stroke();
        }

        // ánh đèn nhấp nháy quanh quả châu & ngôi sao (viền kép thay shadowBlur để giữ 60fps)
        if (!this.reduced && (cell.role === 'ornament' || cell.role === 'star')) {
          const speed = cell.role === 'star' ? 2.8 : 2.2;
          const pulse = 0.5 + 0.5 * Math.sin(time * speed + cell.x * 1.7 + cell.y * 2.1);
          const gx = px + bw / 2;
          const gy = py + bw / 2;
          const gs = size - bw;
          const gr = Math.max(2, TILE_RADIUS - bw / 2);
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          this.roundRect(ctx, gx, gy, gs, gs, gr);
          ctx.strokeStyle = hexToRgba(cell.tint, 0.08 + 0.14 * pulse);
          ctx.lineWidth = bw + 8 + pulse * 6;
          ctx.stroke();
          ctx.strokeStyle = hexToRgba(cell.tint, 0.18 + 0.34 * pulse);
          ctx.lineWidth = bw + 2 + pulse * 2;
          ctx.stroke();
          ctx.restore();
        }

        // dấu tích ảnh đã xem
        if (this.visited.has(cell.photoId)) {
          this.drawCheck(ctx, px + size - 15, py + 15, 9.5);
        }

        // hover
        if (hover === `${cell.x},${cell.y}`) {
          ctx.strokeStyle = 'rgba(250,246,238,0.95)';
          ctx.lineWidth = 3;
          this.roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, TILE_RADIUS - 1);
          ctx.stroke();
        }

        // highlight ô vừa bay tới
        if (hl && hl.x === cell.x && hl.y === cell.y) {
          const p = 0.55 + 0.45 * Math.sin(time * 7);
          ctx.strokeStyle = `rgba(250,246,238,${(0.65 + 0.35 * p).toFixed(3)})`;
          ctx.lineWidth = 4 + p * 3;
          this.roundRect(ctx, px - 4, py - 4, size + 8, size + 8, TILE_RADIUS + 4);
          ctx.stroke();
        }
      }
    }

    // đèn dây quấn quanh các tầng
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this.drawGarland(ctx, time);
    ctx.restore();

    ctx.restore();

    // ---- Tuyết rơi nhẹ khắp màn hình ----
    for (const f of this.flakes) {
      const tw = 0.7 + 0.3 * Math.sin(time * 2 + f.phase);
      ctx.fillStyle = `rgba(255,255,255,${(f.alpha * tw).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(f.x * cssW, f.y * cssH, f.r, 0, TAU);
      ctx.fill();
    }
  }

  destroy(): void {
    this.setActive(false);
    window.clearTimeout(this.tipTimer);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointermove', this.onHoverMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.sprites.clear();
    this.tileSprites.clear();
    this.atmoSprites.clear();
  }
}
