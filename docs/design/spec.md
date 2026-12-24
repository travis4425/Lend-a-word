# Spec một trang

**Người dùng:** người mất ngôn ngữ sau đột quỵ, nói được vài từ, muốn tự gọi điện.

**MVP:** gọi vào, nói vài từ, xác nhận bằng có/không, AI đặt taxi và dừng ngay khi người dùng nói "No".

## Yêu cầu

| # | Yêu cầu | Chấp nhận khi | Trạng thái |
|---|---|---|---|
| 1 | Hiểu vài từ rời, kể cả nói lại | 10 câu mẫu dạng chữ đọc đúng ý | Đạt với chữ; chưa thử giọng thật |
| 2 | Hỏi từng câu ngắn; trả lời bằng lời hoặc phím 1, 2 | Test cuộc gọi trọn vẹn qua được | Đạt trong giả lập |
| 3 | Hãng không nghe điều chưa xác nhận | 3000 cuộc gọi ngẫu nhiên không vi phạm | Đạt |
| 4 | Hãng hỏi điều mới thì xin chờ, hỏi lại người gọi | Câu "wheelchair" và câu ngoài danh sách | Đạt trong giả lập |
| 5 | "No" cắt ngang câu ở đầu dây bên kia | Câu đang đọc dừng dưới 1 giây | Mã đã nghe từng phần câu để dừng sớm; chưa đo, cần Conversation Relay |
| 6 | Hãng đọc sai thì tự sửa | Hãng giả lập đọc sai giờ | Đạt trong giả lập |
| 7 | Chỉ chốt khi người gọi đồng ý kết quả | Trạng thái `booked` chỉ có sau "yes" cho đúng câu hãng nói gần nhất; hãng nói thêm thì hỏi lại; lời hứa "sẽ đặt" không tính là đã đặt | Đạt |
| 8 | Có trần tiền | Giới hạn giây, số cuộc cùng lúc, mỗi ngày và mỗi số gọi đến; một người giữ tối đa 2 đường; cuộc vượt trần bị từ chối trước khi nhấc máy nên không tốn tiền | Đạt trong test |
| 9 | Người gọi giữ được bản tóm tắt; đội demo xem được lời thoại trực tiếp | Tóm tắt chỉ có điều đã xác nhận và lời hãng nói | Đạt trên trang tập; tin nhắn SMS chưa gửi thử |
| 10 | Gọi được từ trình duyệt | Có vé gọi và trang gọi | Mã đã có, chưa gọi thật |

**Không làm:** phòng khám, chẩn đoán, trị liệu, cấp cứu, tài khoản, nhiều ngôn ngữ, app di động.

## An toàn

| Nguy cơ | Cách chặn |
|---|---|
| Người lạ gọi webhook hoặc socket | Kiểm chữ ký Twilio; mỗi socket cần một vé dùng một lần, gắn với đúng cuộc gọi |
| Gọi nhầm người thật | Chỉ gọi `TAXI_NUMBER`; để trống thì dùng hãng giả lập |
| Tốn tiền | Trần giây, trần cuộc gọi, trần lượt nói; trang tập và điện thoại đếm riêng |
| Lời nói chứa lệnh cho model | Model chỉ trả dữ liệu theo khuôn, không viết câu nói ra |
| Lộ tình trạng sức khỏe | Chỉ nói "needs extra time to speak", không nói "stroke" |
| Dữ liệu cá nhân gửi cho Gemini miễn phí | Chỉ dùng thông tin bịa khi thử |
| Lưu lời thoại | Không ghi ra đĩa hay log, xóa khỏi bộ nhớ sau cuộc gọi |

## Phải đo khi có cuộc gọi thật

1. Từ lúc nói "No" đến lúc đầu dây bên kia im: mục tiêu dưới 1 giây.
2. Lời "yes" nói trước câu hỏi nhưng đến máy chủ sau: khoảng lặng chờ 4 giây có thể làm app hiểu nhầm là câu trả lời. App đang ước lượng thời gian nghe là 45 ms mỗi chữ cái, cần chỉnh theo số đo.
3. Tin nhắn từng phần (`last: false`) chứa cả câu hay chỉ phần mới: tài liệu Twilio không nói rõ.
