# Spec: Web Quà Tặng Giáng Sinh Tương Tác (Static Gift)

> **Mục tiêu:** Xây dựng một trang web tĩnh (xài 1 lần, không backend/database) mang chủ đề Giáng Sinh đáng yêu từ bộ ảnh có sẵn của một người bạn, kết hợp Thị giác máy tính (Depth Map 2.5D + Photomosaic màu sắc) và hiệu ứng tương tác Web (Frost Reveal + Snowglobe Physics).
>
> **Ràng buộc quan trọng:**
> - **KHÔNG dùng tách nền (Background Removal)** ở bất kỳ đâu để tránh lỗi viền ảnh.
> - **Pre-process 1 lần trên máy** bằng Python (nén `.webp`, tính màu mosaic, tạo depth map) để trình duyệt chạy siêu mượt ở 60fps, mở trên điện thoại vẫn nhẹ.
> - **Đường dẫn trong manifest là tương đối** (`assets/...`, KHÔNG có `/` đầu) để deploy được cả root lẫn subpath (GitHub Pages `user.github.io/repo/`).
> - Dễ deploy tĩnh lên **Cloudflare Pages / Vercel / GitHub Pages**.
> - Chỉ dùng ảnh thật, không tự ý xóa/ghi đè ảnh gốc trong `raw_photos/`.

---

## 1. Kịch bản trải nghiệm (User Flow)

Trang web gồm 4 phần liên kết mượt mà trong một Single-Page App (SPA), mang phong cách **thiệp giấy ngà / xưởng thiệp mùa lễ** (nền giấy ấm, chữ Playfair Display + Be Vietnam Pro, tông xanh thông – đỏ rượu vang – đồng cổ), kèm **thanh điều hướng chương** dán trên đầu trang, **thanh tiến độ khám phá** và **nhạc nền Giáng Sinh**.

- **Âm thanh:** tự phát sau tương tác đầu tiên (lần chạm/phím đầu tiên), có nút loa trên topbar để tắt/bật; phát file `public/audio/jingle-lofi.mp3` nếu có, nếu thiếu file thì tự phát bản **Jingle Bells** phối chuông hộp nhạc + bass + hợp âm đệm + lục lạc xe tuyết bằng WebAudio (không báo lỗi 404) cùng hiệu ứng chuông khi mở ảnh / lắc cầu / hoàn tất. Nếu người xem đã tắt loa thì không tự bật lại.
- **Dẫn dắt:** mỗi màn có số chương (I, II, III), tiêu đề, lời dẫn và nhiệm vụ rõ ràng; ảnh đã xem được đánh dấu ✓ (lưu trong `sessionStorage`), khi mở hết sẽ hiện toast mời mở thiệp.

### Màn 1: Lau băng tuyết mở quà (Concept 4 — Frost Reveal)
- **Giao diện:** Toàn màn hình phủ một lớp kính đóng băng / sương tuyết mờ ảo (`Canvas 2D` vẽ lớp frost dạng texture/noise bán đục) nằm trên **tấm thiệp mời** nền giấy ngà (viền kép đồng cổ, nhánh thông vẽ nét, tiêu đề *"Một món quà nhỏ"* + *"Gửi [Tên bạn]"*, lời nhắn và gợi ý *"Lau lớp sương để mở quà"*).
  - **Lưu ý kỹ thuật:** Canvas 2D không thể làm mờ (blur) nội dung phía sau bằng `destination-out`. Hiệu ứng "mờ ảo" được mô phỏng bằng lớp phủ sương bán đục (alpha texture/noise bông tuyết), **không phải blur thật**. Không dùng `backdrop-filter` cho phần cần lau.
- **Tương tác:** Người xem rê chuột hoặc vuốt ngón tay để "lau" sạch lớp tuyết (xóa alpha trên canvas bằng cọ mềm `globalCompositeOperation = 'destination-out'` + hiệu ứng hạt tuyết nhỏ bay ra theo nét lau).
  - Canvas phải nhân theo `devicePixelRatio` (giới hạn DPR ≤ 2) và quy đổi tọa độ pointer/touch tương ứng để nét lau không lệch trên mobile.
