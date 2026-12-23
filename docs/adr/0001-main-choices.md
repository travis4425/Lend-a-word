# ADR 0001: các lựa chọn chính

Ngày 23/12/2026. Claude quyết khi Travis vắng mặt, Travis có thể đổi.

1. **Model chỉ đoán nghĩa, không viết lời nói ra.** Câu gửi cho hãng là câu cố định điền điều đã xác nhận. Đổi lại, lời nói kém linh hoạt.
2. **Trang giả lập dùng đúng giao thức tin nhắn của Conversation Relay.** Nhờ vậy phần lớn mã được thử mà không tốn tiền.
3. **Chưa dùng Next.js và PostgreSQL.** Bản đầu chưa cần lưu gì, và một máy chủ thì dễ giữ chạy đến 17/2. Hồ sơ chốt idea có ghi hai thứ này; thêm ở lát 6 nếu trang lời thoại cần.
4. **Chưa dùng Agent Connect.** Conversation Relay đã đủ điều kiện của đề. Xem lại khi có mã 25 USD.
5. **Có bộ đọc bằng luật khi model hỏng hoặc hết lượt.** Bộ luật được viết theo 10 câu mẫu, nên điểm cao trên 10 câu đó không chứng minh nó hiểu người thật.
