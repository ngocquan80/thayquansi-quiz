// SPDX-FileCopyrightText: 2023 Marlon W (Mawoka)
// SPDX-FileCopyrightText: 2026 Nguyen Ngoc Quan (thayquansi.id.vn)
// SPDX-License-Identifier: MPL-2.0
//
// Adapted from mawoka-myblock/ClassQuiz (frontend/src/lib/quiz_types.ts)
// pinned at commit bcaac450f505aa8a6dbdc06b9e28512c2de7f5aa.

export type QuizQuestionType = 'ABCD' | 'CHECK' | 'TEXT' | 'VOTING' | 'ORDER';

export const SUPPORTED_QUESTION_TYPES: readonly QuizQuestionType[] = [
  'ABCD',
  'CHECK',
  'TEXT',
  'VOTING',
  'ORDER',
] as const;

export const QUESTION_TYPE_LABELS: Record<QuizQuestionType, string> = {
  ABCD: 'Trắc nghiệm (1 đáp án)',
  CHECK: 'Chọn nhiều đáp án',
  TEXT: 'Trả lời ngắn',
  VOTING: 'Bình chọn nhanh',
  ORDER: 'Sắp xếp thứ tự',
};

export const QUESTION_TYPE_SHORT_LABELS: Record<QuizQuestionType, string> = {
  ABCD: '1 đáp án',
  CHECK: 'Chọn nhiều',
  TEXT: 'Điền ngắn',
  VOTING: 'Bình chọn',
  ORDER: 'Sắp xếp',
};

export interface ABCDAnswer {
  answer: string;
  right: boolean;
  color?: string;
}

export interface TextAnswer {
  answer: string;
  case_sensitive: boolean;
}

export interface VotingAnswer {
  answer: string;
  color?: string;
}

export interface OrderAnswer {
  answer: string;
  color?: string;
  id?: number;
}

export type QuestionAnswers = ABCDAnswer[] | TextAnswer[] | VotingAnswer[] | OrderAnswer[];

export interface QuizQuestion {
  id: string;
  question: string;
  time: string; // seconds as string, matching ClassQuiz .cqa schema
  type: QuizQuestionType;
  answers: QuestionAnswers;
  image?: string | null; // data:image/(webp|png|jpeg|gif);base64,... or null
  explanation?: string;
  hide_results?: boolean;
  score_multiplier?: number;
}

export interface QuizDeck {
  id: string;
  title: string;
  description: string;
  public: boolean;
  questions: QuizQuestion[];
  cover_image?: string | null;
  created_at: string;
  updated_at: string;
  background_color?: string;
}

export interface RoomSettings {
  speedScoring: boolean;
  partialCheckScoring: boolean;
  askStudentCode: boolean;
  showAnswersOnPhone: boolean;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  speedScoring: true,
  partialCheckScoring: false,
  askStudentCode: false,
  showAnswersOnPhone: true,
};

export const LIMITS = {
  MAX_PLAYERS_PER_ROOM: 60,
  MAX_LIVE_QUESTIONS: 200,
  MAX_IMPORT_QUESTIONS: 1000,
  MAX_OPTIONS_PER_QUESTION: 6,
  MIN_OPTIONS_CHOICE: 2,
  MIN_TIME_SEC: 5,
  MAX_TIME_SEC: 300,
  DEFAULT_TIME_SEC: 20,
  MAX_UNPACKED_QUIZ_BYTES: 2 * 1024 * 1024,
  MAX_SINGLE_IMAGE_BYTES: 260 * 1024,
  MAX_LIVE_TOTAL_MEDIA_BYTES: 5 * 1024 * 1024,
  MAX_IMPORT_IMAGE_BYTES: 10 * 1024 * 1024,
  MAX_CREATE_BODY_BYTES: 7_500_000,
  ROOM_IDLE_TTL_MS: 2 * 60 * 60 * 1000, // 2 hours idle TTL
  MAX_ROOM_LIFETIME_MS: 4 * 60 * 60 * 1000, // 4 hours absolute hard cap from creation
  MAX_TOTAL_WS_PER_ROOM: 75, // 60 players + host + reconnect headroom
  MAX_UNAUTH_WS_PER_ROOM: 15,
  MAX_TITLE_LENGTH: 140,
  MAX_DESC_LENGTH: 500,
  MAX_NAME_LENGTH: 36,
  MAX_QUESTION_TEXT_LENGTH: 1000,
  MAX_ANSWER_TEXT_LENGTH: 300,
  MAX_EXPLANATION_LENGTH: 600,
  MAX_TEXT_SUBMISSION_LENGTH: 160,
  MAX_WS_MESSAGE_BYTES: 16 * 1024,
} as const;

export type RoomPhase = 'LOBBY' | 'QUESTION' | 'REVEAL' | 'LEADERBOARD' | 'FINISHED';

export interface PublicOption {
  index: number;
  answer: string;
  color?: string;
}

