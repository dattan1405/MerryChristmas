export type MosaicRole = 'star' | 'leaves' | 'ornament' | 'trunk';

export interface Photo {
  id: string;
  thumb: string;
  full: string;
  depth: string;
  avgColor: [number, number, number];
  caption: string;
}

export interface MosaicCell {
  x: number;
  y: number;
  photoId: string;
  tint: string;
  role: MosaicRole;
}

export interface Mosaic {
  cols: number;
  rows: number;
  cellSize: number;
  cells: MosaicCell[];
}

export interface Story {
  year: string;
  frostTitle: string;
  frostSub: string;
  globeTitle: string;
  globeLead: string;
  treeTitle: string;
  treeLead: string;
  cardClosing: string;
  signature: string;
}

export const DEFAULT_STORY: Story = {
  year: '2026',
  frostTitle: 'Một món quà nhỏ',
  frostSub: 'Có một điều ước đang ngủ sau lớp sương. Lau nhẹ để đánh thức nhé.',
  globeTitle: 'Quả cầu kỷ niệm',
  globeLead:
    'Nơi giữ những khoảnh khắc bé nhỏ. Hãy lắc nhẹ để tuyết rơi, kéo một tấm ảnh và chạm vào nó để bước vào chiều sâu.',
  treeTitle: 'Cây thông kỷ niệm',
  treeLead:
    'Mỗi ô ảnh là một khoảnh khắc, xếp lại thành một mùa Giáng Sinh. Cuộn để soi gần, kéo để ngắm trọn và chạm để mở.',
  cardClosing: 'Cảm ơn bạn đã là một phần của những kỷ niệm này.',
  signature: 'Merry Christmas & Happy New Year',
};

export interface Manifest {
  version?: number;
  title: string;
  recipientName: string;
  greeting: string;
  story?: Partial<Story>;
  /** Đường dẫn tương đối tới nhạc nền (rỗng nếu dùng hộp nhạc Web Audio tích hợp). */
  audio?: string;
  photos: Photo[];
  mosaic: Mosaic;
}

export function resolveStory(manifest: Manifest): Story {
  const raw = manifest.story ?? {};
  const out = { ...DEFAULT_STORY };
  (Object.keys(out) as (keyof Story)[]).forEach((key) => {
    const value = raw[key];
    if (typeof value === 'string' && value.trim()) out[key] = value;
  });
  return out;
}