- **Tính tiến độ:** Không gọi `getImageData` toàn màn mỗi frame. Dùng một canvas phụ nhỏ (ví dụ 64×36), kiểm tra mỗi ~250ms; coi pixel có alpha < 32 là đã lau. Dưới đáy màn hình có **thanh tiến độ + lời nhắn đổi theo %** ("Lau lớp sương để mở quà" → "Sắp mở được rồi…" → "Đang mở quà…").
- **Chuyển cảnh:** Khi diện tích đã lau đạt `>= 65%` (hoặc người xem bấm nút "Bỏ qua"), lớp tuyết tan dần (fade out) để lộ ra Màn 2. Tương tác đầu tiên cũng là cử chỉ mở khóa phát nhạc (nếu người xem đã bật loa).

### Màn 2: Quả cầu tuyết Vật lý (Concept 1 — Không dùng CV tách nền)
- **Giao diện:** Màn hình chia 2 cột trên desktop (lời dẫn + hướng dẫn + điều khiển bên trái, quả cầu tuyết bên phải; trên mobile quả cầu lên trước). Quả cầu đặt trên nền giấy ngà ấm áp, có bệ gỗ/đồng ở đáy, ánh sáng viền tinh tế **không phủ trắng lên ảnh**.
- **Vật thể bên trong (`Matter.js`):**
  - Không tách nền: các tấm ảnh được lồng vào khung **Quả châu Giáng Sinh (Ornament)** viền vàng đồng hoặc **Thẻ Polaroid mini viền trắng** có lỗ xỏ dây; ảnh giữ nguyên màu gốc, không phủ tint.
  - Xen kẽ là các icon Giáng Sinh nhỏ (bông tuyết, kẹo gậy, hộp quà, chuông vàng) cùng rơi và va chạm.
- **Kỹ thuật & hiệu năng:**
  - Ranh giới hình tròn tạo bằng các segment tĩnh xếp quanh vòng tròn; bán kính và vị trí body tính theo kích thước canvas thực tế (world units), cập nhật lại khi resize.
  - Ảnh vẽ trong canvas được cache thành sprite offscreen để giữ 60fps; giới hạn tối đa **26 ảnh** trong cầu (lấy mẫu đều từ bộ ảnh; ảnh còn lại vẫn xem được ở Màn 4).
  - Khi mở màn, đặt vị trí ban đầu không chồng lấn và để chúng rơi xuống tự nhiên.
- **Tương tác & điều khiển:**
  - Kéo, ném các tấm ảnh/quả châu nảy tưng tưng bên trong ranh giới hình tròn của quả cầu tuyết (`MouseConstraint` + touch).
  - Nút **"Lắc quả cầu"** (và hỗ trợ `DeviceMotion` lắc điện thoại) để tung toàn bộ ảnh và tuyết bay loạn lên rồi rơi xuống lại; phím `Space` khi đang ở Màn 2 cũng lắc cầu.
    - Trên iOS 13+ cần gọi `DeviceMotionEvent.requestPermission()` trong cử chỉ người dùng (bấm nút) và chỉ hoạt động trên HTTPS. Nếu bị từ chối/không hỗ trợ thì chỉ dùng nút bấm.
  - **Bấm vào một tấm ảnh** (phân biệt với kéo/ném bằng ngưỡng di chuyển nhỏ) -> Mở **Modal Xem Chi Tiết 2.5D (Màn 3)**.
  - **"Ảnh ngẫu nhiên"**: mở ngay một ảnh chưa xem (ưu tiên) để khơi gợi khám phá.
  - **Mức tuyết**: 3 chế độ `Nhẹ / Vừa / Bão tuyết` (số lượng hạt, tốc độ rơi và độ đung đưa thay đổi theo chế độ; tôn trọng `prefers-reduced-motion`).
  - Ảnh đã xem có huy hiệu ✓ nhỏ trên quả châu; nút chuyển *"Tiếp tục: Ngắm cây thông"* (kèm số ảnh chưa xem) để sang **Màn 4**; chương "Thiệp chúc" trên topbar mở thiệp cuối.

### Màn 3: Ảnh nổi 2.5D với Tuyết rơi có chiều sâu (Concept 3 — Depth Map Snowfall)
*(Mở dạng Modal / Overlay khi bấm vào bất kỳ ảnh nào ở Màn 2 hoặc Màn 4)*

