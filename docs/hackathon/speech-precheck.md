# Chấm sơ bộ 10 câu bằng giọng máy

Ngày 24/12/2026. **Đây không phải bài thử đã thống nhất.** Bài thật cần người thật nói và Deepgram.

Cách làm: giọng máy Piper đọc từng mẩu, chèn khoảng lặng 0,5–1,3 giây và tiếng ồn nhẹ, hạ xuống âm thanh điện thoại 8 kHz. Whisper (`small.en` và `base.en`) nghe lại, rồi bộ luật của app đọc nghĩa. Không cho app hỏi lại câu nào.

| Giọng | Bộ câu | Sai trên 10 (`small.en` / `base.en`) |
|---|---|---|
| lessac | 10 câu gốc | 2 / 1 |
| ryan | 10 câu gốc | 4 / 5 |
| amy | 10 câu gốc | 0 / 0 |
| joe | bộ 2 | 3 / 3 |
| kristin | bộ 2 | 1 / 1 |
| hfc_female | bộ 3 | 2 / 2 |
| norman | bộ 3 | 7 / 9 |

- Bộ gốc và bộ 2 đã được dùng để sửa luật (trước khi sửa: 18/60 và 17/40 lượt sai). Bộ 3 chưa ai xem trước, và **việc sửa luật không làm kết quả bộ 3 tốt hơn** (20/40 lượt sai, trước và sau như nhau).
- Lỗi còn lại chủ yếu do khâu nghe ra chữ, không phải khâu đọc nghĩa. Whisper có lúc bịa ra câu không ai nói. Chưa rõ giọng norman sai do giọng máy khó nghe hay do bộ nghe.
- Một lỗi thật đã sửa: "Now, no wheelchair" từng bị hiểu là **cần** xe lăn.
- Câu ngắn dễ hỏng nhất: địa chỉ, số người, giờ. Nên giữ phím 1, 2 và câu hỏi có/không.
