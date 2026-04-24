# ve-tau

Công cụ giải mã payload `_data` từ API [dsvn.vn](https://dsvn.vn) (Đường sắt Việt Nam) và xuất ra bảng giá vé tàu dưới dạng HTML.

API dsvn.vn trả về dữ liệu đã được mã hóa bằng một bit-rotation cipher tự chế (`clientService.JE` / `clientService.JD`). Script này tái hiện lại thuật toán đó để đọc response ngoài trình duyệt.

![Demo](demo.png)

## Cấu trúc

| File | Vai trò |
|------|---------|
| [dsvn-crypto.js](dsvn-crypto.js) | Thuật toán mã hóa/giải mã (encrypt/decrypt) — port lại từ `clientService.JE`/`JD` |
| [decode.js](decode.js) | CLI: đọc `input.json` → giải mã → ghi `output.json` + sinh report |
| [report.js](report.js) | Dựng report HTML (bảng giá theo loại chỗ, có filter theo mã tàu) từ dữ liệu đã giải mã |
| [input.json](input.json) | Payload raw copy từ DevTools (chuỗi base64 hoặc object có field `_data`) |
| [output.json](output.json) | Kết quả giải mã (JSON đã parse) |
| `report-{MaGaDi}-{MaGaDen}-{YYYY-MM-DD}.html` | Bảng giá vé xuất ra để xem trên trình duyệt (tên file theo ga đi/ga đến/ngày xuất phát, tự ghi đè) |
| `.env` | Context để giải mã (không commit, xem `.env.example`) |

## Yêu cầu

- Node.js 18+ (dùng `TextEncoder` / `TextDecoder` sẵn có)
- Không cần `npm install` — script chỉ dùng `crypto` và `fs` của Node core.

## Cài đặt

```bash
cp .env.example .env
```

Mở `.env` và điền context. Các giá trị này lấy từ DevTools của Chrome khi đang ở dsvn.vn:

| Biến | Lấy từ đâu | Khi nào cần |
|------|-----------|-------------|
| `DATA_PADDING` | Console: `angular.element(document.body).scope().$root.$config.DataPadding` | Luôn cần nếu có |
| `CLIENT_ID` | Application → Local Storage → `ngStorage-c` → `ClientId` | Khi đã login |
| `USERNAME` | Application → Local Storage → `ngStorage-c` → `Name` | Khi đã login |
| `IS_TRUSTED` | `true` nếu đã login, `false` nếu đang là khách | Luôn |

> Nếu đang duyệt dưới dạng guest (chưa login), chỉ cần `DATA_PADDING` và `IS_TRUSTED=false`. `CLIENT_ID` và `USERNAME` để trống.

## Cách dùng

1. **Copy payload từ dsvn.vn**
   - Mở DevTools → Network, thực hiện thao tác tra cứu vé (ví dụ tìm tàu).
   - Tìm request `https://dsvn.vn/api/banveweb/SearchTauByGaDiGaDenNgayXP`.
   - Copy body response dán vào [input.json](input.json). Chấp nhận 3 dạng:
     - Chuỗi base64 thuần: `"AbCdEf..."`
     - Object có `_data`: `{"_data": "AbCdEf..."}`
     - Object lồng — script sẽ tìm `_data` đệ quy.

2. **Chạy decode**
   ```bash
   node decode.js
   ```
   - Ghi ra `output.json` (JSON đã giải mã).
   - Nếu có `TauDis` trong kết quả → sinh thêm file `report-{MaGaDi}-{MaGaDen}-{YYYY-MM-DD}.html` (ví dụ `report-SGO-DTR-2026-05-08.html`) và mở trong trình duyệt. File đã có sẽ bị ghi đè.

   Ghi ra file khác:
   ```bash
   node decode.js my-output.json
   ```

3. **Chỉ sinh lại report** (không giải mã lại):
   ```bash
   node report.js
   ```

## Fallback khi decode lỗi

Nếu context trong `.env` sai nhưng **chưa login** (không có `userKey`), script sẽ tự brute-force 8 giá trị `DATA_PADDING` từ 0–7 và dùng cái đầu tiên cho ra JSON hợp lệ. Output sẽ in giá trị padding đã dùng — nên cập nhật lại `.env`.

Nếu đã login mà decode vẫn hỏng → nhiều khả năng `USERNAME` trong `.env` không khớp. `userKey` được derive từ `md5(md5(USERNAME.toUpperCase()).toUpperCase())` nên sai 1 ký tự là hỏng toàn bộ, không brute-force được.

## Về thuật toán

Mã hóa là bit-rotation cipher stateless theo từng byte:

- **Key derivation**: `userKey = double-MD5(username.toUpperCase())` → byte array 16 byte. Khi chưa login: `userKey = null`.
- **Shift amount** cho byte thứ `k`: `(userKeyBitCount + dataBitCount + padding + extraShift) % 8`
- **Hướng shift**: quyết định bởi `parity(byteBits) XOR dataParity XOR userKeyParity`. Parity `true` → right-shift khi encrypt / left-shift khi decrypt, và ngược lại.

Mỗi byte mã hóa chỉ phụ thuộc vào byte gốc, `keyByte` ở vị trí tương ứng, và các tham số tổng hợp trên toàn thông điệp — nên encrypt/decrypt hoàn toàn đối xứng.

Xem `encrypt()` / `decrypt()` trong [dsvn-crypto.js](dsvn-crypto.js) để biết chi tiết.

## Self-test

Chạy trực tiếp module crypto để kiểm tra round-trip:

```bash
node dsvn-crypto.js
```

In ra encrypt/decrypt cho cả hai trường hợp (guest và logged-in), kèm flag `Match: true/false`.