- **Thị giác máy tính (Pre-processed):** Dùng ảnh gốc + ảnh `depth.webp` (grayscale depth map tạo sẵn bằng AI).
  - **Chiều depth:** `0 = xa, 255 = gần` (đã normalize min–max theo từng ảnh trong `preprocess.py`). Nếu model xuất disparity (cao = gần) thì giữ nguyên chiều đó và ghi rõ trong code; shader phải khớp.
  - File depth lưu **lossless** (hoặc quality ≥ 95) để tránh banding ở vùng gradient.
  - **Màu sắc:** texture ảnh là sRGB nên shader phải xuất đúng không gian màu (`#include <colorspace_fragment>` trong `ShaderMaterial` của Three.js) để ảnh hiển thị **đúng màu và độ sáng như ảnh gốc**, không bị tối.
- **Hiệu ứng WebGL (`Three.js`, dynamic import khi mở modal lần đầu):**
  - **2.5D Parallax:** Custom GLSL shader dịch chuyển UV theo độ sâu `depth` khi người xem rê chuột hoặc nghiêng điện thoại (`DeviceOrientation`, xin quyền trên iOS như Màn 2), giúp nhân vật nổi hẳn lên khỏi hậu cảnh.
    - Biên độ dịch `0.015–0.025`; scale/overscan ảnh nhẹ (hoặc clamp UV) để không lộ mép khi parallax.
  - **Tuyết rơi tách lớp 3D:** Hệ thống hạt tuyết có tọa độ chiều sâu `z`. Khi render, so sánh `z` của hạt tuyết với `depth` của ảnh tại pixel tương ứng: hạt ở xa rơi **phía sau lưng** nhân vật (nhỏ, mờ), hạt ở gần rơi **phía trước mặt** (to hơn, bokeh vàng/trắng lấp lánh).
  - **Quản lý tài nguyên:** Dùng lại một `WebGLRenderer` duy nhất (hoặc `dispose()` geometry/material/texture/renderer khi đóng modal). Chỉ nạp texture của ảnh hiện tại và ảnh kề (preload) để tránh phình bộ nhớ.
  - **Fallback:** Nếu trình duyệt không có WebGL hoặc lỗi khởi tạo, hiển thị ảnh tĩnh `full` + caption + Next/Prev bình thường.
- **Nội dung & công cụ:**
  - Hiển thị caption riêng của tấm ảnh, bộ đếm `hiện tại / tổng`, nút đóng.
  - **Thanh công cụ:** bật/tắt tuyết, bật/tắt parallax tự động (xoay nhẹ theo quỹ đạo), trình chiếu (tự chuyển ảnh mỗi ~5s kèm thanh tiến độ), toàn màn hình; trên thiết bị cảm biến có nút bật con quay hồi chuyển.
  - **Điều hướng:** Next/Prev, vuốt ngang trên mobile, click nền để đóng, focus trap, phím tắt `Esc` (đóng), `←/→` (đổi ảnh), `Space` (bật/tắt trình chiếu), `S` (tuyết), `A` (auto-parallax), `F` (toàn màn hình).
  - Mở ảnh sẽ đánh dấu ảnh đó là "đã xem" và tạm dừng hoạt ảnh của màn phía sau để tiết kiệm CPU.

### Màn 4: Cây thông Noel ghép từ hàng trăm khoảnh khắc (Concept 2 — Tree Photomosaic)
- **Thị giác máy tính (Pre-processed):** Thuật toán xếp lưới ảnh thành hình **Cây thông Noel** (gồm ngôi sao vàng trên đỉnh, tán lá hình tam giác xếp tầng, các chấm quả châu điểm nhấn và gốc cây) bằng cách so khớp màu sắc trung bình của từng tấm ảnh với màu mục tiêu trên template cây thông.
  - **Template:** lưới `25 cột × 32 hàng` (ô vuông), `cellSize = 128px` trong hệ tọa độ gốc → canvas logic `3200 × 4096` (hoặc lưới tương đương, tỷ lệ khung ~25:32). Template gồm: sao 5 cánh ở đỉnh, 3 tầng tam giác cân thu nhỏ dần, thân chữ nhật ở đáy, các ô "quả châu" rải đều theo mẫu cố định.
  - **Màu mục tiêu & matching:** So khớp trong không gian màu **CIELAB** (deltaE) với các màu: xanh thông cho tán, vàng cho sao, đỏ/vàng/trắng cho quả châu, nâu cho thân. Phân bổ ảnh đều khắp bộ ảnh (phạt ảnh vừa dùng ở hàng/cột/ô trước, phạt theo số lần xuất hiện) để mọi ảnh đều góp mặt (với 39 ảnh: 100% ảnh được dùng, tối đa ~10 ô/ảnh).
  - **Màu ảnh:** Ô ảnh **không bị phủ tint** để giữ nguyên màu/sáng như ảnh gốc; vai trò từng ô được thể hiện bằng **viền mảnh + quầng sáng** màu theo role (sao: vàng đồng, quả châu: đỏ/vàng có nhịp nhấp nháy nhẹ, thân: nâu trầm, lá: xanh thông rất nhạt).
