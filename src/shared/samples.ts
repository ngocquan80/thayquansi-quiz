// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import type { QuizDeck } from './types';

const SAMPLE_TS = '2026-12-08T00:00:00.000Z';

export const SAMPLE_DECKS: readonly QuizDeck[] = [
  {
    id: 'sample_physics_10',
    title: 'Mẫu Vật lí 10 — Động học & Lực (đủ 5 dạng + KaTeX)',
    description: 'Bộ đề mẫu 6 câu gồm cả 5 dạng chuẩn .cqa và công thức Toán/Lí để thầy/cô thử ngay trong 10 giây.',
    public: false,
    created_at: SAMPLE_TS,
    updated_at: SAMPLE_TS,
    cover_image: null,
    questions: [
      {
        id: 'sp1',
        type: 'ABCD',
        time: '20',
        question: 'Công thức tính tốc độ trung bình trong chuyển động thẳng là gì?',
        answers: [
          { answer: '$v = s \\cdot t$', right: false },
          { answer: '$v = \\dfrac{s}{t}$', right: true },
          { answer: '$v = \\dfrac{t}{s}$', right: false },
          { answer: '$v = a \\cdot t^2$', right: false },
        ],
        explanation: 'Tốc độ trung bình bằng quãng đường đi được chia cho thời gian đi hết quãng đường đó: $v = s/t$.',
        image: null,
      },
      {
        id: 'sp2',
        type: 'ABCD',
        time: '15',
        question: 'Đúng hay Sai: Độ dịch chuyển có thể có giá trị bằng $0$ ngay cả khi quãng đường đi được khác $0$?',
        answers: [
          { answer: 'Đúng', right: true },
          { answer: 'Sai', right: false },
        ],
        explanation: 'Khi vật chuyển động theo đường kín và quay về đúng vị trí xuất phát, độ dịch chuyển $d = 0$ nhưng quãng đường $s > 0$.',
        image: null,
      },
      {
        id: 'sp3',
        type: 'CHECK',
        time: '25',
        question: 'Chọn TẤT CẢ các đại lượng vectơ sau đây:',
        answers: [
          { answer: 'Vận tốc $\\vec{v}$', right: true },
          { answer: 'Quãng đường $s$', right: false },
          { answer: 'Gia tốc $\\vec{a}$', right: true },
          { answer: 'Lực $\\vec{F}$', right: true },
        ],
        explanation: 'Vận tốc, gia tốc và lực đều có phương, chiều và độ lớn; quãng đường là đại lượng vô hướng.',
        image: null,
      },
      {
        id: 'sp4',
        type: 'TEXT',
        time: '25',
        question: 'Một vật khối lượng $m = 2\\,\\text{kg}$ chịu hợp lực $F = 10\\,\\text{N}$. Độ lớn gia tốc của vật bằng bao nhiêu $\\text{m/s}^2$? (chỉ gõ số)',
        answers: [
          { answer: '5', case_sensitive: false },
          { answer: '5,0', case_sensitive: false },
          { answer: '5.0', case_sensitive: false },
        ],
        explanation: 'Theo định luật II Newton: $a = F/m = 10/2 = 5\\,\\text{m/s}^2$.',
        image: null,
      },
      {
        id: 'sp5',
        type: 'ORDER',
        time: '30',
        question: 'Sắp xếp 4 bước của phương pháp thực nghiệm theo đúng trình tự từ trên xuống dưới:',
        answers: [
          { answer: 'Xác định vấn đề cần nghiên cứu', id: 0 },
          { answer: 'Đưa ra giả thuyết khoa học', id: 1 },
          { answer: 'Thiết kế và tiến hành thí nghiệm', id: 2 },
          { answer: 'Phân tích kết quả và rút ra kết luận', id: 3 },
        ],
        explanation: 'Quy trình thực nghiệm gồm: đặt vấn đề → giả thuyết → thí nghiệm → kết luận.',
        image: null,
      },
      {
        id: 'sp6',
        type: 'VOTING',
        time: '20',
        question: 'Thăm dò nhanh: Em cảm thấy mức độ tự tin với phần Định luật Newton hiện tại ở mức nào?',
        answers: [
          { answer: 'Rất tự tin, làm tốt bài tập' },
          { answer: 'Hiểu cơ bản, cần luyện thêm' },
          { answer: 'Còn lúng túng phần phân tích lực' },
          { answer: 'Cần thầy/cô giảng lại từ đầu' },
        ],
        explanation: 'Câu bình chọn không tính điểm, giúp giáo viên điều chỉnh tốc độ bài giảng ngay trên lớp.',
        image: null,
      },
    ],
  },
  {
    id: 'sample_warmup_general',
    title: 'Khởi động nhanh — Kiến thức phổ thông & An toàn số',
    description: '5 câu vui nhẹ nhàng dùng khởi động đầu tiết cho mọi môn học THCS/THPT.',
    public: false,
    created_at: SAMPLE_TS,
    updated_at: SAMPLE_TS,
    cover_image: null,
    questions: [
      {
        id: 'sw1',
        type: 'ABCD',
        time: '15',
        question: 'Hành tinh nào được mệnh danh là "Hành tinh Đỏ" trong Hệ Mặt Trời?',
        answers: [
          { answer: 'Sao Kim', right: false },
          { answer: 'Sao Hỏa', right: true },
          { answer: 'Sao Mộc', right: false },
          { answer: 'Sao Thủy', right: false },
        ],
        explanation: 'Bề mặt Sao Hỏa giàu oxit sắt (gỉ sắt) nên có sắc đỏ đặc trưng.',
        image: null,
      },
      {
        id: 'sw2',
        type: 'CHECK',
        time: '20',
        question: 'Những thói quen nào giúp bảo vệ tài khoản cá nhân trên mạng an toàn hơn?',
        answers: [
          { answer: 'Đặt mật khẩu mạnh, khác nhau cho từng tài khoản', right: true },
          { answer: 'Bật xác thực hai bước (2FA)', right: true },
          { answer: 'Chia sẻ mã OTP cho người gọi tự xưng hỗ trợ', right: false },
          { answer: 'Kiểm tra kỹ đường link trước khi đăng nhập', right: true },
        ],
        explanation: 'Không bao giờ cung cấp mã OTP cho bất kỳ ai.',
        image: null,
      },
      {
        id: 'sw3',
        type: 'ABCD',
        time: '15',
        question: 'Đúng hay Sai: Tệp PDF có thể giữ nguyên bố cục phông chữ khi mở trên máy tính khác nhau?',
        answers: [
          { answer: 'Đúng', right: true },
          { answer: 'Sai', right: false },
        ],
        explanation: 'PDF (Portable Document Format) được thiết kế để bảo toàn bố cục in ấn.',
        image: null,
      },
      {
        id: 'sw4',
        type: 'TEXT',
        time: '20',
        question: 'Kí hiệu hóa học của nguyên tố Oxi (Oxygen) là chữ cái nào?',
        answers: [{ answer: 'O', case_sensitive: false }],
        explanation: 'Nguyên tố Oxygen có kí hiệu hóa học là O (số hiệu nguyên tử 8).',
        image: null,
      },
      {
        id: 'sw5',
        type: 'VOTING',
        time: '15',
        question: 'Đầu tiết hôm nay lớp mình muốn khởi động theo không khí nào?',
        answers: [
          { answer: 'Học nhanh — chơi vui' },
          { answer: 'Tập trung giải bài khó' },
          { answer: 'Thảo luận nhóm sôi nổi' },
        ],
        image: null,
      },
    ],
  },
];
