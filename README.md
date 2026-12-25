# 🎄 Một Món Quà Nhỏ — Web Quà Tặng Giáng Sinh Tương Tác

Trang web tĩnh 1 trang, phong cách **thiệp giấy ngà / xưởng thiệp mùa lễ** (nền giấy ấm, mực xanh thông, đỏ rượu vang, đồng cổ; font Playfair Display + Be Vietnam Pro), dẫn dắt người nhận qua 4 chương:

1. **I. Frost Reveal** — Lau lớp sương trên tấm thiệp mời để mở quà (có thanh tiến độ + lời nhắn theo %).
2. **II. Snowglobe** — Quả cầu tuyết vật lý Matter.js: kéo/ném ảnh, lắc quả cầu, chọn mức tuyết, ảnh ngẫu nhiên, bấm ảnh để xem chi tiết.
3. **III. Thiệp chúc** — Thiệp giấy cuối cùng: 3 ảnh polaroid, lời chúc, chữ ký, thống kê hành trình, nút xem lại từ đầu.
4. **Modal 2.5D** — Three.js + depth map: parallax, tuyết rơi trước/sau chủ thể, trình chiếu, toàn màn hình, vuốt, phím tắt.
5. **Cây thông Photomosaic** — Cây thông ghép từ toàn bộ ảnh (249 ô), zoom/pan/pinch, tooltip caption, huy hiệu ✓, "Khám phá ảnh chưa xem".

Chi tiết đặc tả: xem [`christmas-gift-spec.md`](./christmas-gift-spec.md).

---

## 1. Cấu trúc thư mục

```text
e:\An\
├── raw_photos/                  # Bỏ ảnh gốc vào đây (.jpg .jpeg .png .webp .heic)
├── scripts/
│   ├── requirements.txt
│   ├── preprocess.py            # Sinh ảnh webp, depth map, mosaic, manifest.json
│   └── placeholder_photos/      # Ảnh mẫu tự sinh khi raw_photos/ trống
├── public/
│   ├── audio/
│   │   └── jingle-lofi.mp3      # (Tùy chọn) Nhạc nền
│   └── assets/                  # Generated bởi preprocess.py
│       ├── full/  depth/  thumbs/
│       └── manifest.json
├── src/
│   ├── main.ts                  # Điều phối 4 màn + topbar + thiệp + toast + phím tắt
│   ├── style.css                # Giao diện "thiệp giấy ngà"
│   ├── audio.ts                 # Nhạc nền mp3 hoặc hộp nhạc WebAudio + SFX
│   ├── asset.ts                 # Resolve đường dẫn tương đối theo base
│   ├── types.ts                 # Kiểu dữ liệu manifest + Story + resolveStory()
│   ├── vite-env.d.ts
│   └── scenes/
│       ├── FrostReveal.ts
│       ├── Snowglobe.ts
│       ├── DepthViewerModal.ts
│       └── TreeMosaic.ts
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## 2. Thêm ảnh và tạo dữ liệu

1. Copy ảnh gốc vào `raw_photos/` (script **không bao giờ** sửa/xóa ảnh gốc).
2. Chạy preprocess:

```powershell
# Lần đầu: tạo virtual env + cài thư viện (dùng Python 3.12 chuẩn Windows, không dùng MSYS2 python)
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r scripts\requirements.txt

# Xử lý ảnh (incremental — ảnh chưa đổi sẽ được bỏ qua)
.\.venv\Scripts\python.exe scripts\preprocess.py