- **Hiển thị & Tương tác (`Canvas 2D`):**
  - Nền khung cây thông xanh thông đậm có ánh sáng trời nhẹ + tuyết rơi nhỏ; canvas lưới 25×32 phủ lên trên, các ô quả châu/sao có quầng sáng nhấp nháy nhẹ (tôn trọng `prefers-reduced-motion`).
  - Chỉ vẽ các ô nằm trong viewport (culling) và cache ảnh đã decode; hỗ trợ **Zoom (cuộn chuột / chụm 2 ngón / nút − + Căn giữa)** và **Pan (kéo)** mượt mà với giới hạn min/max zoom, có animation mượt khi zoom nút / căn giữa.
  - **Hover:** hiện tooltip caption của ô ảnh đang trỏ tới.
  - **Bấm vào bất kỳ ô ảnh nào** trên cây thông (phân biệt click với kéo) -> Mở **Modal 2.5D (Màn 3)** của chính tấm ảnh đó; ô đã xem có huy hiệu ✓.
  - **"Khám phá ảnh chưa xem"**: tự pan/zoom tới một ô chưa xem, làm nổi ô đó kèm tooltip caption rồi mở modal; khi tất cả đã xem thì nút đổi thành *"Mở thiệp chúc"*.
  - Nút **"Đọc thiệp chúc"** mở thiệp cuối.

### Kịch bản dẫn dắt & tính năng bổ sung (dùng chung)
- **Topbar:** logo sao (bấm quay về Màn 2), 3 chương `I Quả cầu` / `II Cây thông` / `III Thiệp chúc` (phím tắt `G` / `T` / `C`), chip tiến độ `x / N đã xem` (vòng tròn đồng cổ chạy theo %), nút bật/tắt âm thanh.
- **Trạng thái "đã xem":** lưu trong `sessionStorage` (khoá `xmas-gift:visited`), lọc theo id ảnh còn tồn tại; cập nhật huy hiệu ✓ trên quả cầu, ô mosaic và toast khi vừa mở hết.
- **Thiệp chúc cuối (Màn III):** overlay thiệp giấy ngà có viền đồng, 3 ảnh polaroid xếp lớp (ảnh đầu / giữa / cuối bộ), lời chúc, lời kết, chữ ký, thống kê (số ảnh đã xem, số ô mosaic), nút *"Về quả cầu kỷ niệm"* và *"Xem lại từ đầu"* (xoá trạng thái đã xem và tải lại).
- **Toast:** thông báo nổi ở đáy màn hình kèm hành động (ví dụ "Bạn đã mở hết N khoảnh khắc!" → "Mở thiệp chúc").
- **Khi mở modal / thiệp:** khoá cuộn nền (`body.modal-open` / `body.card-open`), tạm dừng hoạt ảnh Matter.js / mosaic / tuyết (tiết kiệm pin), trả focus về phần tử mở khi đóng.
- **Chi tiết thẩm mỹ:** icon SVG nét mảnh thay cho emoji ở thanh điều hướng (emoji chỉ còn trong caption mặc định), nền giấy có hạt nhiễu rất nhẹ, hạt lấp lánh khi lau sương, font Google Fonts (Playfair Display + Be Vietnam Pro).
- **Giao diện tinh gọn:** mỗi màn chỉ giữ tiêu đề, một câu lời dẫn ngắn và nút hành động; đã bỏ danh sách bước hướng dẫn dài (Màn 2), dòng gợi ý dưới quả cầu, chân trang chú thích cây thông và dòng phím tắt dài trong modal (hướng dẫn còn lại nằm ở nhãn nút + tooltip).

---

## 2. Tech Stack đề xuất

