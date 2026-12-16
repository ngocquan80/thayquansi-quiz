# Hướng dẫn cấu hình Cloudflare WAF & Rate Limiting (`quiz.thayquansi.id.vn`)

Tài liệu này bổ sung cho **Mục #16** trong báo cáo kiểm định thực tế.

## 1. Vì sao cần lớp bảo vệ tầng Zone của Cloudflare?

Trong mã nguồn Worker hiện tại (`src/worker/`):
1. **`EphemeralRateLimiter` (`src/worker/rate-limit.ts`)** lưu bộ đếm trong bộ nhớ `Map` nội bộ của từng **isolate** Worker (chi phí `0đ`, không tốn thêm KV/DO reads). Khi isolate khởi động lại hoặc lưu lượng phân tán qua nhiều PoP Cloudflare, bộ đếm này không đồng bộ toàn cục.
2. **`checkSameOrigin()` (`src/worker/security.ts`)** chặn mọi request có header `Origin` khác tên miền, nhưng **chủ động cho qua khi thiếu `Origin`** để tránh chặn nhầm các proxy trường học hoặc trình duyệt/WebView cũ. Do `POST /api/rooms/:pin/join` không bật Turnstile (để học sinh vào phòng nhanh), một script tự động ngoài trình duyệt biết mã PIN của phòng **chưa khóa** có thể gửi hàng loạt yêu cầu vào phòng.

> **Lưu ý về cơ chế đếm của Cloudflare Rate Limiting:** Cloudflare Rate Limiting Rules cũng đếm **theo từng trung tâm dữ liệu Cloudflare (`cf.colo.id`)**, không đồng bộ toàn cầu. Tuy nhiên bộ đếm này bền hơn isolate Worker restart và chặn lưu lượng xấu **trước khi chạy vào Worker** (giảm tiêu thụ Workers Free requests/day).

## 2. Tổng quan bề mặt API / WebSocket của `quiz.thayquansi.id.vn`

| Route | Phương thức | Giới hạn nội bộ trong Worker | Ghi chú cho WAF |
|---|---|---|---|
| `/api/rooms` | `POST` | `10 req / 5 phút / IP` + Turnstile | Chỉ giáo viên tạo phòng |
| `/api/rooms/:pin` | `GET` | `60 miss (404)` hoặc `600 hit / 5 phút / IP` | Học sinh kiểm tra PIN trước khi vào |
| `/api/rooms/:pin/join` | `POST` | `450 req / 5 phút / IP` | **Ưu tiên số 1 cho Rate Limiting gói Free** |
| `/api/rooms/:pin/close` | `POST` | `60 req / 5 phút / IP` + `hostToken` SHA-256 | Giáo viên đóng & xóa phòng |
| `/api/rooms/:pin/media/:qIdx` | `GET` | `2400 req / 5 phút / IP` + nonce theo câu | **Tuyệt đối không gom chung với ngưỡng thấp của tra cứu PIN** (60–120 HS tải ảnh đồng loạt khi sang câu mới) |
| `/ws/:pin` | `GET` (Upgrade WS) | `600 req / 5 phút / IP` + kiểm tra `Origin` | Kết nối WebSocket thời gian thực |

## 3. Cấu hình Cloudflare Rate Limiting Rules (Security → WAF → Rate limiting rules)

> **Ràng buộc theo gói Cloudflare (cần tuân thủ đúng để lưu được luật trên Dashboard):**
> - **Gói Free:** tối đa **1 luật**, chu kỳ cố định `10 giây`, thời gian chặn `10 giây`; biểu thức chỉ hỗ trợ trường **`Path` (`http.request.uri.path`)** và **`Verified Bot`** — **không** hỗ trợ `http.host`, `http.request.method` hay regex `matches`.
> - **Gói Pro:** tối đa **2 luật**, trường biểu thức tương tự gói Free (`Path`, `Verified Bot`).
> - **Gói Business:** tối đa **5 luật**, bổ sung `Host` (`http.host`), `URI`, `Full URI`, `Query`, và regex `matches` (chưa có `http.request.method`).
> - **Gói Enterprise:** hỗ trợ đầy đủ `http.request.method`, header, thời gian chặn tùy chỉnh và Custom response nâng cao.
> - **Ngưỡng luôn phải tính Wi-Fi NAT trường học:** 30–60 học sinh (hoặc 2–3 lớp) dùng chung 1 IP công cộng khi cùng quét QR.

### Luật ưu tiên #1 — Tương thích gói **Free** (bảo vệ `/api/rooms/*/join`)
- **Rule name:** `TQS - Rate limit join room (NAT safe)`
- **Expression (Edit expression):**
  ```text
  (starts_with(http.request.uri.path, "/api/rooms/") and ends_with(http.request.uri.path, "/join"))
  ```
  *(Không dùng `http.host`, `http.request.method` hay `matches` để lưu được trên gói Free. Luật áp trên toàn zone `thayquansi.id.vn` — hoàn toàn an toàn miễn các subdomain khác không dùng đường dẫn `/api/rooms/.../join`.)*
- **Characteristics:** `IP`
- **Requests / Period:** `120` requests / `10 seconds` *(đủ cho ~2 lớp 60 HS vào đồng loạt sau 1 IP NAT; vẫn chặn script spam trăm request/giây)*.
- **Action:** `Block` (trả HTTP `429`; frontend `src/client/lib/api.ts` đã xử lý riêng HTTP `429` không phải JSON để hiển thị thông báo chờ vài giây thay vì báo sai mã PIN).
- **Duration:** `10 seconds` *(cố định trên gói Free)*.

