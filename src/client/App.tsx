// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useState } from 'react';
import { decodeCqa, encodeCqa } from '../shared/cqa';
import type { AppPublicConfig, QuizDeck } from '../shared/types';
import { createEmptyDeck, sanitizeImportedJsonDeck } from '../shared/validation';
import { LaunchLiveModal } from './components/LaunchLiveModal';
import { fetchPublicConfig } from './lib/api';
import { importExcelQuestions } from './lib/excel';
import { compressDeckImagesIfNeeded } from './lib/image';
import { triggerFileDownload } from './lib/offline-html';
import {
  deleteLocalDeck,
  loadHostSession,
  loadLocalDecks,
  saveHostSession,
  saveLocalDeck,
} from './lib/storage';
import { DeckEditorView } from './views/DeckEditorView';
import { HomeView } from './views/HomeView';
import { HostLiveView } from './views/HostLiveView';
import { OfflineClassroomView } from './views/OfflineClassroomView';
import { PlayerLiveView } from './views/PlayerLiveView';

type RouteState =
  | { screen: 'home' }
  | {
      screen: 'editor';
      deck: QuizDeck;
      tab: 'visual' | 'paste' | 'excel' | 'export';
      importNotice?: string;
      importWarnings?: string[];
    }
  | { screen: 'host'; pin: string; hostToken: string }
  | { screen: 'player'; pin: string }
  | { screen: 'offline'; deck: QuizDeck; mode: 'projector' | 'practice' };

function readInitialRoute(): RouteState {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const pinParam = (params.get('pin') ?? '').replace(/\D/g, '').slice(0, 6);

  if (path.startsWith('/vao') || path.startsWith('/join')) {
    return { screen: 'player', pin: pinParam };
  }
  const hostMatch = /^\/phong\/(\d{6})/.exec(path);
  if (hostMatch?.[1]) {
    const saved = loadHostSession(hostMatch[1]);
    if (saved) {
      return { screen: 'host', pin: saved.pin, hostToken: saved.hostToken };
    }
  }
  return { screen: 'home' };
}