### A. Script xử lý dữ liệu trước (Python - chạy 1 lần trên máy)
- **Ngôn ngữ:** Python 3.10+
- **Thư viện:**
  - `Pillow`, `numpy`: Resize ảnh, nén `.webp`, tính màu trung bình (RGB / CIELAB) cho Photomosaic.
  - `pillow-heif` (tùy chọn): đọc ảnh `.heic`/`.heif` từ iPhone.
  - `transformers`, `torch` (dùng model `depth-anything/Depth-Anything-V2-Small-hf`): Tạo ảnh grayscale Depth Map cho từng ảnh gốc.
  - *(Fallback nếu máy không có GPU mạnh: `Depth-Anything-V2-Small` chạy CPU vẫn rất nhanh cho 20–100 ảnh, mỗi ảnh vài giây).*
- **Yêu cầu script:**
  - Sắp xếp ảnh đầu vào theo tên file để kết quả ổn định; sanitize tên file có dấu/space thành `id` dạng `photo_001`, `photo_002`...
  - **Incremental:** bỏ qua ảnh đã có đủ output (full + thumb + depth) nếu file gốc không đổi; khi sinh lại `manifest.json` phải **giữ nguyên `caption`, `recipientName`, `greeting`, `title` và mọi trường trong `story` đã có** (merge theo `id`).
  - **Ảnh bị xoá khỏi `raw_photos/`:** script **tự dọn** file `full/`, `thumbs/`, `depth/` của ảnh không còn nguồn (stale), loại khỏi `manifest.json`, lưu caption cũ vào state để khôi phục nếu ảnh được thêm lại; ảnh gốc chưa bao giờ bị đụng tới.
  - **Kiểm tra đầu vào:** báo lỗi rõ ràng nếu `raw_photos/` rỗng hoặc có file không đọc được; hỗ trợ tạo **vài ảnh placeholder** (vẽ bằng Pillow) khi `raw_photos/` trống để test chạy ngay, nhưng không ghi đè ảnh người dùng.
  - **Depth:** xuất PNG/WebP lossless (hoặc quality ≥ 95), grayscale `0 = xa, 255 = gần`, normalize min–max theo từng ảnh. Bỏ qua bước depth nếu ảnh đã có depth tương ứng.
  - **Thumb:** crop vuông giữa **192×192** (`.webp` quality 80) để mosaic trên màn hình lớn/zoom vẫn nét.
  - **Audio:** ghi trường `"audio": "audio/jingle-lofi.mp3"` nếu file tồn tại trong `public/audio/`, ngược lại `""` (frontend tự chuyển sang bản Jingle Bells tổng hợp bằng WebAudio).
  - Không xóa/sửa file gốc trong `raw_photos/`.

### B. Frontend (Static Web)
- **Framework/Build tool:** `Vite` + `Vanilla TypeScript` (hoặc `React` + `Tailwind CSS` nếu muốn code UI nhanh).
- **Thư viện cốt lõi:**
  - `matter-js`: Vật lý 2D cho Quả cầu tuyết (Màn 2).
  - `three`: Shader 2.5D Depth Parallax + Layered Snowfall (Màn 3) — **dynamic import** khi mở modal lần đầu.
  - `HTML5 Canvas 2D`: Frost Reveal (Màn 1) và Pan/Zoom Tree Photomosaic (Màn 4).
- **Yêu cầu chung:**
  - `vite.config.ts`: dùng `base: './'` (hoặc cấu hình theo nền tảng deploy) để asset path không phụ thuộc root.
  - `index.html`: thêm `<meta name="robots" content="noindex">` (quà riêng tư), `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`.
  - Xử lý `prefers-reduced-motion`: giảm/ tắt tuyết rơi, nhấp nháy đèn, rung lắc.

---

## 3. Cấu trúc thư mục dự án

