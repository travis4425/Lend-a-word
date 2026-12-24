# Lend a Word

[English](README.md) | Tiếng Việt

Trợ lý gọi điện cho người mất ngôn ngữ (aphasia), thường gặp sau đột quỵ. Người gọi nói vài từ. Trợ lý hỏi lại bằng câu có/không, rồi gọi hãng taxi và nói trọn câu.

**Luật chính:** hãng taxi không bao giờ nghe điều mà người gọi chưa xác nhận.

## Tình trạng

Phần hội thoại, trang luyện tập và hãng taxi giả lập đã chạy. Mã nối Twilio đã viết, phần kiểm tra chữ ký đã có test, nhưng chưa chạy với cuộc gọi thật. Chưa có người mất ngôn ngữ nào dùng thử.

## Chạy thử

Cần Node.js 22.1 trở lên. Không tốn tiền và không gọi cho ai.

```sh
npm install
cp .env.example .env
npm run dev
```

Mở http://localhost:3000, bắt đầu một cuộc gọi, rồi gõ `Taxi... hospital... Tuesday`.

## Đưa lên mạng và gọi thật

Bấm nút Deploy to Render trong [bản tiếng Anh](README.md) để có trang luyện tập trên mạng. Bản miễn phí ngủ khi không ai vào, nên lần mở đầu có thể chờ khoảng một phút.

Gọi thật cần tài khoản Twilio đã Upgrade. Các bước nằm trong mục "Real calls" của bản tiếng Anh. Trang `/phone.html` cho gọi bằng trình duyệt, đóng vai hãng taxi và xem lời thoại trực tiếp.

## Kiểm tra

`npm run check` chạy kiểm tra kiểu, lint và test. Có một test chơi 3000 cuộc gọi ngẫu nhiên, và báo lỗi nếu hãng taxi nghe phải điều chưa xác nhận.

## Bài thử giọng nói

Đặt các file thu âm tên 1 đến 10 vào `recordings/`, điền `DEEPGRAM_API_KEY` trong `.env`, cài ffmpeg, rồi chạy `npm run eval:speech`. File thu âm được gửi tới Deepgram, nên không dùng giọng của bệnh nhân thật.

## Giới hạn

Đây không phải thiết bị y tế và không dùng khi khẩn cấp. Khi thử, chỉ dùng thông tin bịa.