export function App() {
  const [route, setRoute] = useState<RouteState>(readInitialRoute);
  const [localDecks, setLocalDecks] = useState<QuizDeck[]>([]);
  const [config, setConfig] = useState<AppPublicConfig>({
    turnstileSiteKey: '',
    turnstileRequired: true,
    sourceRepoUrl: 'https://github.com/ngocquan80/thayquansi-quiz',
    robotsNoindex: true,
    maxPlayersPerRoom: 60,
    roomIdleTtlMinutes: 120,
    roomMaxLifetimeMinutes: 240,
  });
  const [launchDeck, setLaunchDeck] = useState<QuizDeck | null>(null);
  const [importNotice, setImportNotice] = useState('');
  const [importError, setImportError] = useState('');

  const refreshDecks = useCallback(async () => {
    const decks = await loadLocalDecks();
    setLocalDecks(decks);
  }, []);

  useEffect(() => {
    void refreshDecks();
    void fetchPublicConfig().then(setConfig);
  }, [refreshDecks]);

  const navigate = (next: RouteState, path?: string) => {
    setRoute(next);
    if (path && window.location.pathname + window.location.search !== path) {
      window.history.pushState(null, '', path);
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  useEffect(() => {
    const onPop = () => setRoute(readInitialRoute());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const handleSaveDeck = async (deck: QuizDeck) => {
    await saveLocalDeck(deck);
    await refreshDecks();
  };

  const handleDeleteDeck = async (id: string) => {
    await deleteLocalDeck(id);
    await refreshDecks();
  };

  const handleExportCqa = (deck: QuizDeck) => {
    const bytes = encodeCqa(deck);
    const slug =
      deck.title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase()
        .slice(0, 40) || 'bo-de-quiz';
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    triggerFileDownload(new Blob([copy], { type: 'application/octet-stream' }), `${slug}.cqa`);
  };

  const handleImportFile = async (file: File) => {
    setImportNotice('');
    setImportError('');
    const nameLower = file.name.toLowerCase();
    try {
      if (nameLower.endsWith('.cqa')) {
        if (file.size > 30 * 1024 * 1024) {
          throw new Error('Tệp .cqa vượt quá 30 MiB.');
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        const decoded = decodeCqa(bytes);
        if (decoded.deck.questions.length === 0) {
          throw new Error('Không có câu hỏi hợp lệ nào trong tệp .cqa này.');
        }
        // Auto-compress oversized imported images so Live room upload succeeds seamlessly
        for (const q of decoded.deck.questions) {
          if (q.image) {
            q.image = await compressDeckImagesIfNeeded(q.image);
          }
        }
        await saveLocalDeck(decoded.deck);
        await refreshDecks();
        const notice = `Đã nhập "${decoded.deck.title}" (${decoded.deck.questions.length} câu) từ tệp .cqa.`;
        const warnText =
          decoded.warnings.length > 0 ? ` (${decoded.warnings.length} lưu ý cần rà soát)` : '';
        setImportNotice(`${notice}${warnText}`);
        navigate(
          {
            screen: 'editor',
            deck: decoded.deck,
            tab: 'visual',
            importNotice: notice,
            importWarnings: decoded.warnings,
          },
          '/soan',
        );
      } else if (nameLower.endsWith('.xlsx')) {
        const res = await importExcelQuestions(file);
        if (res.questions.length === 0) {
          throw new Error(res.errors[0] ?? 'Không đọc được câu hỏi nào từ tệp Excel.');
        }
        const base = createEmptyDeck(file.name.replace(/\.xlsx$/i, ''));
        base.questions = res.questions;
        await saveLocalDeck(base);
        await refreshDecks();
        const notice = `Đã nhập ${res.questions.length} câu từ Excel.`;
        setImportNotice(
          `${notice}${res.errors.length ? ` (${res.errors.length} dòng bỏ qua)` : ''}`,
        );
        navigate(
          {
            screen: 'editor',
            deck: base,
            tab: 'visual',
            importNotice: notice,
            importWarnings: res.errors,
          },
          '/soan',
        );
      } else if (nameLower.endsWith('.json')) {
        if (file.size > 15 * 1024 * 1024) {
          throw new Error('Tệp JSON vượt quá 15 MiB.');
        }
        const raw: unknown = JSON.parse(await file.text());
        const sanitized = sanitizeImportedJsonDeck(raw, file.name.replace(/\.json$/i, ''));
        if (!sanitized.ok) {
          throw new Error(sanitized.message);
        }
        for (const q of sanitized.deck.questions) {
          if (q.image) {
            q.image = await compressDeckImagesIfNeeded(q.image);
          }
        }
        await saveLocalDeck(sanitized.deck);
        await refreshDecks();
        const notice = `Đã nhập "${sanitized.deck.title}" (${sanitized.deck.questions.length} câu) từ tệp JSON.`;
        const warnText =
          sanitized.warnings.length > 0 ? ` (${sanitized.warnings.length} lưu ý cần rà soát)` : '';
        setImportNotice(`${notice}${warnText}`);
        navigate(
          {
            screen: 'editor',
            deck: sanitized.deck,
            tab: 'visual',
            importNotice: notice,
            importWarnings: sanitized.warnings,
          },
          '/soan',
        );
      } else {
        throw new Error('Chỉ hỗ trợ tệp .cqa (ClassQuiz), .xlsx (Excel) hoặc .json.');
      }
    } catch (e) {
      setImportError(e instanceof Error ? e.message : 'Không thể nhập tệp.');
    }
  };

  // Full-viewport Surface 2 stages (no Drafting Paper chrome cluttering projector/phone)
  if (route.screen === 'host') {
    return (
      <HostLiveView
        pin={route.pin}
        hostToken={route.hostToken}
        onExit={() => navigate({ screen: 'home' }, '/')}
      />
    );
  }
  if (route.screen === 'player') {
    return (
      <PlayerLiveView
        initialPin={route.pin}
        onExit={() => navigate({ screen: 'home' }, '/')}
      />
    );
  }
  if (route.screen === 'offline') {
    return (
      <OfflineClassroomView
        deck={route.deck}
        initialMode={route.mode}
        onExit={() => navigate({ screen: 'home' }, '/')}
      />
    );
  }

  return (
    <div className="app-shell">
      <div className="trust-bar">
        <div className="container trust-bar-inner">
          <span>Miễn phí 0đ · Không tài khoản · Tự xóa khi đóng phòng (hoặc sau 2 giờ không hoạt động, tối đa 4 giờ)</span>
          <a href="https://thayquansi.id.vn" rel="noopener noreferrer" className="trust-link">
            ← Về thayquansi.id.vn
          </a>
        </div>
      </div>

      <header className="site-header">
        <div className="container header-inner">
          <button
            type="button"
            className="brand-btn"
            onClick={() => navigate({ screen: 'home' }, '/')}
          >
            <img src="/favicon.svg" alt="" width={32} height={32} aria-hidden="true" />
            <span>
              <strong>Trắc nghiệm 0đ</strong>
              <small>Học và làm từ nhu cầu</small>
            </span>
          </button>

          <nav className="top-nav" aria-label="Điều hướng chính">
            <button
              type="button"
              className="nav-link"
              onClick={() => navigate({ screen: 'home' }, '/')}
            >
              Trang chủ
            </button>
            <button
              type="button"
              className="nav-link"
              onClick={() => navigate({ screen: 'editor', deck: createEmptyDeck(), tab: 'paste' }, '/soan')}
            >
              Dán đề nhanh
            </button>
            <button
              type="button"
              className="btn btn-accent btn-sm"
              onClick={() => navigate({ screen: 'player', pin: '' }, '/vao')}
            >
              Nhập PIN
            </button>
          </nav>
        </div>
      </header>

      <main className="site-main">
        {route.screen === 'home' ? (
          <HomeView
            localDecks={localDecks}
            onJoinPin={(pin) => navigate({ screen: 'player', pin }, `/vao?pin=${pin}`)}
            onCreateNew={() =>
              navigate({ screen: 'editor', deck: createEmptyDeck(), tab: 'visual' }, '/soan')
            }
            onCreateQuickPaste={() =>
              navigate({ screen: 'editor', deck: createEmptyDeck(), tab: 'paste' }, '/soan')
            }
            onEditDeck={(deck) => navigate({ screen: 'editor', deck, tab: 'visual' }, '/soan')}
            onCloneSample={async (sample) => {
              const clone: QuizDeck = {
                ...structuredClone(sample),
                id: `deck_${crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36)}`,
                title: `${sample.title} (bản sao)`,
                updated_at: new Date().toISOString(),
              };
              await handleSaveDeck(clone);
              navigate({ screen: 'editor', deck: clone, tab: 'visual' }, '/soan');
            }}
            onDeleteDeck={(id) => void handleDeleteDeck(id)}
            onLaunchLive={(deck) => setLaunchDeck(deck)}
            onOpenOffline={(deck, mode) => navigate({ screen: 'offline', deck, mode }, '/offline')}
            onExportCqa={handleExportCqa}
            onImportFile={(file) => void handleImportFile(file)}
            importNotice={importNotice}
            importError={importError}
          />
        ) : (
          <DeckEditorView
            key={route.deck.id}
            initialDeck={route.deck}
            initialTab={route.tab}
            initialImportNotice={route.importNotice}
            initialWarnings={route.importWarnings}
            onSave={handleSaveDeck}
            onBack={() => navigate({ screen: 'home' }, '/')}
            onLaunchLive={(deck) => setLaunchDeck(deck)}
            onOpenOffline={(deck, mode) => navigate({ screen: 'offline', deck, mode }, '/offline')}
            onExportCqa={handleExportCqa}
          />
        )}
      </main>

      <footer className="site-footer">
        <div className="container footer-inner">
          <div className="footer-links">
            <a href={config.sourceRepoUrl} target="_blank" rel="noopener noreferrer">
              Mã nguồn mở (MPL-2.0)
            </a>
            <span aria-hidden="true">·</span>
            <a href="https://github.com/mawoka-myblock/ClassQuiz" target="_blank" rel="noopener noreferrer">
              Kế thừa chuẩn từ ClassQuiz
            </a>
            <span aria-hidden="true">·</span>
            <a href="/LICENSE.txt" target="_blank" rel="noopener noreferrer">
              Giấy phép /LICENSE.txt
            </a>
            <span aria-hidden="true">·</span>
            <a href="/CHANGES_THAYQUANSI.md" target="_blank" rel="noopener noreferrer">
              Ghi nhận thay đổi
            </a>
            <span aria-hidden="true">·</span>
            <a href="https://thayquansi.id.vn" rel="noopener noreferrer">
              ← Về thayquansi.id.vn
            </a>
          </div>
          <p className="footer-privacy">
            Minh bạch riêng tư: 0 tài khoản, 0 quảng cáo, 0 cookie theo dõi. Soạn đề, chế độ ngoại tuyến và học sinh vào chơi
            không gọi tên miền bên thứ 3; riêng bước giáo viên bấm <strong>Mở phòng Live</strong> tải{' '}
            <code>challenges.cloudflare.com</code> (Cloudflare Turnstile 0đ) để chống bot phá hạn mức miễn phí.
          </p>
        </div>
      </footer>

      {launchDeck && (
        <LaunchLiveModal
          deck={launchDeck}
          config={config}
          onClose={() => setLaunchDeck(null)}
          onCreated={({ pin, hostToken, title }) => {
            saveHostSession(pin, hostToken, title);
            setLaunchDeck(null);
            navigate({ screen: 'host', pin, hostToken }, `/phong/${pin}`);
          }}
          onFallbackOffline={(deck) => {
            setLaunchDeck(null);
            navigate({ screen: 'offline', deck, mode: 'projector' }, '/offline');
          }}
        />
      )}
    </div>
  );
}
