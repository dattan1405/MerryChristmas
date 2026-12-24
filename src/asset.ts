/** Resolve đường dẫn tương đối trong manifest (vd. "assets/full/x.webp") theo base hiện tại. */
export function assetUrl(path: string): string {
  return new URL(path, document.baseURI).href;
}

export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