### Luật bổ sung trên gói **Pro** (luật thứ 2 — tối đa 2 luật)
- **Bảo vệ tạo phòng (`/api/rooms`):**
  ```text
  (http.request.uri.path eq "/api/rooms")
  ```
  *(Không dùng `http.request.method` vì Pro chưa hỗ trợ; route `/api/rooms` chỉ phục vụ `POST` nên so khớp chính xác `eq "/api/rooms"` không ảnh hưởng các route `/api/rooms/:pin*` khác.)*
  - Ngưỡng gợi ý: `20` requests / `1 minute` / `IP` (Action: `Block`).

### Các luật bổ sung trên gói **Business / Enterprise** (từ 5 luật trở lên)
- **Khóa thêm phạm vi tên miền trên luật `#1` và `#2`:** thêm `http.host eq "quiz.thayquansi.id.vn" and ...` ở đầu biểu thức.
- **Tra cứu mã PIN (`GET /api/rooms/:pin`) — BẮT BUỘC loại trừ `/media/`:**
  ```text
  (http.host eq "quiz.thayquansi.id.vn" and http.request.uri.path matches "^/api/rooms/[0-9]{6}$")
  ```
  *(Hoặc nếu không dùng regex: `(http.host eq "quiz.thayquansi.id.vn" and starts_with(http.request.uri.path, "/api/rooms/") and not (http.request.uri.path contains "/media/") and not ends_with(http.request.uri.path, "/join") and not ends_with(http.request.uri.path, "/close"))` — tuyệt đối không dùng `starts_with(..., "/api/rooms/")` trần vì sẽ chặn nhầm ảnh câu hỏi `/api/rooms/:pin/media/:qIdx` khi 60–120 HS tải đồng loạt!)*
  - Ngưỡng gợi ý: `300` requests / `1 minute` / `IP`.
- **Đóng & xóa phòng (`/api/rooms/:pin/close`):**
  ```text
  (http.host eq "quiz.thayquansi.id.vn" and starts_with(http.request.uri.path, "/api/rooms/") and ends_with(http.request.uri.path, "/close"))
  ```
  - Ngưỡng gợi ý: `30` requests / `1 minute` / `IP` (đã có xác thực `hostToken` SHA-256 trong DO).
- **Custom response JSON (nếu gói hỗ trợ cho Rate Limiting Block):** có thể trả mã `429`, `Content-Type: application/json`, nội dung:
  ```json
  {"code":"rate_limited","message":"Mạng đang gửi quá nhiều yêu cầu cùng lúc. Vui lòng đợi vài giây rồi thử lại."}
  ```

## 4. Luật WAF tùy chỉnh tùy chọn (Security → WAF → Custom rules)

> **Cảnh báo kỹ thuật quan trọng trước khi bật:** `joinLiveRoom()` gọi `POST /api/rooms/:pin/join` bằng `fetch()` JSON nền, **không phải** tải trang HTML. Khi Cloudflare trả **`Managed Challenge`** (HTTP `403` HTML kèm header `cf-mitigated: challenge`), `fetch()` **không thể hiển thị khung xác minh cho người dùng bấm**, nên tác dụng thực tế giống hệt **`Block`** đối với bất kỳ proxy trường học/WebView cũ nào lột bỏ cả hai header `Origin` và `Sec-Fetch-Site`. (Frontend `src/client/lib/api.ts` sẽ nhận diện `403` + `cf-mitigated` để nhắc học sinh chuyển sang Chrome/Safari gốc.)
>
> Vì vậy **chỉ bật luật này khi có dấu hiệu bị script ngoài trình duyệt spam `/join`**, và nên kiểm thử trước trên chính mạng Wi-Fi trường học (lưu ý hành động `Log` trên Custom rules chỉ có ở gói **Enterprise**).

```text
(http.host eq "quiz.thayquansi.id.vn"
  and http.request.method eq "POST"
  and starts_with(http.request.uri.path, "/api/rooms/")
  and ends_with(http.request.uri.path, "/join")
  and not any(http.request.headers["origin"][*] eq "https://quiz.thayquansi.id.vn")
  and not any(http.request.headers["sec-fetch-site"][*] eq "same-origin"))
```
- **Action:** `Managed Challenge` *(trình duyệt hiện đại luôn gửi `Origin` hoặc `Sec-Fetch-Site: same-origin` nên học sinh bình thường không bao giờ khớp luật; script `curl`/Python thiếu cả hai header sẽ bị chặn)*.

## 5. Quy trình vận hành an toàn cho giáo viên trên lớp

1. **Khóa phòng ngay sau khi đủ sĩ số:** Ở sảnh chờ (`HostLiveView`), bấm **Khóa phòng** khi lớp đã vào đủ (chặn tuyệt đối mọi lượt `join` mới, kể cả khi biết mã PIN; học sinh đang ở trong phòng vẫn tự nối lại được bằng `reconnectToken`).
2. **Đóng & xóa phòng cuối tiết:** Bấm **Tải Excel / CSV** trước, sau đó bấm **Đóng & xóa phòng** và chờ xác nhận thành công từ máy chủ. Nếu mất mạng, giữ nguyên tab và bấm thử lại khi có mạng (hoặc để phòng tự hủy sau 2 giờ không hoạt động / tối đa 4 giờ).
3. **Theo dõi Workers Logs / Traces định kỳ:** Kiểm tra `event: "room_created"`, `event: "room_closed_and_wiped"`, mã lỗi `1102` (vượt CPU) và tỷ lệ `429` trên Cloudflare Dashboard (đã bật `observability.enabled = true` và `redact_query_string = true` trong `wrangler.jsonc`).
