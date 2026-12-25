import Matter from 'matter-js';
import type { Manifest, Photo } from '../types';
import { assetUrl, prefersReducedMotion } from '../asset';

const { Engine, Composite, Bodies, Body, Mouse, MouseConstraint, Query } = Matter;

const WORLD = 600;
const CX = WORLD / 2;
const CY = WORLD / 2;
const INNER_R = 286;
const MAX_PHOTOS = 26;

export interface SnowglobeOptions {
  stage: HTMLElement;
  manifest: Manifest;
  onOpenPhoto: (photoId: string) => void;
}

interface PhotoBody {
  body: Matter.Body;
  photo: Photo;
  kind: 'ornament' | 'polaroid';
  radius: number;
  img: HTMLImageElement;
  loaded: boolean;
  sprite?: HTMLCanvasElement;
  spriteHalf?: number;
}

interface DecoBody {
  body: Matter.Body;
  emoji: string;
  radius: number;
}

interface Flake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  phase: number;
  front: boolean;
}

const DECOS = ['❄️', '🎁', '🍬', '🔔', '🎄', '⭐'];

export type SnowMode = 'light' | 'normal' | 'storm';
const SNOW_RATIO: Record<SnowMode, number> = { light: 0.38, normal: 0.68, storm: 1 };
const SNOW_FALL: Record<SnowMode, number> = { light: 0.78, normal: 1, storm: 1.55 };
const SNOW_SWAY: Record<SnowMode, number> = { light: 8, normal: 10, storm: 22 };
export class Snowglobe {
  private readonly engine: Matter.Engine;
  private readonly canvas: HTMLCanvasElement;
  private readonly snowCanvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly snowCtx: CanvasRenderingContext2D;
  private readonly dpr: number;
  private readonly photoBodies: PhotoBody[] = [];
  private readonly decoBodies: DecoBody[] = [];
  private readonly flakes: Flake[] = [];
  private readonly reduced = prefersReducedMotion();
  private mouseConstraint: Matter.MouseConstraint | null = null;

  private active = false;
  private raf = 0;
  private lastTime = 0;
  private acc = 0;
  private time = 0;
  private motionEnabled = false;
  private lastMotionShake = 0;
  private downInfo: { x: number; y: number; t: number } | null = null;

  private snowMode: SnowMode = 'normal';

  private visited: Set<string> = new Set();

  private readonly opts: SnowglobeOptions;

  constructor(opts: SnowglobeOptions) {
    this.opts = opts;

    const shell = document.createElement('div');
    shell.className = 'globe-shell';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'globe-canvas';
    this.canvas.setAttribute('aria-label', 'Quả cầu tuyết chứa ảnh kỷ niệm — kéo, ném hoặc bấm vào ảnh');
    this.snowCanvas = document.createElement('canvas');
    this.snowCanvas.className = 'globe-snow';
    this.snowCanvas.setAttribute('aria-hidden', 'true');
    const glass = document.createElement('div');
    glass.className = 'globe-glass';
    glass.setAttribute('aria-hidden', 'true');
    shell.append(this.canvas, this.snowCanvas, glass);
    opts.stage.appendChild(shell);

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const c of [this.canvas, this.snowCanvas]) {
      c.width = Math.round(WORLD * this.dpr);
      c.height = Math.round(WORLD * this.dpr);
    }
    const ctx = this.canvas.getContext('2d');
    const sctx = this.snowCanvas.getContext('2d');
    if (!ctx || !sctx) throw new Error('Canvas 2D không được hỗ trợ');
    this.ctx = ctx;
    this.snowCtx = sctx;

    this.engine = Engine.create();
    this.engine.gravity.y = 1;
    const world = this.engine.world;

