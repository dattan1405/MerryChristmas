import { prefersReducedMotion } from '../asset';

export interface FrostOptions {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  fxCanvas: HTMLCanvasElement;
  skipBtn: HTMLButtonElement;
  onFirstInteraction: () => void;
  onProgress?: (ratio: number) => void;
  onComplete: () => void;
}

interface Sparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
}

const REVEAL_THRESHOLD = 0.65;
const PROGRESS_W = 64;
const PROGRESS_H = 36;

export class FrostReveal {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly fxCtx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private erasing = false;
  private lastPoint: { x: number; y: number } | null = null;
  private sparkles: Sparkle[] = [];
  private raf = 0;
  private complete = false;
  private firstInteractionFired = false;
  private lastCheck = 0;
  private lastFrame = 0;
  private readonly progressCanvas: HTMLCanvasElement;
  private readonly progressCtx: CanvasRenderingContext2D;
  private reduced = false;

  constructor(private readonly opts: FrostOptions) {
    const ctx = opts.canvas.getContext('2d', { willReadFrequently: false });
    const fxCtx = opts.fxCanvas.getContext('2d');
    if (!ctx || !fxCtx) throw new Error('Canvas 2D không được hỗ trợ');
    this.ctx = ctx;
    this.fxCtx = fxCtx;
    this.progressCanvas = document.createElement('canvas');
    this.progressCanvas.width = PROGRESS_W;
    this.progressCanvas.height = PROGRESS_H;
    const pctx = this.progressCanvas.getContext('2d', { willReadFrequently: true });
    if (!pctx) throw new Error('Canvas 2D không được hỗ trợ');
    this.progressCtx = pctx;
    this.reduced = prefersReducedMotion();

    this.resize();
    this.drawFrost();

    window.addEventListener('resize', this.onResize);
    opts.canvas.addEventListener('pointerdown', this.onPointerDown);
    opts.canvas.addEventListener('pointermove', this.onPointerMove);
    opts.canvas.addEventListener('pointerup', this.onPointerEnd);
    opts.canvas.addEventListener('pointercancel', this.onPointerEnd);
    opts.canvas.addEventListener('pointerleave', this.onPointerEnd);
    opts.skipBtn.addEventListener('click', this.onSkip);

    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private onResize = (): void => {
    if (this.complete) return;
    const nw = Math.max(1, window.innerWidth);
    const nh = Math.max(1, window.innerHeight);
    if (nw === this.w && nh === this.h) return;

    // Giữ lại lớp sương và vùng đã lau để không reset tiến độ khi xoay máy / đổi kích thước.
    const prevW = this.opts.canvas.width;
    const prevH = this.opts.canvas.height;
    const snapshot = document.createElement('canvas');
    snapshot.width = prevW;
    snapshot.height = prevH;
    const sctx = snapshot.getContext('2d');
    const copied = Boolean(sctx && prevW > 0 && prevH > 0);
    if (copied && sctx) {
      sctx.drawImage(this.opts.canvas, 0, 0);
    }

    this.resize();

    if (copied) {
      const { ctx, w, h, dpr } = this;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(snapshot, 0, 0, w, h);
    } else {
      this.drawFrost();
    }
    this.lastCheck = 0;
  };

  private resize(): void {
    this.w = Math.max(1, window.innerWidth);
    this.h = Math.max(1, window.innerHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [this.opts.canvas, this.opts.fxCanvas]) {
      c.width = Math.round(this.w * this.dpr);
      c.height = Math.round(this.h * this.dpr);
    }
  }

  /** Vẽ lớp sương tuyết bán đục (không phải blur thật) lên canvas. */
  private drawFrost(): void {
    const { ctx, w, h, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);

    // Nền băng giá
    const base = ctx.createLinearGradient(0, 0, w * 0.35, h);
    base.addColorStop(0, '#f4f9ff');
    base.addColorStop(0.45, '#dcebfa');
    base.addColorStop(1, '#b9d4ee');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    // Mảng sương trắng mềm (giả lập hơi lạnh đọng trên kính)
    const blobs = 26;
    for (let i = 0; i < blobs; i++) {
      const rx = this.rand(i * 7.13 + 1) * w;
      const ry = this.rand(i * 3.71 + 2) * h;
      const r = (0.12 + this.rand(i * 5.19 + 3) * 0.28) * Math.max(w, h);
      const g = ctx.createRadialGradient(rx, ry, 0, rx, ry, r);
      const a = 0.16 + this.rand(i * 2.33 + 4) * 0.22;
      g.addColorStop(0, `rgba(255,255,255,${a.toFixed(3)})`);
      g.addColorStop(0.6, `rgba(240,248,255,${(a * 0.45).toFixed(3)})`);
      g.addColorStop(1, 'rgba(240,248,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(rx, ry, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hạt băng li ti
    const grains = Math.round((w * h) / 2600);
    for (let i = 0; i < grains; i++) {
      const x = this.rand(i * 1.37 + 11) * w;
      const y = this.rand(i * 2.91 + 17) * h;
      const r = 0.6 + this.rand(i * 4.1 + 5) * 1.8;
      const alpha = 0.25 + this.rand(i * 6.7 + 9) * 0.5;
      ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Họa tiết bông tuyết nhẹ
    const flakes = Math.round((w * h) / 16000);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const glyphs = ['❄', '❅', '❆', '✻', '✼'];
    for (let i = 0; i < flakes; i++) {
      const x = this.rand(i * 8.41 + 23) * w;
      const y = this.rand(i * 5.77 + 29) * h;
      const size = 10 + this.rand(i * 3.17 + 31) * 26;
      const rot = (this.rand(i * 9.3 + 37) - 0.5) * 0.9;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.font = `${size.toFixed(1)}px "Segoe UI Symbol", "Apple Symbols", sans-serif`;
      ctx.fillStyle = `rgba(255,255,255,${(0.35 + this.rand(i * 4.07 + 41) * 0.4).toFixed(3)})`;
      ctx.fillText(glyphs[i % glyphs.length], 0, 0);
      ctx.restore();
    }

    // Viền băng đọng ở mép màn hình
    const edge = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.32,
      w / 2,
      h / 2,
      Math.hypot(w, h) * 0.55,
    );
    edge.addColorStop(0, 'rgba(255,255,255,0)');
    edge.addColorStop(0.72, 'rgba(236,246,255,0.35)');
    edge.addColorStop(1, 'rgba(255,255,255,0.82)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);
  }

  private rand(seed: number): number {
    const s = Math.sin(seed * 12.9898) * 43758.5453;
    return s - Math.floor(s);
  }

  private getBrushRadius(): number {
    return Math.min(this.w, this.h) < 640 ? 44 : 64;
  }

  private fireFirstInteraction(): void {
    if (this.firstInteractionFired) return;
    this.firstInteractionFired = true;
    this.opts.onFirstInteraction();
  }

  private toLocal(e: PointerEvent): { x: number; y: number } {
    const rect = this.opts.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.complete) return;
    this.fireFirstInteraction();
    this.erasing = true;
    this.lastPoint = this.toLocal(e);
    try {
      this.opts.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    this.stampBrush(this.lastPoint.x, this.lastPoint.y);
    this.spawnSparkles(this.lastPoint.x, this.lastPoint.y, 8);
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.erasing || this.complete) return;
    const p = this.toLocal(e);
    if (this.lastPoint) {
      const dx = p.x - this.lastPoint.x;
      const dy = p.y - this.lastPoint.y;
      const dist = Math.hypot(dx, dy);
      const step = Math.max(4, this.getBrushRadius() * 0.28);
      const n = Math.max(1, Math.ceil(dist / step));
      for (let i = 1; i <= n; i++) {
        this.stampBrush(this.lastPoint.x + (dx * i) / n, this.lastPoint.y + (dy * i) / n);
      }
      if (dist > 2) this.spawnSparkles(p.x, p.y, dist > 24 ? 4 : 1);
    } else {
      this.stampBrush(p.x, p.y);
    }
    this.lastPoint = p;
  };

  private onPointerEnd = (): void => {
    this.erasing = false;
    this.lastPoint = null;
  };

  private onSkip = (): void => {
    this.fireFirstInteraction();
    this.finish();
  };

  private stampBrush(x: number, y: number): void {
    const { ctx } = this;
    const r = this.getBrushRadius();
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.96)');
    g.addColorStop(0.82, 'rgba(0,0,0,0.55)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private spawnSparkles(x: number, y: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = 20 + Math.random() * 90;
      const maxLife = 0.45 + Math.random() * 0.55;
      this.sparkles.push({
        x,
        y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 30,
        life: 0,
        maxLife,
        size: 1.4 + Math.random() * 3.2,
      });
    }
    if (this.sparkles.length > 420) this.sparkles.splice(0, this.sparkles.length - 420);
  }

  private tick = (now: number): void => {
    if (this.complete) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;

    // Vẽ hạt tuyết bay ra ở canvas phụ
    const fxc = this.fxCtx;
    fxc.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    fxc.clearRect(0, 0, this.w, this.h);
    if (!this.reduced && this.sparkles.length) {
      for (let i = this.sparkles.length - 1; i >= 0; i--) {
        const s = this.sparkles[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          this.sparkles.splice(i, 1);
          continue;
        }
        s.vy += 160 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        const k = 1 - s.life / s.maxLife;
        fxc.globalAlpha = k * 0.9;
        fxc.fillStyle = '#ffffff';
        fxc.beginPath();
        fxc.arc(s.x, s.y, s.size * (0.6 + k * 0.5), 0, Math.PI * 2);
        fxc.fill();
      }
      fxc.globalAlpha = 1;
    }

    // Kiểm tra tiến độ mỗi ~250ms
    if (!this.erasing && this.sparkles.length === 0) {
      // vẫn kiểm tra định kỳ nhẹ
    }
    if (now - this.lastCheck > 220) {
      this.lastCheck = now;
      const ratio = this.computeRevealed();
      this.opts.onProgress?.(ratio);
      if (ratio >= REVEAL_THRESHOLD) {
        this.finish();
        return;
      }
    }

    this.raf = requestAnimationFrame(this.tick);
  };

  private computeRevealed(): number {
    const p = this.progressCtx;
    p.clearRect(0, 0, PROGRESS_W, PROGRESS_H);
    p.drawImage(this.opts.canvas, 0, 0, PROGRESS_W, PROGRESS_H);
    const data = p.getImageData(0, 0, PROGRESS_W, PROGRESS_H).data;
    let erased = 0;
    const total = PROGRESS_W * PROGRESS_H;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 32) erased++;
    }
    return erased / total;
  }

  private finish(): void {
    if (this.complete) return;
    this.complete = true;
    cancelAnimationFrame(this.raf);
    const fxc = this.fxCtx;
    fxc.setTransform(1, 0, 0, 1, 0, 0);
    fxc.clearRect(0, 0, this.opts.fxCanvas.width, this.opts.fxCanvas.height);
    this.opts.onProgress?.(1);
    this.opts.root.classList.add('done');
    this.opts.onComplete();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    const c = this.opts.canvas;
    c.removeEventListener('pointerdown', this.onPointerDown);
    c.removeEventListener('pointermove', this.onPointerMove);
    c.removeEventListener('pointerup', this.onPointerEnd);
    c.removeEventListener('pointercancel', this.onPointerEnd);
    c.removeEventListener('pointerleave', this.onPointerEnd);
    this.opts.skipBtn.removeEventListener('click', this.onSkip);
  }
}