```text
e:\An\
├── raw_photos/                  # Người dùng bỏ ảnh gốc (.jpg, .png, .heic...) vào đây
├── scripts/
│   ├── requirements.txt         # pillow, numpy, torch, transformers, pillow-heif (tùy chọn)
│   ├── preprocess.py            # Script tạo assets + manifest.json + mosaic layout
│   └── placeholder_photos/      # Ảnh mẫu tự sinh khi raw_photos/ trống
├── public/
│   ├── audio/
│   │   └── jingle-lofi.mp3      # (Tùy chọn) Nhạc nền Giáng Sinh nhẹ
│   └── assets/
│       ├── full/                # Ảnh đã resize (max 1080px) dạng .webp
│       ├── depth/               # Ảnh depth map grayscale dạng .webp lossless (cùng tên)
│       ├── thumbs/              # Ảnh vuông nhỏ (192x192 .webp) cho Mosaic, Snowglobe, thiệp
│       └── manifest.json        # Dữ liệu ảnh + story + audio + tọa độ cây thông mosaic
├── src/
│   ├── main.ts                  # Điều phối 4 màn + topbar + thiệp chúc + toast + phím tắt
│   ├── style.css                # Giao diện "thiệp giấy ngà" (editorial card)
│   ├── audio.ts                 # Nhạc nền mp3 hoặc hộp nhạc WebAudio + SFX
│   ├── asset.ts                 # Helper resolve đường dẫn tương đối theo base
│   ├── types.ts                 # Kiểu dữ liệu manifest + Story + resolveStory()
│   ├── vite-env.d.ts
│   └── scenes/
│       ├── FrostReveal.ts       # Màn 1: Lau tuyết + tiến độ
│       ├── Snowglobe.ts         # Màn 2: Quả cầu tuyết Matter.js + chế độ tuyết + ✓
│       ├── DepthViewerModal.ts  # Màn 3: Three.js 2.5D + tuyết trước/sau + toolbar
│       └── TreeMosaic.ts        # Màn 4: Cây thông Noel Photomosaic Pan/Zoom + tooltip
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

---

## 4. Schema dữ liệu `public/assets/manifest.json`

Script `preprocess.py` sinh ra file `manifest.json` (version 2) theo cấu trúc sau (người dùng có thể tự sửa `caption`, `recipientName`, `greeting`, `title` hoặc `story` sau khi chạy script; lần chạy lại phải giữ nguyên các trường đã sửa).

**Lưu ý:** mọi đường dẫn là **tương đối** (`assets/...`, không có `/` đầu) để hoạt động với `base: './'` và khi deploy lên subpath.

```json
{
  "version": 2,
  "title": "Merry Christmas!",
  "recipientName": "Như An",
  "greeting": "Chúc bạn một mùa Giáng Sinh thật ấm áp và nhiều niềm vui!",
  "audio": "",
  "story": {
    "year": "2026",
    "frostTitle": "Một món quà nhỏ",
    "frostSub": "Có một điều ước đang ngủ sau lớp sương. Lau nhẹ để đánh thức nhé.",
    "globeTitle": "Quả cầu kỷ niệm",
    "globeLead": "Nơi giữ những khoảnh khắc bé nhỏ. Chạm vào một tấm ảnh để bước vào chiều sâu.",
    "treeTitle": "Cây thông kỷ niệm",
    "treeLead": "Mỗi ô ảnh là một khoảnh khắc, xếp lại thành một mùa Giáng Sinh.",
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
      "caption": "Một khoảnh khắc đáng nhớ ❄️"
    }
  ],
  "mosaic": {
    "cols": 25,
    "rows": 32,
    "cellSize": 128,
    "cells": [
      {
        "x": 12,
        "y": 0,
        "photoId": "photo_016",
        "tint": "#FFC83D",
        "role": "star"
      }
    ]
  }
}
```

- `avgColor` là RGB trung bình (0–255); script cũng dùng giá trị này để matching trong CIELAB.
- `role`: một trong `star | leaves | ornament | trunk`.
- `tint`: màu định danh của role, frontend dùng để vẽ **viền mảnh + quầng sáng** quanh ô ảnh (không phủ lên ảnh để giữ màu gốc).
- `audio`: `"audio/jingle-lofi.mp3"` nếu có file trong `public/audio/`, ngược lại `""`.
- `story`: toàn bộ chữ kể chuyện (tiêu đề từng màn, lời dẫn, lời kết, chữ ký, năm); trường thiếu sẽ rơi về mặc định trong `src/types.ts` (`resolveStory`).
- Các ô không thuộc cây thông không xuất hiện trong `cells`.

---

## 5. Hướng dẫn chi tiết cho Agent triển khai

1. **Bước 1 — Khởi tạo project & dependencies:**
   - Tạo project Vite (Vanilla TS hoặc React + Tailwind), cài `matter-js`, `three`, `@types/matter-js`, `@types/three`.
   - Tạo sẵn thư mục `raw_photos/` và hướng dẫn người dùng thả ảnh vào (hoặc tạo vài ảnh placeholder để test chạy ngay nếu `raw_photos/` đang trống, không ghi đè ảnh thật).
   - Cấu hình `base: './'` trong `vite.config.ts`.
2. **Bước 2 — Viết `scripts/preprocess.py`:**
   - Đọc tất cả ảnh trong `raw_photos/` (hỗ trợ `.jpg`, `.jpeg`, `.png`, `.webp`; `.heic` nếu có `pillow-heif`; tự động sửa hướng EXIF bằng `ImageOps.exif_transpose`).
   - Sắp xếp theo tên file, sanitize id; bỏ qua ảnh đã xử lý đủ và giữ lại caption cũ khi merge manifest.
   - Xuất ảnh `full/` (giữ tỷ lệ, cạnh dài tối đa `1080px`, `.webp` quality `85`), ảnh `thumbs/` (crop vuông ở giữa `192x192`, `.webp` quality `80`).
   - Chạy `Depth-Anything-V2-Small` tạo bản đồ độ sâu grayscale và lưu vào `depth/` dưới dạng `.webp` **lossless** (hoặc quality ≥ 95), normalize min–max, chiều `0 = xa, 255 = gần`.
   - Sinh lưới `mosaic` hình Cây thông Noel theo template ở Mục 1 — Màn 4 (sao 5 cánh + 3 tầng tam giác + thân cây + quả châu), matching màu CIELAB, giới hạn lặp liên tiếp theo hàng/cột.
   - Phân bổ ảnh đều (phạt lặp liên tiếp theo hàng/cột và phạt theo tần suất dùng) để mọi ảnh đều xuất hiện; không phủ `tint` lên ảnh, chỉ dùng `tint` làm màu viền/quầng theo role.
3. **Bước 3 — Xây dựng 4 module giao diện:**
   - **Màn 1 (`FrostReveal.ts`):** Canvas phủ toàn màn hình (tôn trọng DPR ≤ 2), vẽ lớp sương tuyết bán đục (có họa tiết bông tuyết nhẹ, không phải blur thật), dùng `globalCompositeOperation = 'destination-out'` để xóa theo nét vẽ chuột/touch. Tính phần trăm pixel đã lau bằng canvas phụ nhỏ mỗi ~250ms, báo tiến độ qua `onProgress` để cập nhật thanh % + lời nhắn, tự động mở màn khi đạt `>= 65%`; có nút "Bỏ qua".
   - **Màn 2 (`Snowglobe.ts`):** Vẽ khung quả cầu tuyết bằng CSS + Canvas `Matter.js` bên trong. Tạo tường ranh giới hình tròn bằng các segment tĩnh xếp theo vòng tròn (tính theo kích thước canvas, cập nhật khi resize). Render ảnh thành sprite offscreen (quả châu viền vàng đồng hoặc polaroid mini), tối đa 26 ảnh trong quả cầu. Thêm nút **"Lắc quả cầu"** (và phím `Space`) áp lực ngẫu nhiên lên các body; hỗ trợ `DeviceMotion` có xin quyền trên iOS; đặt `mouse.pixelRatio = dpr` để toạ độ kéo/ném của Matter khớp với canvas backing store trên màn hình DPR > 1 (điện thoại, Retina, Windows scaling); phân biệt click với kéo để mở Màn 3; `setSnowMode('light'|'normal'|'storm')`; `setVisited(ids)` vẽ huy hiệu ✓.
   - **Màn 3 (`DepthViewerModal.ts`):** Dynamic import `three`; dùng `PlaneGeometry` với custom `ShaderMaterial` đọc `uTexture` (`full`) và `uDepthMap` (`depth`), dịch chuyển UV theo `uMouse` (biên độ nhẹ `0.015 - 0.025`, overscan/clamp để không lộ mép ảnh), thêm `#include <colorspace_fragment>` để giữ đúng màu sRGB. Thêm hệ thống `Points` tuyết rơi 3D dùng `depth` để ẩn/làm mờ hạt tuyết khi hạt nằm sau chủ thể. Dùng lại/dispose tài nguyên WebGL khi đóng; fallback ảnh tĩnh nếu không có WebGL; toolbar tuyết / auto-parallax / trình chiếu / toàn màn hình / gyro; Next/Prev, vuốt, click ngoài, focus trap, phím tắt `Esc ←/→ Space S A F`.
   - **Màn 4 (`TreeMosaic.ts`):** Canvas 2D vẽ `mosaic.cells` theo tỷ lệ màn hình (kích thước logic `cols × rows × cellSize`), cache ảnh đã decode, culling ô ngoài viewport. Hỗ trợ kéo (pan), cuộn/pinch (zoom) + nút zoom/căn giữa có animation, tooltip caption khi hover, huy hiệu ✓ cho ô đã xem, `focusNextUnseen()` tự pan/zoom tới ô chưa xem, tôn trọng `prefers-reduced-motion`, và phân biệt click/tap với kéo để mở `DepthViewerModal`.
