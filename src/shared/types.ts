export type QuestionStatus = 'draft' | 'active' | 'closed' | 'archived';

export interface PlatformConfig {
  platformName: string;
  timezone: string;
  serverTime: string;
  storageMode: 'supabase' | 'local-sqlite';
  smsConfigured: boolean;
}

export interface Participant {
  id: string;
  fullName: string;
  phoneNumber: string;
  createdAt: string;
}

export interface PublicQuestion {
  id: string;
  title: string;
  description: string;
  eventDate: string;
  submissionDeadline: string;
  revealAt: string;
  status: QuestionStatus;
  showParticipantNames: boolean;
  isManuallyUnlocked: boolean;
  isRevealed: boolean;
  isDeadlinePassed: boolean;
  createdAt: string;
}

export interface ParticipantSubmissionStatus {
  hasSubmitted: boolean;
  submittedAt: string | null;
}

export interface ActiveQuestionPayload {
  question: PublicQuestion | null;
  submission: ParticipantSubmissionStatus | null;
  serverTime: string;
}

export interface RevealedResponseItem {
  id: string;
  responseText: string;
  submittedAt: string;
  participantName?: string;
}

export interface RevealPayload {
  locked: boolean;
  question: PublicQuestion;
  totalResponses?: number;
  responses?: RevealedResponseItem[];
  serverTime: string;
}

export interface RevealedQuestionSummary {
  id: string;
  title: string;
  eventDate: string;
  revealAt: string;
  status: QuestionStatus;
  isRevealed: boolean;
}

export interface AdminAuthStatus {
  isAuthenticated: boolean;
  needsBootstrap: boolean;
  envPasswordConfigured: boolean;
}

export interface AdminQuestionSummary extends PublicQuestion {
  responseCount: number;
}

export interface AdminParticipantRow extends Participant {
  responseCount: number;
}

export interface AdminParticipationEntry {
  participantId: string;
  fullName: string;
  phoneNumber: string;
  hasSubmitted: boolean;
  submittedAt: string | null;
  responseText: string | null;
}

export interface AdminQuestionDetail {
  question: PublicQuestion;
  totalParticipants: number;
  submittedCount: number;
  participation: AdminParticipationEntry[];
  revealedResponses: RevealedResponseItem[] | null;
  serverTime: string;
}

export interface AdminDashboardPayload {
  platformName: string;
  storageMode: 'supabase' | 'local-sqlite';
  smsConfigured: boolean;
  totalParticipants: number;
  activeQuestion: AdminQuestionSummary | null;
  questions: AdminQuestionSummary[];
  serverTime: string;
}

export interface RequestOtpResponse {
  challengeId: string;
  normalizedPhone: string;
  expiresAt: string;
  deliveredVia: 'termii' | 'twilio' | 'preview';
  previewCode?: string;
}

export interface VerifyOtpResponse {
  token: string;
  participant: Participant;
}
