#!/usr/bin/env python3
"""
Preprocess ảnh cho web quà tặng Giáng Sinh.

- Đọc ảnh gốc trong raw_photos/ (không bao giờ sửa/xóa ảnh gốc).
- Xuất public/assets/full (max 1080px, webp q85), thumbs (128x128 webp q80),
  depth (depth map grayscale lossless, 0 = xa, 255 = gần).
- Sinh mosaic cây thông Noel (CIELAB matching) + public/assets/manifest.json.
- Incremental: ảnh chưa đổi thì bỏ qua; giữ nguyên caption/recipientName/greeting
  người dùng đã sửa trong manifest.json.
- Nếu raw_photos/ trống: tạo ảnh placeholder trong scripts/placeholder_photos/
  để test ngay (không ghi vào raw_photos/).

Cách dùng:
    python scripts/preprocess.py            # xử lý incremental
    python scripts/preprocess.py --force    # xử lý lại toàn bộ
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
from collections import defaultdict, deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

try:  # ảnh .heic từ iPhone (tùy chọn)
    import pillow_heif

    pillow_heif.register_heif_opener()
    HEIF_OK = True
except Exception:  # pragma: no cover
    HEIF_OK = False


# ----------------------------------------------------------------------------
# Cấu hình
# ----------------------------------------------------------------------------

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "raw_photos"
PUBLIC_DIR = ROOT / "public"
ASSETS_DIR = PUBLIC_DIR / "assets"
FULL_DIR = ASSETS_DIR / "full"
DEPTH_DIR = ASSETS_DIR / "depth"
THUMB_DIR = ASSETS_DIR / "thumbs"
MANIFEST_PATH = ASSETS_DIR / "manifest.json"

SCRIPT_DIR = Path(__file__).resolve().parent
STATE_PATH = SCRIPT_DIR / ".preprocess_state.json"
PLACEHOLDER_DIR = SCRIPT_DIR / "placeholder_photos"

SUPPORTED_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
if HEIF_OK:
    SUPPORTED_EXTS |= {".heic", ".heif"}

MAX_FULL = 1080
THUMB_SIZE = 192
MAX_DEPTH = 768
DEPTH_MODEL_ID = "depth-anything/Depth-Anything-V2-Small-hf"

MOSAIC_COLS = 25
MOSAIC_ROWS = 32
CELL_SIZE = 128

DEFAULTS = {
    "title": "Merry Christmas!",
    "recipientName": "Tên Bạn",
    "greeting": "Chúc bạn một mùa Giáng Sinh thật ấm áp và nhiều niềm vui!",
    "caption": "Một khoảnh khắc đáng nhớ ❄️",
}

# Lời dẫn (kịch bản) cho từng chương — có thể sửa trực tiếp trong manifest.json,
# preprocess sẽ giữ nguyên các giá trị bạn đã sửa khi chạy lại.
STORY_DEFAULTS = {
    "year": "2026",
    "frostTitle": "Một món quà nhỏ",
    "frostSub": "Có một điều ước đang ngủ sau lớp sương. Lau nhẹ để đánh thức nhé.",
    "globeTitle": "Quả cầu kỷ niệm",
    "globeLead": "Nơi giữ những khoảnh khắc bé nhỏ. Chạm vào một tấm ảnh để bước vào chiều sâu.",
    "treeTitle": "Cây thông kỷ niệm",
    "treeLead": "Mỗi ô ảnh là một khoảnh khắc, xếp lại thành một mùa Giáng Sinh.",
    "cardClosing": "Cảm ơn bạn đã là một phần của những kỷ niệm này.",
    "signature": "Merry Christmas & Happy New Year",
}


# Console Windows mặc định có thể là cp1258/cp1252 -> ép UTF-8 để in tiếng Việt không lỗi
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
    except Exception:
        pass


def log(msg: str) -> None:
    print(msg, flush=True)


# ----------------------------------------------------------------------------
# Tiện ích
# ----------------------------------------------------------------------------


def natural_key(path: Path):
    parts = re.split(r"(\d+)", path.name.lower())
    return [int(p) if p.isdigit() else p for p in parts]


def file_sig(path: Path) -> str:
    st = path.stat()
    return f"{st.st_size}:{st.st_mtime_ns}"


def load_json(path: Path):
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        log(f"  ! Không đọc được {path.name}: {exc}")
        return None


def save_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def to_rgb(img: Image.Image) -> Image.Image:
    """Chuẩn hóa ảnh về RGB (xử lý PNG/RGBA/grayscale, nền trắng cho phần trong suốt)."""
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGB", rgba.size, (255, 255, 255))
        bg.paste(rgba, mask=rgba.split()[-1])
        return bg
    return img.convert("RGB")


# ----------------------------------------------------------------------------
# Màu sắc (CIELAB)
# ----------------------------------------------------------------------------


def rgb_to_lab(rgb) -> tuple[float, float, float]:
    r, g, b = [c / 255.0 for c in rgb]

    def lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = lin(r), lin(g), lin(b)
    x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375
    y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750
    z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041
    xn, yn, zn = 0.95047, 1.0, 1.08883

    def f(t: float) -> float:
        return t ** (1.0 / 3.0) if t > 0.008856 else 7.787 * t + 16.0 / 116.0

    fx, fy, fz = f(x / xn), f(y / yn), f(z / zn)
    return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))


def hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def lab_dist(a, b) -> float:
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def stable_hash(x: int, y: int, salt: int = 0) -> int:
    v = (x * 73856093) ^ (y * 19349663) ^ (salt * 83492791)
    v &= 0xFFFFFFFF
    v ^= v >> 13
    v = (v * 0x5BD1E995) & 0xFFFFFFFF
    v ^= v >> 15
    return v


# ----------------------------------------------------------------------------
# Xử lý ảnh full / thumb
# ----------------------------------------------------------------------------


def process_image(img: Image.Image, photo_id: str) -> dict:
    """Sinh full + thumb + avgColor từ ảnh PIL gốc (đã exif_transpose)."""
    img = to_rgb(img)
    orig_w, orig_h = img.size

    # Màu trung bình (RGB 0-255)
    small = img.resize((32, 32), Image.Resampling.BILINEAR)
    arr = np.asarray(small, dtype=np.float32)
    avg = [int(round(float(v))) for v in arr.reshape(-1, 3).mean(axis=0)]

    # Full: giữ tỷ lệ, cạnh dài tối đa MAX_FULL
    full = img.copy()
    full.thumbnail((MAX_FULL, MAX_FULL), Image.Resampling.LANCZOS)
    full.save(FULL_DIR / f"{photo_id}.webp", "WEBP", quality=85, method=6)

    # Thumb: crop vuông giữa 128x128
    w, h = img.size
    side = min(w, h)
    left = (w - side) // 2
    top = (h - side) // 2
    thumb = img.crop((left, top, left + side, top + side)).resize(
        (THUMB_SIZE, THUMB_SIZE), Image.Resampling.LANCZOS
    )
    thumb.save(THUMB_DIR / f"{photo_id}.webp", "WEBP", quality=80, method=6)

    return {"avgColor": avg, "origSize": (orig_w, orig_h)}


# ----------------------------------------------------------------------------
# Depth map
# ----------------------------------------------------------------------------


class DepthEstimator:
    """Lazy-load Depth-Anything-V2-Small (chỉ load khi thật sự cần)."""

    def __init__(self) -> None:
        self._loaded = False
        self.processor = None
        self.model = None
        self.device = "cpu"

    def _load(self) -> None:
        try:
            import torch
            from transformers import AutoImageProcessor, AutoModelForDepthEstimation
        except Exception as exc:  # pragma: no cover
            raise RuntimeError(
                "Thiếu torch/transformers. Hãy chạy: pip install -r scripts/requirements.txt"
            ) from exc

        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        log(f"  Đang tải model depth '{DEPTH_MODEL_ID}' (device={self.device})...")
        self.processor = AutoImageProcessor.from_pretrained(DEPTH_MODEL_ID)
        self.model = AutoModelForDepthEstimation.from_pretrained(DEPTH_MODEL_ID)
        self.model.to(self.device)
        self.model.eval()
        self._loaded = True

    def estimate(self, img: Image.Image) -> Image.Image:
        """Trả về ảnh depth 'L' (0 = xa, 255 = gần), cạnh dài tối đa MAX_DEPTH."""
        import torch

        if not self._loaded:
            self._load()

        img = to_rgb(img)
        w, h = img.size
        scale = min(1.0, MAX_DEPTH / max(w, h))
        tw, th = max(1, round(w * scale)), max(1, round(h * scale))

        inputs = self.processor(images=img, return_tensors="pt")
        pixel_values = inputs["pixel_values"].to(self.device)
        with torch.no_grad():
            outputs = self.model(pixel_values=pixel_values)
        pred = outputs.predicted_depth  # (1, H', W') — giá trị cao hơn = gần hơn
        pred = torch.nn.functional.interpolate(
            pred.unsqueeze(1), size=(th, tw), mode="bicubic", align_corners=False
        )[0, 0]
        arr = pred.detach().float().cpu().numpy()
        lo = float(arr.min())
        hi = float(arr.max())
        if hi - lo < 1e-6:
            arr = np.zeros_like(arr, dtype=np.float32)
        else:
            arr = (arr - lo) / (hi - lo)
        depth = (arr * 255.0).round().clip(0, 255).astype(np.uint8)
        return Image.fromarray(depth, mode="L")


def save_depth(depth_img: Image.Image, path: Path) -> None:
    """Lưu depth lossless (grayscale, fallback RGB lossless nếu encoder không nhận L)."""
    try:
        depth_img.save(path, "WEBP", lossless=True, method=4)
    except Exception:
        depth_img.convert("RGB").save(path, "WEBP", lossless=True, method=4)


# ----------------------------------------------------------------------------
# Placeholder khi raw_photos/ trống
# ----------------------------------------------------------------------------


def ensure_placeholder_photos(count: int = 8) -> list[Path]:
    PLACEHOLDER_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(PLACEHOLDER_DIR.glob("placeholder_*.jpg"), key=natural_key)
    if len(files) >= count:
        return files[:count]

    palettes = [
        ((127, 29, 45), (245, 196, 81)),
        ((11, 61, 46), (244, 248, 255)),
        ((63, 13, 23), (255, 233, 176)),
        ((15, 76, 92), (255, 244, 220)),
        ((48, 72, 58), (250, 204, 21)),
        ((110, 22, 49), (255, 214, 224)),
        ((22, 52, 84), (245, 196, 81)),
        ((88, 28, 135), (244, 248, 255)),
    ]
    W, H = 900, 700
    for i in range(len(files), count):
        c1, c2 = palettes[i % len(palettes)]
        img = Image.new("RGB", (W, H), c1)
        px = img.load()
        for y in range(H):
            t = y / (H - 1)
            for x in range(W):
                tx = x / (W - 1)
                k = min(1.0, max(0.0, 0.65 * tx + 0.35 * t))
                px[x, y] = (
                    int(c1[0] + (c2[0] - c1[0]) * k),
                    int(c1[1] + (c2[1] - c1[1]) * k),
                    int(c1[2] + (c2[2] - c1[2]) * k),
                )
        draw = ImageDraw.Draw(img)
        # vài hình trang trí
        draw.ellipse((W * 0.62, H * 0.12, W * 0.82, H * 0.32), fill=(255, 244, 220))
        base_y = H * 0.78
        for layer, width in enumerate((0.34, 0.26, 0.18)):
            half = W * width / 2
            top = base_y - (3 - layer) * 95
            draw.polygon(
                [(W * 0.5 - half, base_y - layer * 10), (W * 0.5 + half, base_y - layer * 10), (W * 0.5, top)],
                fill=(20 + layer * 14, 96 + layer * 18, 58 + layer * 10),
            )
        draw.rectangle((W * 0.47, base_y - 10, W * 0.53, H * 0.9), fill=(110, 66, 30))
        try:
            font = ImageFont.load_default(size=54)
        except Exception:
            font = ImageFont.load_default()
        text = f"Ảnh mẫu {i + 1}"
        try:
            box = draw.textbbox((0, 0), text, font=font)
            tw = box[2] - box[0]
        except Exception:
            tw = 200
        draw.text(((W - tw) / 2, H * 0.06), text, fill=(255, 244, 220), font=font)
        img.save(PLACEHOLDER_DIR / f"placeholder_{i + 1:02d}.jpg", "JPEG", quality=90)

    return sorted(PLACEHOLDER_DIR.glob("placeholder_*.jpg"), key=natural_key)[:count]


# ----------------------------------------------------------------------------
# Mosaic cây thông Noel
# ----------------------------------------------------------------------------


def point_in_polygon(px: float, py: float, poly: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / (yj - yi + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def star_polygon(cx: float, cy: float, outer: float, inner: float, points: int = 5) -> list[tuple[float, float]]:
    poly = []
    for i in range(points * 2):
        ang = -math.pi / 2 + i * math.pi / points
        r = outer if i % 2 == 0 else inner
        poly.append((cx + math.cos(ang) * r, cy + math.sin(ang) * r))
    return poly


STAR_COLORS = ["#FFD700", "#FFE066", "#FFC83D"]
# Xếp từ xanh thẳm → xanh tươi để tô sáng bên trái, dịu dần sang bên phải
LEAF_COLORS = ["#14532D", "#166534", "#1B6B3A", "#1E7A46", "#15803D"]
ORN_COLORS = ["#E11D48", "#FACC15", "#FFFFFF", "#F43F5E", "#FFD166", "#FB7185"]
TRUNK_COLORS = ["#7C4A21", "#6B3F1D", "#8B5A2B"]

# (apex_y, base_y, half_width_at_base, power) tính theo toạ độ tâm ô (cell center).
# power > 1 làm cành phình rộng dần về phía đáy tầng → dáng cây thông nhiều tầng mềm mại hơn.
TREE_TIERS = [
    (7.1, 13.9, 5.6, 1.22),
    (11.2, 20.3, 9.0, 1.28),
    (17.4, 27.6, 11.8, 1.32),
]

# Ngôi sao 5 cánh 8 ô × 7 hàng (đối xứng quanh cột 12.5), các cặp (x, y) từng hàng.
STAR_CELLS = [
    (12, 0), (13, 0),
    (12, 1), (13, 1),
    (9, 2), (10, 2), (11, 2), (12, 2), (13, 2), (14, 2), (15, 2), (16, 2),
    (10, 3), (11, 3), (12, 3), (13, 3), (14, 3), (15, 3),
    (11, 4), (12, 4), (13, 4), (14, 4),
    (11, 5), (12, 5), (13, 5), (14, 5),
    (10, 6), (11, 6), (14, 6), (15, 6),
]


def build_mosaic_template() -> list[dict]:
    cols, rows = MOSAIC_COLS, MOSAIC_ROWS
    cx = cols / 2.0  # 12.5

    def in_leaves(px: float, py: float) -> bool:
        for apex_y, base_y, half, power in TREE_TIERS:
            if apex_y <= py <= base_y:
                w = half * ((py - apex_y) / (base_y - apex_y)) ** power
                if abs(px - cx) <= w:
                    return True
        return False

    roles: dict[tuple[int, int], str] = {}
    for y in range(rows):
        for x in range(cols):
            px, py = x + 0.5, y + 0.5
            if (x, y) in STAR_CELLS:
                roles[(x, y)] = "star"
            elif in_leaves(px, py):
                roles[(x, y)] = "leaves"
            elif y >= 28 and (x in (11, 12, 13) or (y == 31 and 10 <= x <= 14)):
                # Thân cây 3 ô, hàng cuối nở rộng 5 ô làm chân đế
                roles[(x, y)] = "trunk"

    # Quả châu: chọn các ô lá nằm sâu bên trong (4 hàng xóm đều là lá),
    # rải đều theo hash và giữ khoảng cách tối thiểu để không dồn cục.
    ornaments: list[tuple[int, int]] = []
    for y in range(rows):
        for x in range(cols):
            if roles.get((x, y)) != "leaves":
                continue
            if not all(roles.get((x + dx, y + dy)) == "leaves" for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                continue
            if stable_hash(x, y, 15) % 5 != 0:
                continue
            if any(abs(x - ox) + abs(y - oy) < 3 for ox, oy in ornaments):
                continue
            ornaments.append((x, y))
            roles[(x, y)] = "ornament"

    ordered = sorted(roles.items(), key=lambda kv: (kv[0][1], kv[0][0]))
    cells: list[dict] = []
    for (x, y), role in ordered:
        h = stable_hash(x, y, 3)
        if role == "star":
            tint = STAR_COLORS[h % len(STAR_COLORS)]
        elif role == "leaves":
            # Phân tầng màu lá theo chiều cao; bên trái sáng hơn (như có nắng chiếu từ trên trái)
            tier = 0 if y < 14 else (1 if y < 21 else 2)
            idx = (tier + 1 + (1 if x < 12 else 0) + (h % 2)) % len(LEAF_COLORS)
            tint = LEAF_COLORS[idx]
        elif role == "ornament":
            tint = ORN_COLORS[h % len(ORN_COLORS)]
        else:
            tint = TRUNK_COLORS[h % len(TRUNK_COLORS)]
        cells.append({"x": x, "y": y, "role": role, "tint": tint, "target": rgb_to_lab(hex_to_rgb(tint))})
    return cells


def assign_mosaic(cells: list[dict], photos: list[dict]) -> list[dict]:
    """Gán ảnh cho từng ô: ưu tiên màu CIELAB gần nhất nhưng phân bổ đều tất cả ảnh.

    - Phạt nặng nếu ảnh vừa xuất hiện trong 2 ô cùng hàng / cùng cột (giới hạn lặp).
    - Phạt theo số lần ảnh đã dùng để mọi ảnh đều góp mặt, tránh một ảnh lặp quá nhiều.
    """
    if not photos:
        return []
    photo_ids = [p["id"] for p in photos]
    labs = {p["id"]: rgb_to_lab(p["avgColor"]) for p in photos}

    row_recent: dict[int, deque] = defaultdict(lambda: deque(maxlen=2))
    col_recent: dict[int, deque] = defaultdict(lambda: deque(maxlen=2))
    usage: dict[str, int] = defaultdict(int)
    prev_id: str | None = None
    streak = 0

    result: list[dict] = []
    for cell in cells:
        x, y, target = cell["x"], cell["y"], cell["target"]
        best_id = photo_ids[0]
        best_score = float("inf")
        for pi, pid in enumerate(photo_ids):
            score = lab_dist(labs[pid], target)
            if pid in row_recent[y]:
                score += 28.0
            if pid in col_recent[x]:
                score += 28.0
            if pid == prev_id:
                score += 55.0 if streak >= 2 else 18.0
            score += 3.0 * usage[pid]
            # tie-break ổn định theo chỉ số ảnh
            score += (stable_hash(x, y, pi + 1) % 1000) * 1e-4
            if score < best_score:
                best_score = score
                best_id = pid

        row_recent[y].append(best_id)
        col_recent[x].append(best_id)
        usage[best_id] += 1
        if best_id == prev_id:
            streak += 1
        else:
            prev_id = best_id
            streak = 1

        result.append(
            {
                "x": x,
                "y": y,
                "photoId": best_id,
                "tint": cell["tint"],
                "role": cell["role"],
            }
        )
    return result


# ----------------------------------------------------------------------------
# Main
# ----------------------------------------------------------------------------


def main() -> int:
    parser = argparse.ArgumentParser(description="Preprocess ảnh quà Giáng Sinh")
    parser.add_argument("--force", action="store_true", help="Xử lý lại toàn bộ ảnh (bỏ qua cache)")
    args = parser.parse_args()

    for d in (FULL_DIR, THUMB_DIR, DEPTH_DIR):
        d.mkdir(parents=True, exist_ok=True)

    old_manifest = load_json(MANIFEST_PATH)
    old_photos: dict[str, dict] = {}
    if isinstance(old_manifest, dict):
        for p in old_manifest.get("photos", []):
            if isinstance(p, dict) and "id" in p:
                old_photos[p["id"]] = p

    state = load_json(STATE_PATH)
    if not isinstance(state, dict) or "files" not in state:
        state = {"next_id": 1, "files": {}}
    state["files"] = state.get("files", {})
    nxt = int(state.get("next_id", 1))

    raw_files = []
    if RAW_DIR.exists():
        raw_files = [p for p in RAW_DIR.iterdir() if p.is_file() and p.suffix.lower() in SUPPORTED_EXTS]
        raw_files.sort(key=natural_key)

    using_placeholders = False
    if not raw_files:
        using_placeholders = True
        log("raw_photos/ trống → dùng ảnh placeholder để test (không ghi vào raw_photos/).")
        files = ensure_placeholder_photos()
    else:
        files = raw_files
        # Ảnh đã bị xóa khỏi raw_photos/: gỡ asset đã sinh để dist không mang file thừa.
        # Vẫn giữ tên file→id trong state để nếu thêm lại đúng ảnh đó thì id + caption cũ được giữ.
        raw_names = {p.name for p in raw_files}
        stale_ids: list[str] = []
        for name, st in state["files"].items():
            if name in raw_names or not isinstance(st, dict):
                continue
            sid = st.get("id")
            if not isinstance(sid, str):
                continue
            stale_ids.append(sid)
            cap = (old_photos.get(sid) or {}).get("caption")
            if isinstance(cap, str) and cap and not st.get("caption"):
                st["caption"] = cap
            for folder in (FULL_DIR, THUMB_DIR, DEPTH_DIR):
                f = folder / f"{sid}.webp"
                if f.exists():
                    try:
                        f.unlink()
                    except OSError:
                        pass
        if stale_ids:
            log(f"Đã dọn {len(stale_ids)} ảnh không còn trong raw_photos/: {', '.join(stale_ids)}")

    log(f"Tìm thấy {len(files)} ảnh cần xử lý (heic={'có' if HEIF_OK else 'không'}).")

    estimator: DepthEstimator | None = None
    photos: list[dict] = []
    processed = skipped = failed = 0

    for idx, path in enumerate(files):
        name = path.name
        sig = file_sig(path)

        if using_placeholders:
            pid = f"photo_{idx + 1:03d}"
            st = None
        else:
            st = state["files"].get(name)
            if isinstance(st, dict) and st.get("id"):
                pid = st["id"]
            else:
                while True:
                    pid = f"photo_{nxt:03d}"
                    nxt += 1
                    if pid not in {v.get("id") for v in state["files"].values() if isinstance(v, dict)}:
                        break
                st = {"id": pid, "sig": ""}
                state["files"][name] = st

        full_path = FULL_DIR / f"{pid}.webp"
        thumb_path = THUMB_DIR / f"{pid}.webp"
        depth_path = DEPTH_DIR / f"{pid}.webp"
        outputs_ok = full_path.exists() and thumb_path.exists() and depth_path.exists()
        sig_match = bool(st) and st.get("sig") == sig
        old_photo = None if using_placeholders else old_photos.get(pid)

        # ----- Ảnh chưa đổi & đã đủ output: bỏ qua -----
        if not args.force and not using_placeholders and st and sig_match and outputs_ok and old_photo:
            caption = old_photo.get("caption")
            if not isinstance(caption, str) or not caption:
                caption = st.get("caption") if isinstance(st.get("caption"), str) else DEFAULTS["caption"]
            photos.append(
                {
                    "id": pid,
                    "thumb": f"assets/thumbs/{pid}.webp",
                    "full": f"assets/full/{pid}.webp",
                    "depth": f"assets/depth/{pid}.webp",
                    "avgColor": old_photo.get("avgColor", [128, 128, 128]),
                    "caption": caption,
                }
            )
            skipped += 1
            log(f"[{idx + 1}/{len(files)}] {pid}: giữ nguyên (chưa đổi) ← {name}")
            continue

        # ----- Xử lý ảnh -----
        t0 = time.time()
        try:
            with Image.open(path) as im:
                im.load()
                img = ImageOps.exif_transpose(im)
                img.load()
                img = to_rgb(img)
        except Exception as exc:
            failed += 1
            log(f"[{idx + 1}/{len(files)}] {pid}: BỎ QUA — không đọc được ảnh '{name}': {exc}")
            if st is not None and st.get("sig") == "":
                state["files"].pop(name, None)
            continue

        try:
            meta = process_image(img, pid)
        except Exception as exc:
            failed += 1
            log(f"[{idx + 1}/{len(files)}] {pid}: LỖI xử lý full/thumb '{name}': {exc}")
            continue

        # Depth: chỉ chạy khi cần (ảnh mới/đổi/thiếu file depth)
        need_depth = args.force or (not sig_match) or (not depth_path.exists())
        if need_depth:
            try:
                if estimator is None:
                    estimator = DepthEstimator()
                dimg = estimator.estimate(img)
                save_depth(dimg, depth_path)
            except Exception as exc:
                failed += 1
                log(f"[{idx + 1}/{len(files)}] {pid}: LỖI tạo depth '{name}': {exc}")
                continue

        old_caption = None if using_placeholders else (old_photos.get(pid) or {}).get("caption")
        if (not isinstance(old_caption, str) or not old_caption) and st is not None:
            old_caption = st.get("caption")
        caption = old_caption if isinstance(old_caption, str) and old_caption else DEFAULTS["caption"]
        if st is not None and "caption" in st:
            st.pop("caption", None)
        photos.append(
            {
                "id": pid,
                "thumb": f"assets/thumbs/{pid}.webp",
                "full": f"assets/full/{pid}.webp",
                "depth": f"assets/depth/{pid}.webp",
                "avgColor": meta["avgColor"],
                "caption": caption,
            }
        )

        if not using_placeholders and st is not None:
            st["sig"] = sig
            state["next_id"] = nxt
            save_json(STATE_PATH, state)

        processed += 1
        log(
            f"[{idx + 1}/{len(files)}] {pid}: xong {meta['origSize'][0]}x{meta['origSize'][1]}"
            f" avg={meta['avgColor']} ({time.time() - t0:.1f}s) ← {name}"
        )

    if not photos:
        log("Không có ảnh nào được xử lý thành công. Dừng lại.")
        return 1

    if not using_placeholders:
        state["next_id"] = nxt
        save_json(STATE_PATH, state)

    # ----- Mosaic -----
    log("Đang dựng layout cây thông mosaic...")
    template = build_mosaic_template()
    cells = assign_mosaic(template, photos)
    mosaic = {
        "cols": MOSAIC_COLS,
        "rows": MOSAIC_ROWS,
        "cellSize": CELL_SIZE,
        "cells": cells,
    }

    # ----- Manifest (giữ nguyên các trường người dùng đã sửa) -----
    old = old_manifest if isinstance(old_manifest, dict) and not using_placeholders else {}
    old_story = old.get("story") if isinstance(old.get("story"), dict) else {}
    story = {
        k: (old_story[k] if isinstance(old_story.get(k), str) and old_story.get(k).strip() else v)
        for k, v in STORY_DEFAULTS.items()
    }
    if "year" not in old_story or not isinstance(old_story.get("year"), str):
        import datetime

        story["year"] = str(datetime.date.today().year)
    # Nếu bạn bỏ file nhạc vào public/audio/jingle-lofi.mp3, manifest sẽ tự trỏ tới nó.
    # Nếu không có, trang tự phát bản Jingle Bells bằng Web Audio (không cần asset, không lỗi 404).
    audio_rel = "audio/jingle-lofi.mp3"
    manifest = {
        "version": 2,
        "title": old.get("title") or DEFAULTS["title"],
        "recipientName": old.get("recipientName") or DEFAULTS["recipientName"],
        "greeting": old.get("greeting") or DEFAULTS["greeting"],
        "story": story,
        "audio": audio_rel if (PUBLIC_DIR / audio_rel).is_file() else "",
        "photos": photos,
        "mosaic": mosaic,
    }
    save_json(MANIFEST_PATH, manifest)

    log("")
    log(f"Hoàn tất! {len(photos)} ảnh (xử lý mới: {processed}, giữ nguyên: {skipped}, lỗi: {failed}).")
    log(f"Mosaic: {len(cells)} ô (star={sum(1 for c in cells if c['role']=='star')}, "
        f"leaves={sum(1 for c in cells if c['role']=='leaves')}, "
        f"ornament={sum(1 for c in cells if c['role']=='ornament')}, "
        f"trunk={sum(1 for c in cells if c['role']=='trunk')}).")
    log(f"Manifest: {MANIFEST_PATH}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        log("Đã hủy.")
        sys.exit(130)
