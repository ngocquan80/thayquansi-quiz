// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { useRef, useState } from 'react';
import { SAMPLE_DECKS } from '../../shared/samples';
import type { QuizDeck } from '../../shared/types';

interface HomeViewProps {
  localDecks: QuizDeck[];
  onJoinPin: (pin: string) => void;
  onCreateNew: () => void;
  onCreateQuickPaste: () => void;
  onEditDeck: (deck: QuizDeck) => void;
  onCloneSample: (deck: QuizDeck) => void;
  onDeleteDeck: (id: string) => void;
  onLaunchLive: (deck: QuizDeck) => void;
  onOpenOffline: (deck: QuizDeck, mode: 'projector' | 'practice') => void;
  onExportCqa: (deck: QuizDeck) => void;
  onImportFile: (file: File) => void;
  importNotice: string;
  importError: string;
}

export function HomeView({
  localDecks,
  onJoinPin,
  onCreateNew,
  onCreateQuickPaste,
  onEditDeck,
  onCloneSample,
  onDeleteDeck,
  onLaunchLive,
  onOpenOffline,
  onExportCqa,
  onImportFile,
  importNotice,
  importError,
}: HomeViewProps) {
  const [pinInput, setPinInput] = useState('');
  const [pinErr, setPinErr] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinInput.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setPinErr('Vui lòng nhập đủ 6 chữ số mã PIN do giáo viên chiếu trên bảng.');
      return;
    }
    setPinErr('');
    onJoinPin(cleaned);
  };

  return (
    <div className="container stack-lg">
      {/* Split Hero: Student PIN + Teacher Quick Actions */}
      <section className="hero-grid" aria-label="Bắt đầu nhanh">
        <div className="card hero-card hero-teacher">
          <p className="eyebrow">Dành cho Giáo viên · 0đ trọn đời</p>
          <h1>Tạo trò chơi trắc nghiệm lớp học trong 1 phút</h1>
          <p className="lead">
            Dán câu hỏi từ Word/AI, nhập Excel hoặc mở tệp <code>.cqa</code> của ClassQuiz,
            chiếu mã PIN/QR cho tối đa <strong>60 học sinh</strong> chơi trực tiếp.
            <span className="hero-lead-extra">
              {' '}Không cần đăng ký tài khoản, phòng tự xóa khi đóng hoặc sau 2 giờ không hoạt động (tối đa 4 giờ).
            </span>
          </p>
          <div className="btn-row">
            <button type="button" className="btn btn-primary btn-lg" onClick={onCreateQuickPaste}>
              Dán đề nhanh từ Word
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={onCreateNew}>
              Soạn từng câu
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-lg"
              onClick={() => fileRef.current?.click()}
            >
              Mở .cqa / Excel / JSON
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".cqa,.xlsx,.json"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onImportFile(file);
                  e.target.value = '';
                }
              }}
            />
          </div>
          {importNotice && (
            <div className="alert alert-ok" role="status">
              {importNotice}
            </div>
          )}
          {importError && (
            <div className="alert alert-err" role="alert">
              {importError}
            </div>
          )}
        </div>

        <form className="card hero-card hero-student" onSubmit={handleJoinSubmit} noValidate>
          <p className="eyebrow eyebrow-accent">Dành cho Học sinh</p>
          <h2>Vào phòng chơi</h2>
          <p className="muted">
            Nhập mã PIN 6 chữ số trên bảng (hoặc dùng camera điện thoại quét mã QR). Không cần đăng nhập.
          </p>
          <label htmlFor="pin-entry" className="field-label">
            Mã PIN phòng (6 số)
          </label>
          <input
            id="pin-entry"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="Ví dụ: 482910"
            maxLength={7}
            className="input input-pin"
            value={pinInput}
            onChange={(e) => {
              setPinInput(e.target.value.replace(/[^\d\s]/g, ''));
              if (pinErr) setPinErr('');
            }}
          />
          {pinErr && (
            <p className="hint-error" role="alert">
              {pinErr}
            </p>
          )}
          <button type="submit" className="btn btn-accent btn-lg btn-block">
            Vào phòng ngay →
          </button>
          <div className="shape-strip" aria-hidden="true">
            <span className="shape-mark s0">▲</span>
            <span className="shape-mark s1">◆</span>
            <span className="shape-mark s2">●</span>
            <span className="shape-mark s3">■</span>
          </div>
        </form>
      </section>

      {/* Teacher's Local Decks */}
      <section className="stack-sm" aria-labelledby="local-decks-heading">
        <div className="section-head">
          <div>
            <h2 id="local-decks-heading">Kho đề trên máy thầy/cô ({localDecks.length})</h2>
            <p className="muted">
              Lưu cục bộ ngay trên trình duyệt máy này, chưa gửi lên mạng. Nên bấm{' '}
              <strong>Tải .cqa</strong> để cất bản dự phòng sang USB/Google Drive.
            </p>
          </div>
        </div>

        {localDecks.length === 0 ? (
          <div className="card empty-box">
            <p>
              Chưa có bộ đề nào trên máy. Thầy/cô có thể bấm <strong>Dán đề nhanh từ Word</strong> ở trên,
              hoặc thử ngay 1 trong 2 <strong>bộ đề mẫu</strong> ngay bên dưới!
            </p>
          </div>
        ) : (
          <div className="deck-grid">
            {localDecks.map((deck) => (
              <article key={deck.id} className="card deck-card">
                <div className="deck-card-head">
                  <h3>{deck.title}</h3>
                  <span className="meta-tag">{deck.questions.length} câu</span>
                </div>
                {deck.description && <p className="muted deck-desc">{deck.description}</p>}
                <div className="deck-actions">
                  <button type="button" className="btn btn-primary" onClick={() => onLaunchLive(deck)}>
                    Mở phòng Live
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => onOpenOffline(deck, 'projector')}
                  >
                    Chiếu offline
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => onEditDeck(deck)}>
                    Sửa
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => onExportCqa(deck)}>
                    Tải .cqa
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-ghost"
                    onClick={() => {
                      if (window.confirm(`Xóa bộ đề "${deck.title}" khỏi trình duyệt này?`)) {
                        onDeleteDeck(deck.id);
                      }
                    }}
                  >
                    Xóa
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Built-in Vietnamese Sample Decks */}
      <section className="stack-sm" aria-labelledby="sample-decks-heading">
        <div className="section-head">
          <div>
            <h2 id="sample-decks-heading">Thử ngay trong 10 giây (Bộ đề mẫu tiếng Việt)</h2>
            <p className="muted">
              Đã soạn sẵn đủ 5 dạng câu hỏi chuẩn <code>.cqa</code> và công thức Toán/Vật lí (<code>KaTeX</code>).
            </p>
          </div>
        </div>
        <div className="deck-grid">
          {SAMPLE_DECKS.map((deck) => (
            <article key={deck.id} className="card deck-card sample-card">
              <div className="deck-card-head">
                <h3>{deck.title}</h3>
                <span className="meta-tag meta-tag-ink">{deck.questions.length} câu · Mẫu</span>
              </div>
              <p className="muted deck-desc">{deck.description}</p>
              <div className="deck-actions">
                <button type="button" className="btn btn-primary" onClick={() => onLaunchLive(deck)}>
                  Chơi thử Live
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onOpenOffline(deck, 'projector')}
                >
                  Chiếu lớp ngay
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => onOpenOffline(deck, 'practice')}
                >
                  Tự luyện
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => onCloneSample(deck)}>
                  Chép để sửa
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* 3-Step Guide */}
      <section className="card guide-strip" aria-labelledby="guide-heading">
        <h2 id="guide-heading">3 bước dùng nhanh cho giáo viên mới</h2>
        <ol className="steps-grid">
          <li>
            <span className="step-num">1</span>
            <div>
              <strong>Nạp câu hỏi</strong>
              <p className="muted">Dán trắc nghiệm từ Word/AI, nhập mẫu Excel, mở tệp <code>.cqa</code> hoặc soạn trực tiếp.</p>
            </div>
          </li>
          <li>
            <span className="step-num">2</span>
            <div>
              <strong>Chiếu mã PIN / QR</strong>
              <p className="muted">Tối đa 60 HS vào chơi bằng điện thoại. Rớt mạng? Chuyển ngay sang <em>Chiếu lớp chia đội offline</em>.</p>
            </div>
          </li>
          <li>
            <span className="step-num">3</span>
            <div>
              <strong>Tải Excel &amp; tự xóa</strong>
              <p className="muted">Tải bảng điểm <code>.xlsx</code>/<code>.csv</code> về máy, bấm đóng phòng là dữ liệu xóa trắng 100%.</p>
            </div>
          </li>
        </ol>
      </section>
    </div>
  );
}