    this.createWalls(world);
    this.createPhotos(world, opts.manifest);
    this.createDecos(world);
    this.createMouse(world);
    this.createFlakes();

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
  }

  private createWalls(world: Matter.World): void {
    const segments = 56;
    const thickness = 40;
    const dist = INNER_R + thickness / 2 - 2;
    const len = (2 * Math.PI * (INNER_R + thickness / 2)) / segments + 14;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const seg = Bodies.rectangle(
        CX + Math.cos(a) * dist,
        CY + Math.sin(a) * dist,
        len,
        thickness,
        {
          isStatic: true,
          angle: a + Math.PI / 2,
          restitution: 0.5,
          friction: 0.02,
          label: 'wall',
        },
      );
      Composite.add(world, seg);
    }
  }

  private createPhotos(world: Matter.World, manifest: Manifest): void {
    const all = manifest.photos;
    if (!all.length) return;
    let chosen: Photo[];
    if (all.length <= MAX_PHOTOS) {
      chosen = all.slice();
    } else {
      chosen = [];
      for (let i = 0; i < MAX_PHOTOS; i++) {
        chosen.push(all[Math.floor((i * all.length) / MAX_PHOTOS)]);
      }
    }

    chosen.forEach((photo, i) => {
      const kind: 'ornament' | 'polaroid' = i % 3 === 2 ? 'polaroid' : 'ornament';
      const baseR = kind === 'polaroid' ? 37 : 36;
      const radius = baseR + (i % 3) * 2;
      const col = i % 5;
      const row = Math.floor(i / 5);
      const x = CX + (col - 2) * 64 + ((i * 37) % 17) - 8;
      const y = 78 + row * 66 + ((i * 53) % 15) - 7;
      const body = Bodies.circle(x, y, radius, {
        restitution: 0.55,
        friction: 0.02,
        frictionAir: 0.006,
        density: 0.0012,
        angle: (i * 0.7) % (Math.PI * 2),
        label: 'photo',
      });
      Body.setAngularVelocity(body, ((i % 5) - 2) * 0.01);
      Composite.add(world, body);

      const img = new Image();
      img.decoding = 'async';
      const pb: PhotoBody = { body, photo, kind, radius, img, loaded: false };
      img.onload = () => {
        pb.loaded = true;
        pb.sprite = this.buildPhotoSprite(pb);
      };
      img.src = assetUrl(photo.thumb);
      this.photoBodies.push(pb);
    });
  }

  private createDecos(world: Matter.World): void {
    for (let i = 0; i < 10; i++) {
      const emoji = DECOS[i % DECOS.length];
      const radius = 15 + (i % 4) * 2.5;
      const ang = i * 2.399963 + 0.4;
      const d = 105 + (i % 3) * 58;
      const x = CX + Math.cos(ang) * d;
      const y = CY + Math.sin(ang) * d * 0.85;
      const body = Bodies.circle(x, y, radius, {
        restitution: 0.62,
        friction: 0.01,
        frictionAir: 0.008,
        density: 0.0007,
        angle: (i * 0.9) % (Math.PI * 2),
        label: 'deco',
      });
      Composite.add(world, body);
      this.decoBodies.push({ body, emoji, radius });
    }
  }

  private createMouse(world: Matter.World): void {
    const mouse = Mouse.create(this.canvas as unknown as HTMLElement);
    // Canvas backing store = WORLD * dpr nên Matter phải chia thêm cho dpr để ra toạ độ world.
    // (Để pixelRatio = 1 thì trên màn hình DPR > 1 như điện thoại, toạ độ kéo bị lệch gấp dpr lần
    // và không chạm được vào ảnh nào.)
    mouse.pixelRatio = this.dpr;
    const mc = MouseConstraint.create(this.engine, {
      mouse,
      constraint: { stiffness: 0.18, damping: 0.08 },
    });
    this.mouseConstraint = mc;
    Composite.add(world, mc);
  }

  private createFlakes(): void {
    const count = this.reduced ? 30 : 96;
    for (let i = 0; i < count; i++) {
      const f: Flake = {
        x: CX,
        y: CY,
        vx: 0,
        vy: 0,
        r: 0,
        alpha: 0,
        phase: 0,
        front: i % 2 === 0,
      };
      this.resetFlake(f, true);
      this.flakes.push(f);
    }
  }

  private resetFlake(f: Flake, initial: boolean): void {
    const maxDx = INNER_R - 12;
    const dx = (Math.random() * 2 - 1) * maxDx;
    const edgeY = Math.sqrt(Math.max(0, INNER_R * INNER_R - dx * dx));
    f.x = CX + dx;
    f.y = initial ? CY + (Math.random() * 2 - 1) * edgeY * 0.96 : CY - edgeY + Math.random() * 36;
    f.vx = (Math.random() - 0.5) * 16;
    f.vy = 14 + Math.random() * 34;
    f.r = 1.4 + Math.random() * 2.6;
    f.alpha = 0.45 + Math.random() * 0.45;
    f.phase = Math.random() * Math.PI * 2;
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      this.lastTime = performance.now();
      this.acc = 0;
      this.raf = requestAnimationFrame(this.tick);
    } else {
      cancelAnimationFrame(this.raf);
      if (this.mouseConstraint) this.mouseConstraint.constraint.bodyB = null;
    }
  }

  /** Gọi khi bấm nút "Lắc quả cầu tuyết" (đây là cử chỉ người dùng nên xin quyền được). */
  shake(): void {
    void this.ensureMotionPermission();
    this.doShake();
  }
  private activeFlakeCount(): number {
    const ratio = SNOW_RATIO[this.snowMode];
    return Math.max(8, Math.round(this.flakes.length * ratio));
  }
  setSnowMode(mode: SnowMode): void {
    if (this.snowMode === mode) return;
    this.snowMode = mode;
    if (mode === 'storm') {
      // Một đợt gió nhẹ để người dùng thấy ngay sự thay đổi
      const count = this.activeFlakeCount();
      for (let i = 0; i < count; i++) {
        const f = this.flakes[i];
        f.vx = (Math.random() - 0.5) * 190;
        f.vy = -(30 + Math.random() * 130);
      }
    }
  }
  setVisited(ids: Set<string>): void {
    this.visited = ids;
  }

  private async ensureMotionPermission(): Promise<void> {
    if (this.motionEnabled) return;
    if (typeof window.DeviceMotionEvent === 'undefined') return;
    const DME = window.DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof DME.requestPermission === 'function') {
      try {
        const res = await DME.requestPermission();
        if (res === 'granted') this.enableMotion();
      } catch {
        /* người dùng từ chối hoặc không hỗ trợ */
      }
    } else {
      this.enableMotion();
    }
  }

  private enableMotion(): void {
    if (this.motionEnabled) return;
    this.motionEnabled = true;
    window.addEventListener('devicemotion', this.onDeviceMotion);
  }

  private onDeviceMotion = (e: DeviceMotionEvent): void => {
    if (!this.active) return;
    const acc = e.accelerationIncludingGravity;
    if (!acc || acc.x == null || acc.y == null || acc.z == null) return;
    const mag = Math.hypot(acc.x, acc.y, acc.z);
    const now = performance.now();
    if (mag > 24 && now - this.lastMotionShake > 1200) {
      this.lastMotionShake = now;
      this.doShake();
    }
  };

  private doShake(): void {
    const all = [...this.photoBodies, ...this.decoBodies];
    for (const item of all) {
      const b = item.body;
      Body.setVelocity(b, {
        x: (Math.random() - 0.5) * 30,
        y: -(8 + Math.random() * 22),
      });
      Body.setAngularVelocity(b, (Math.random() - 0.5) * 0.45);
    }
    for (const f of this.flakes) {
      f.vx = (Math.random() - 0.5) * 260;
      f.vy = -(90 + Math.random() * 240);
      if (this.reduced) f.vy *= 0.4;
    }
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.downInfo = { x: e.clientX, y: e.clientY, t: performance.now() };
  };

  private onPointerCancel = (): void => {
    this.downInfo = null;
  };

  private onPointerUp = (e: PointerEvent): void => {
    const down = this.downInfo;
    this.downInfo = null;
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const dt = performance.now() - down.t;
    if (moved > 8 || dt > 450) return;

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const wx = ((e.clientX - rect.left) / rect.width) * WORLD;
    const wy = ((e.clientY - rect.top) / rect.height) * WORLD;
    const hits = Query.point(
      this.photoBodies.map((pb) => pb.body),
      { x: wx, y: wy },
    );
    if (hits.length) {
      const hit = this.photoBodies.find((pb) => pb.body === hits[0]);
      if (hit) this.opts.onOpenPhoto(hit.photo.id);
    }
  };

  private tick = (now: number): void => {
    if (!this.active) return;
    const dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.time += dt;

    this.acc += dt;
    let steps = 0;
    while (this.acc >= 1 / 60 && steps < 4) {
      Engine.update(this.engine, 1000 / 60);
      this.acc -= 1 / 60;
      steps++;
    }
    if (steps === 4) this.acc = 0;

    this.updateFlakes(dt);
    this.render();
    this.raf = requestAnimationFrame(this.tick);
  };

  private updateFlakes(dt: number): void {
    const t = this.time;
    const fall = this.reduced ? 0.6 : SNOW_FALL[this.snowMode];
    const sway = SNOW_SWAY[this.snowMode];
    const maxFall = 95 * fall;
    const count = this.activeFlakeCount();
    for (let i = 0; i < this.flakes.length; i++) {
      const f = this.flakes[i];
      if (i >= count) continue;
      f.vy += 10 * dt; // trọng lực nhẹ
      if (f.vy > maxFall && f.vy > 0) f.vy = maxFall;
      f.x += (f.vx + Math.sin(t * 0.9 + f.phase) * sway) * dt;
      f.y += f.vy * dt;
      const dx = f.x - CX;
      const dy = f.y - CY;
      const inCircle = dx * dx + dy * dy < (INNER_R - 4) * (INNER_R - 4);
      if (f.y > CY + INNER_R || !inCircle) {
        if (f.y > CY + 40 || !inCircle) this.resetFlake(f, false);
      }
    }
  }

  private render(): void {
    const ctx = this.ctx;
    const t = this.time;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, WORLD, WORLD);

    // Tuyết lớp sau (vẽ trước ảnh)
    this.snowCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.snowCtx.clearRect(0, 0, WORLD, WORLD);
    this.drawFlakes(this.snowCtx, t, false);
    for (const pb of this.photoBodies) this.drawPhoto(ctx, pb);
    for (const db of this.decoBodies) this.drawDeco(ctx, db);
    // Tuyết lớp trước (vẽ đè lên ảnh)
    this.drawFlakes(this.snowCtx, t, true);
  }

  private drawFlakes(ctx: CanvasRenderingContext2D, t: number, front: boolean): void {
    if (front && this.reduced) return;
    const count = this.activeFlakeCount();
    for (let i = 0; i < count; i++) {
      const f = this.flakes[i];
      if (f.front !== front) continue;
      const tw = 0.75 + 0.25 * Math.sin(t * 2 + f.phase);
      const a = f.alpha * tw * (front ? 1 : 0.6);
      const r = front ? f.r * 1.35 : f.r;
      ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Vẽ sẵn quả châu / polaroid vào offscreen canvas 1 lần để vòng lặp 60fps chỉ còn 1 drawImage. */
  private buildPhotoSprite(pb: PhotoBody): HTMLCanvasElement | undefined {
    const { kind, radius, img } = pb;
    const half = Math.ceil(radius + 22);
    pb.spriteHalf = half;
    const c = document.createElement('canvas');
    c.width = Math.round(half * 2 * this.dpr);
    c.height = Math.round(half * 2 * this.dpr);
    const ctx = c.getContext('2d');
    if (!ctx) return undefined;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, half * this.dpr, half * this.dpr);
    this.paintPhoto(ctx, kind, radius, img, true);
    return c;
  }

  private paintPhoto(
    ctx: CanvasRenderingContext2D,
    kind: 'ornament' | 'polaroid',
    radius: number,
    img: HTMLImageElement,
    loaded: boolean,
  ): void {
    if (kind === 'ornament') {
      const r = radius;
      // Bóng đổ mềm (không dùng shadowBlur trong loop)
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.beginPath();
      ctx.arc(0, 4, r + 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff7e0';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      // Ảnh được cắt tròn bên trong quả châu
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, r - 3, 0, Math.PI * 2);
      ctx.clip();
      if (loaded) {
        ctx.drawImage(img, -r, -r, r * 2, r * 2);
      } else {
        const g = ctx.createLinearGradient(-r, -r, r, r);
        g.addColorStop(0, '#c9d8ef');
        g.addColorStop(1, '#8fa9cc');
        ctx.fillStyle = g;
        ctx.fillRect(-r, -r, r * 2, r * 2);
      }
      // Highlight thuỷ tinh rất nhẹ để không làm nhạt màu ảnh
      const gloss = ctx.createRadialGradient(-r * 0.4, -r * 0.45, 0, -r * 0.4, -r * 0.45, r * 0.75);
      gloss.addColorStop(0, 'rgba(255,255,255,0.2)');
      gloss.addColorStop(0.5, 'rgba(255,255,255,0.03)');
      gloss.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gloss;
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.restore();

      // Viền vàng
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#f6c85a';
      ctx.beginPath();
      ctx.arc(0, 0, r - 2.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(0, 0, r - 0.6, 0, Math.PI * 2);
      ctx.stroke();

      // Nắp treo
      ctx.fillStyle = '#d9b36a';
      this.roundRect(ctx, -7, -r - 8, 14, 10, 3);
      ctx.fill();
      ctx.strokeStyle = '#d9b36a';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, -r - 11, 4.2, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const half = radius * 0.98;
      const size = half * 2;
      // Dây treo đỏ trắng
      ctx.strokeStyle = '#d62839';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-6, -half);
      ctx.quadraticCurveTo(0, -half - 16, 6, -half);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3.5, 4]);
      ctx.beginPath();
      ctx.moveTo(-6, -half);
      ctx.quadraticCurveTo(0, -half - 16, 6, -half);
      ctx.stroke();
      ctx.setLineDash([]);

      // Bóng đổ mềm (không dùng shadowBlur trong loop)
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      this.roundRect(ctx, -half - 2, -half + 4, size + 4, size + 2, 8);
      ctx.fill();
      ctx.fillStyle = '#fffaf0';
      this.roundRect(ctx, -half, -half, size, size, 6);
      ctx.fill();

      const margin = 5;
      const pw = size - margin * 2;
      const ph = size - margin - 20;
      ctx.save();
      this.roundRect(ctx, -half + margin, -half + margin, pw, ph, 3);
      ctx.clip();
      if (loaded) {
        this.drawCover(ctx, img, -half + margin, -half + margin, pw, ph);
      } else {
        ctx.fillStyle = '#c9d8ef';
        ctx.fillRect(-half + margin, -half + margin, pw, ph);
      }
      ctx.restore();

      // Trái tim nhỏ ở viền dưới
      ctx.fillStyle = '#d62839';
      ctx.font = '13px "Segoe UI Symbol", "Apple Symbols", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('♥', 0, half - 11);
    }
  }

  private drawPhoto(ctx: CanvasRenderingContext2D, pb: PhotoBody): void {
    const { body, kind, radius, img, loaded, sprite, spriteHalf } = pb;
    ctx.save();
    ctx.translate(body.position.x, body.position.y);
    ctx.rotate(body.angle);

    if (sprite && spriteHalf) {
      ctx.drawImage(sprite, -spriteHalf, -spriteHalf, spriteHalf * 2, spriteHalf * 2);
    } else {
      this.paintPhoto(ctx, kind, radius, img, loaded);
    }

    if (this.visited.has(pb.photo.id)) {
      if (kind === 'ornament') {
        this.drawSeenBadge(ctx, radius * 0.74, -radius * 0.74, 8);
      } else {
        const half = radius * 0.98;
        this.drawSeenBadge(ctx, half - 12, -half + 14, 8);
      }
    }

    ctx.restore();
  }

  private drawSeenBadge(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.arc(x, y + 1, r + 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f2ecdf';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,59,49,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = '#143b31';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x - r * 0.42, y + 0.5);
    ctx.lineTo(x - r * 0.08, y + r * 0.36);
    ctx.lineTo(x + r * 0.46, y - r * 0.34);
    ctx.stroke();
    ctx.restore();
  }

  private drawDeco(ctx: CanvasRenderingContext2D, db: DecoBody): void {
    const { body, emoji, radius } = db;
    ctx.save();
    ctx.translate(body.position.x, body.position.y);
    ctx.rotate(body.angle);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `${Math.round(radius * 1.5)}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 0, 1);
    ctx.restore();
  }

  private drawCover(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void {
    const iw = img.naturalWidth || 1;
    const ih = img.naturalHeight || 1;
    const target = dw / dh;
    const src = iw / ih;
    let sw = iw;
    let sh = ih;
    let sx = 0;
    let sy = 0;
    if (src > target) {
      sw = ih * target;
      sx = (iw - sw) / 2;
    } else {
      sh = iw / target;
      sy = (ih - sh) / 2;
    }
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  destroy(): void {
    this.setActive(false);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    if (this.motionEnabled) {
      window.removeEventListener('devicemotion', this.onDeviceMotion);
      this.motionEnabled = false;
    }
    this.photoBodies.forEach((pb) => {
      pb.sprite = undefined;
    });
    Composite.clear(this.engine.world, false);
    Engine.clear(this.engine);
  }
}