4. **Bước 4 — Kiểm thử & Đóng gói:**
   - Kiểm tra responsive trên Desktop (1440px), Mobile dọc (390×844, 360×640) và Mobile xoay ngang (844×390); thử cảm ứng thật (touch events: lau sương, kéo ảnh, chạm mở modal, vuốt đổi ảnh, pinch zoom cây thông).
   - Đảm bảo `npm run build` ra thư mục `dist/` sạch lỗi, sẵn sàng deploy lên Cloudflare Pages / Vercel / GitHub Pages (kể cả subpath).

---

## 6. Tiêu chí nghiệm thu (Acceptance Checklist)

- [ ] **Build & deploy:** `npm run build` thành công, không lỗi TypeScript; mở `dist/` qua đường dẫn tương đối (kể cả subpath) không 404 asset.
- [ ] **Màn 1:** Lau đạt ≥ 65% tự chuyển cảnh; nút "Bỏ qua" hoạt động; nét lau khớp con trỏ/ngón tay trên mobile; không giật khi lau.
- [ ] **Màn 2:** Ảnh rơi ổn định trong cầu ít nhất 30 giây không văng ra ngoài; kéo/ném mượt bằng cả chuột lẫn ngón tay (kể cả máy DPR 2–3); nút "Lắc quả cầu" hoạt động; chạm ảnh mở đúng Màn 3; bấm "Cây thông kỷ niệm" sang Màn 4.
- [ ] **Màn 3:** Parallax phản hồi chuột/nghiêng máy; không lộ mép ảnh; tuyết có lớp trước/sau; mở modal < 500ms với ảnh đã cache; đóng modal không rò rỉ WebGL (mở/đóng 20 lần không crash); Next/Prev/Esc/bàn phím hoạt động; fallback ảnh tĩnh khi không có WebGL.
- [ ] **Màn 4:** Cây thông hiện đúng dáng (sao, 3 tầng, thân); ảnh giữ nguyên màu/sáng như gốc (không bị phủ tint tối); zoom/pan mượt có giới hạn; hover hiện tooltip; click đúng ô mở đúng ảnh; nút "Khám phá ảnh chưa xem" hoạt động; không lỗi console khi ảnh ít (15 ảnh) hoặc nhiều (100 ảnh).
- [ ] **Trải nghiệm chung:** Topbar chuyển chương + phím tắt `G/T/C`; chip tiến độ và huy hiệu ✓ cập nhật đúng; toast hoàn tất mở được thiệp; thiệp chúc hiển thị đủ 3 ảnh, lời chúc, thống kê, nút xem lại; thiệp/modal không tràn ngang trên mobile 331–390px.
- [ ] **Điện thoại:** Trên màn hình 390×844 và 360×640 không tràn ngang; màn đầu thấy quả cầu + nút chương tiếp theo (390×844); xoay ngang 844×390 thấy trọn quả cầu, modal và khung cây thông; vuốt ngang trong modal đổi ảnh, chạm ô cây thông mở đúng ảnh, pinch zoom hoạt động; nút nhỏ có vùng chạm mở rộng ngầm trên màn hình cảm ứng.
- [ ] **Màu sắc:** Ảnh ở Màn 2, 3, 4, thiệp chúc và modal hiển thị đúng tông như ảnh gốc (không tối hơn).
- [ ] **Phi chức năng:** Không có lỗi console / request 404 trên desktop 1440px, mobile 390px và khi xoay ngang; âm thanh tự phát sau tương tác đầu tiên (lau sương / chạm phím), phát mp3 nếu có hoặc bản Jingle Bells tổng hợp bằng WebAudio nếu thiếu file (không 404), nút loa tắt được và giữ trạng thái tắt; `prefers-reduced-motion` được tôn trọng; các nút có aria-label, modal có focus trap.
- [ ] **Preprocess:** Chạy lại script không ghi đè caption/recipientName/greeting/title/story đã sửa; ảnh đã xoá khỏi `raw_photos/` được dọn khỏi `full/thumbs/depth` + manifest; không sửa/xóa ảnh trong `raw_photos/`; `raw_photos/` rỗng vẫn tạo được placeholder để test.