export interface PublicOrderItem {
  token: string;
  answer: string;
  color?: string;
}

/**
 * Strictly sanitized question sent to students while phase === 'QUESTION'.
 * NEVER contains `right` flags, expected TEXT answers, or original ORDER indices.
 */
export interface PublicQuestion {
  questionIndex: number;
  totalQuestions: number;
  type: QuizQuestionType;
  question: string;
  timeLimitSec: number;
  image: string | null;
  options?: PublicOption[]; // ABCD, CHECK, VOTING
  orderItems?: PublicOrderItem[]; // ORDER (shuffled with opaque tokens)
  showAnswersOnPhone: boolean;
}

export type AnswerSubmission =
  | { type: 'ABCD'; choice: number }
  | { type: 'CHECK'; choices: number[] }
  | { type: 'TEXT'; text: string }
  | { type: 'VOTING'; choice: number }
  | { type: 'ORDER'; tokens: string[] };

export interface PlayerSummary {
  id: string;
  name: string;
  score: number;
  correctCount: number;
  streak: number;
  connected: boolean;
  lastPoints: number;
  lastCorrect: boolean | null;
}

export interface QuestionStats {
  answeredCount: number;
  totalPlayers: number;
  correctCount: number;
  optionCounts?: number[]; // ABCD, CHECK, VOTING
  topTextAnswers?: Array<{ text: string; count: number }>; // TEXT
}

export interface RevealedQuestion {
  questionIndex: number;
  type: QuizQuestionType;
  correctIndices?: number[]; // ABCD, CHECK
  acceptedTexts?: string[]; // TEXT
  correctOrder?: string[]; // ORDER (answer labels in exact correct sequence)
  explanation?: string;
  stats: QuestionStats;
}

export interface RoomExportAnswer {
  playerId: string;
  playerName: string;
  questionIndex: number;
  answerDisplay: string;
  isCorrect: boolean | null; // null for VOTING
  points: number;
  elapsedMs: number;
}

export interface RoomExportPayload {
  title: string;
  pin: string;
  exportedAt: string;
  questionCount: number;
  questions: Array<{ index: number; type: QuizQuestionType; question: string }>;
  players: PlayerSummary[];
  answers: RoomExportAnswer[];
}

export interface RoomSnapshotForHost {
  role: 'host';
  pin: string;
  title: string;
  phase: RoomPhase;
  locked: boolean;
  settings: RoomSettings;
  questionIndex: number;
  totalQuestions: number;
  questionStartedAt: number | null;
  questionEndsAt: number | null;
  pausedRemainingMs: number | null;
  currentQuestion: PublicQuestion | null;
  revealed: RevealedQuestion | null;
  answeredCount: number;
  players: PlayerSummary[];
  expiresAt: number;
}

export interface RoomSnapshotForPlayer {
  role: 'player';
  pin: string;
  title: string;
  phase: RoomPhase;
  locked: boolean;
  playerId: string;
  playerName: string;
  score: number;
  rank: number;
  totalPlayers: number;
  streak: number;
  questionIndex: number;
  totalQuestions: number;
  questionEndsAt: number | null;
  pausedRemainingMs: number | null;
  currentQuestion: PublicQuestion | null;
  hasAnswered: boolean;
  myLastResult: {
    isCorrect: boolean | null;
    points: number;
    totalScore: number;
    rank: number;
  } | null;
  revealed: RevealedQuestion | null;
  topPlayers: Array<{ name: string; score: number; rank: number }>;
}

export type HostCommand =
  | { type: 'start_game' }
  | { type: 'next_question' }
  | { type: 'reveal_answer' }
  | { type: 'show_leaderboard' }
  | { type: 'toggle_pause' }
  | { type: 'toggle_lock'; locked: boolean }
  | { type: 'kick_player'; playerId: string }
  | { type: 'finish_game' }
  | { type: 'close_room' }
  | { type: 'request_export' };

export type PlayerCommand =
  | { type: 'submit_answer'; questionIndex: number; submission: AnswerSubmission };

export type ServerMessage =
  | { type: 'host_state'; state: RoomSnapshotForHost; serverNow: number }
  | { type: 'player_state'; state: RoomSnapshotForPlayer; serverNow: number }
  | { type: 'answer_ack'; questionIndex: number; received: boolean }
  | { type: 'answer_progress'; questionIndex: number; answeredCount: number; totalPlayers: number }
  | { type: 'export_data'; payload: RoomExportPayload }
  | { type: 'kicked'; reason: string }
  | { type: 'room_closed'; reason: string }
  | { type: 'error'; code: string; message: string };

export interface AppPublicConfig {
  turnstileSiteKey: string;
  turnstileRequired: boolean;
  sourceRepoUrl: string;
  robotsNoindex: boolean;
  maxPlayersPerRoom: number;
  roomIdleTtlMinutes: number;
  roomMaxLifetimeMinutes?: number;
  accessGateEnabled?: boolean;
  teacherAuthenticated?: boolean;
}