# Xử lý lại toàn bộ
.\.venv\Scripts\python.exe scripts\preprocess.py --force
```

Script sẽ:
- Sinh `public/assets/full/` (max 1080px, webp q85), `thumbs/` (192×192, webp q80), `depth/` (grayscale lossless, `0 = xa, 255 = gần`).
- Sinh `mosaic` cây thông (25×32 ô, ô 128px, 249 ô) bằng CIELAB matching, phân bổ đều để mọi ảnh đều góp mặt.
- Ghi `public/assets/manifest.json` (version 2, kèm `story` và `audio`).
- **Tự dọn ảnh đã xoá:** ảnh nào không còn trong `raw_photos/` sẽ bị gỡ khỏi `manifest.json` và xoá file `full/thumbs/depth` tương ứng; caption cũ được lưu lại trong state để khôi phục nếu bạn thêm ảnh đó trở lại.
- Nếu `raw_photos/` trống: tự tạo ảnh mẫu trong `scripts/placeholder_photos/` để test.
- **Giữ nguyên** `title`, `recipientName`, `greeting`, `story` và `caption` từng ảnh bạn đã sửa trong `manifest.json` khi chạy lại.
- Lần đầu cần mạng để tải model `depth-anything/Depth-Anything-V2-Small-hf` (~100MB) về cache HuggingFace.

### Tùy chỉnh nội dung

Sửa trực tiếp `public/assets/manifest.json` sau khi chạy preprocess:

```json
{
  "version": 2,
  "title": "Merry Christmas!",
  "recipientName": "Tên người nhận",
  "greeting": "Lời chúc của bạn...",
  "audio": "",
  "story": {
    "year": "2026",
    "frostTitle": "Một món quà nhỏ",
    "frostSub": "Có một điều ước đang ngủ sau lớp sương. Lau nhẹ để đánh thức nhé.",
    "globeTitle": "Quả cầu kỷ niệm",
    "globeLead": "Nơi giữ những khoảnh khắc bé nhỏ...",
    "treeTitle": "Cây thông kỷ niệm",
    "treeLead": "Mỗi ô ảnh là một khoảnh khắc, xếp lại thành một mùa Giáng Sinh...",
    "cardClosing": "Cảm ơn bạn đã là một phần của những kỷ niệm này.",
    "signature": "Merry Christmas & Happy New Year"
  },
  "photos": [
    {
      "id": "photo_001",
      "thumb": "assets/thumbs/photo_001.webp",
      "full": "assets/full/photo_001.webp",
      "depth": "assets/depth/photo_001.webp",
      "avgColor": [193, 177, 155],
      "caption": "Lời chúc riêng cho tấm ảnh này..."
    }
  ],
  "mosaic": { "cols": 25, "rows": 32, "cellSize": 128, "cells": [] }
}
```

- `recipientName` xuất hiện ở thiệp mời, topbar, lời chúc cuối và tiêu đề tab.
- `story`: toàn bộ chữ kể chuyện từng màn và thiệp cuối — trường nào bỏ trống sẽ tự rơi về giá trị mặc định trong `src/types.ts`.
- `caption` rỗng sẽ hiển thị mặc định "Một khoảnh khắc đáng nhớ ❄️".
- `audio`: script tự điền `"audio/jingle-lofi.mp3"` nếu file tồn tại, ngược lại `""`.
- Có thể sửa `manifest.json` **không cần build lại** nếu deploy thư mục `dist/` tĩnh (nhớ chép `manifest.json` vào cạnh assets).

### Nhạc nền (tùy chọn)

- Bỏ file `.mp3` Giáng Sinh yêu thích vào `public/audio/jingle-lofi.mp3` rồi chạy lại `preprocess.py` (để cập nhật trường `audio`).
- **Không có file cũng không sao:** trang tự phát bản **Jingle Bells** phối chuông hộp nhạc + bass + hợp âm đệm + lục lạc xe tuyết bằng WebAudio (không request 404), kèm hiệu ứng chuông khi mở ảnh / lắc cầu / hoàn tất.
- Nhạc tự phát sau tương tác đầu tiên (lần lau sương hoặc bấm phím đầu tiên); nút loa trên topbar để tắt/bật, và nếu bạn đã tắt thì trang không tự bật lại.

---

## 3. Trải nghiệm & phím tắt

| Khu vực | Tương tác |
|---|---|
| Topbar | Logo quay về Màn 2 · chương `I Quả cầu` / `II Cây thông` / `III Thiệp chúc` · chip tiến độ `x / N đã xem` · nút loa |
| Phím tắt chung | `G` → quả cầu · `T` → cây thông · `C` → thiệp chúc · `Space` (ở Màn 2) → lắc cầu |
| Màn 1 — Frost | Kéo chuột / vuốt để lau sương; tự chuyển khi lau ≥ 65%; nút "Bỏ qua" |
| Màn 2 — Snowglobe | Kéo/ném ảnh (chuột hoặc ngón tay); chạm ảnh mở 2.5D; nút "Lắc quả cầu"; "Khoảnh khắc ngẫu nhiên"; mức tuyết Nhẹ / Vừa / Bão tuyết; "Cây thông kỷ niệm" (chương tiếp theo) |
| Modal 2.5D | Rê chuột/nghiêng máy để parallax; Next/Prev; vuốt ngang trên cảm ứng; thanh công cụ: Tuyết, Tự động, Trình chiếu, Toàn màn hình, Gyro (thiết bị cảm biến) |
| Phím tắt trong modal | `Esc` đóng · `←` `→` đổi ảnh · `Space` bật/tắt trình chiếu · `S` tuyết · `A` auto-parallax · `F` toàn màn hình |
| Màn 4 — Cây thông | Cuộn / chụm 2 ngón / nút `− + Căn giữa` để zoom; kéo để pan; hover xem caption; bấm ô mở modal; "Khám phá ảnh chưa xem"; "Đọc thiệp chúc" |
| Thiệp chúc | 3 ảnh polaroid, lời chúc, chữ ký, thống kê; "Về quả cầu kỷ niệm"; "Xem lại từ đầu" (xoá trạng thái đã xem) |

- Trạng thái "đã xem" lưu trong `sessionStorage` (`xmas-gift:visited`), tự lọc theo id ảnh còn tồn tại và đồng bộ huy hiệu ✓ trên quả cầu, ô mosaic, chip tiến độ. Mở hết ảnh sẽ hiện toast mời mở thiệp.
- **Giao diện tinh gọn:** mỗi màn chỉ giữ tiêu đề, một câu lời dẫn ngắn và các nút hành động; đã bỏ danh sách bước hướng dẫn dài, dòng gợi ý dưới quả cầu, chân trang chú thích cây thông và dòng phím tắt dài trong modal.
- **Trên điện thoại:** mọi thao tác dùng cử chỉ chạm — vuốt lau sương, kéo/ném ảnh trong quả cầu, chạm ảnh mở 2.5D, vuốt ngang đổi ảnh trong modal, chụm hai ngón/kéo để zoom & pan cây thông, chạm ô ảnh mở đúng ảnh. Xoay ngang điện thoại: thanh điều hướng gộp 1 hàng, quả cầu và cây thông vẫn nằm trọn trong màn hình.

---

## 4. Chạy local & build

```powershell
npm.cmd install
npm.cmd run dev       # http://localhost:5173
npm.cmd run build     # kiểm tra TypeScript + build ra dist/
npm.cmd run preview   # xem thử bản build
```

> Trên máy này PowerShell chặn `npm.ps1` nên dùng `npm.cmd` (hoặc mở PowerShell với quyền cho phép script).

---

## 5. Deploy tĩnh

`vite.config.ts` đặt `base: './'` nên `dist/` chạy được ở root lẫn subpath.

- **Cloudflare Pages / Vercel:** Build command `npm run build`, output `dist`.
- **GitHub Pages:** đưa nội dung `dist/` lên nhánh `gh-pages` (hoặc dùng GitHub Actions). Không cần cấu hình base riêng.
- Trang có `<meta name="robots" content="noindex, nofollow">` để giữ riêng tư.

---

## 6. Ghi chú kỹ thuật

- **Không tách nền** ở bất kỳ đâu — ảnh nằm trong quả châu / polaroid / ô mosaic / mặt phẳng 2.5D.
- **Màu sắc trung thực:** shader 2.5D xuất đúng không gian màu sRGB (`#include <colorspace_fragment>`) nên ảnh không bị tối; Màn 4 không phủ `tint` lên ảnh mà chỉ vẽ viền + quầng sáng theo role (sao / quả châu / thân / lá); quả cầu không phủ lớp trắng lên ảnh.
- **Màn 1:** lớp frost là texture bán đục mô phỏng (không phải blur thật); xóa bằng `destination-out`; tính % đã lau bằng canvas phụ 64×36 mỗi ~250ms, báo tiến độ lên thanh % + lời nhắn, tự chuyển khi ≥ 65%.
- **Màn 2:** Matter.js cho tối đa 26 ảnh (lấy mẫu đều) + icon; sprite cache từ `thumbs` 192px; phân biệt click (mở modal) với kéo/ném; nút lắc + `Space` + `DeviceMotion` (xin quyền trên iOS); 3 mức tuyết; huy hiệu ✓. Toạ độ chuột/cảm ứng của Matter được chia theo `dpr` (`mouse.pixelRatio = this.dpr`) để kéo ảnh đúng trên màn hình DPR > 1 (điện thoại, Retina, Windows scaling).
- **Màn 3:** Three.js được dynamic import khi mở modal lần đầu; 1 `WebGLRenderer` dùng lại; texture cache LRU (tối đa 6, tự `dispose`); tuyết `Points` so sánh `z` với depth map để hạt nằm sau chủ thể bị che; fallback `<img>` nếu không có WebGL.
- **Màn 4:** Canvas 2D, cache ảnh thumb, culling ô ngoài viewport, zoom/pan/pinch giới hạn, zoom nút + căn giữa có animation, tooltip caption, huy hiệu ✓, tự pan/zoom tới ô chưa xem.
- **Âm thanh:** `AmbientAudio` dùng `<audio>` nếu có mp3, nếu không thì synth bản Jingle Bells bằng WebAudio (chuông hộp nhạc, bass, hợp âm, lục lạc); tự phát sau tương tác đầu tiên, tôn trọng lựa chọn tắt của người xem. Trên iOS, nếu WebAudio bị treo sau `pointerdown`, tự thử `resume()` lại ở `touchend`/`click` kế tiếp.
- **Điện thoại & hiệu năng:** DPR của mọi canvas giới hạn ≤ 2; canvas quả cầu/cây thông/frost đặt `touch-action: none` để kéo không bị cuộn trang; modal và thiệp khoá cuộn nền (`overflow: hidden`); nút nhỏ trên màn hình cảm ứng được mở rộng vùng chạm ngầm (`@media (pointer: coarse)`) mà không đổi kích thước hiển thị; giao diện xoay ngang dùng media query `(orientation: landscape) and (max-height: 540px)`.
- **Giảm chuyển động:** tôn trọng `prefers-reduced-motion` (giảm/tắt tuyết, nhấp nháy đèn, animation UI).
- **Accessibility:** modal và thiệp có `role="dialog"`, `aria-modal`, focus trap, `Esc`, điều hướng `←/→`; nút có `aria-label`; khi đóng trả focus về phần tử mở.
- **Ảnh `.heic`:** cài `pillow-heif` (đã có trong `requirements.txt`) để đọc ảnh iPhone.

---

## 7. Xử lý sự cố

| Lỗi | Cách xử lý |
|---|---|
| `npm.ps1 cannot be loaded` | Dùng `npm.cmd` hoặc mở PowerShell ExecutionPolicy cho phép script. |
| Pip không cài được `torch` / build từ source thất bại | Đang dùng Python MSYS2 (`C:\msys64\...`). Dùng Python Windows chuẩn: `py -3.12 -m venv .venv` rồi cài như mục 2. |
| Model depth không tải được | Kiểm tra mạng/proxy; thử lại; script sẽ báo lỗi rõ ảnh nào. |
| Mở web báo "Không tải được dữ liệu ảnh" | Chưa chạy `preprocess.py` (thiếu `public/assets/manifest.json`). |
| Ảnh vừa xoá vẫn còn hiện | Chạy lại `preprocess.py` (không cần `--force`) — script tự dọn ảnh stale. |
| Không nghe thấy nhạc | Nhạc chỉ bắt đầu sau lần chạm/phím đầu tiên; kiểm tra nút loa trên topbar. Có thể thêm `public/audio/jingle-lofi.mp3` rồi chạy lại `preprocess.py` để dùng nhạc riêng. |
