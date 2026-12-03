import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AdminParticipantRow,
  AdminParticipationEntry,
  AdminQuestionSummary,
  Participant,
  PublicQuestion,
  QuestionStatus,
  RevealedResponseItem,
} from '../shared/types.ts';

export interface OtpChallengeRecord {
  id: string;
  phoneNumber: string;
  fullName: string | null;
  purpose: 'register' | 'login';
  codeHash: string;
  attempts: number;
  expiresAt: string;
  consumedAt: string | null;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  tokenHash: string;
  role: 'participant' | 'admin';
  participantId: string | null;
  expiresAt: string;
}

export interface QuestionCreateInput {
  title: string;
  description: string;
  eventDate: string;
  submissionDeadline: string;
  revealAt: string;
  status: QuestionStatus;
  showParticipantNames: boolean;
}

export interface QuestionUpdateInput {
  title?: string;
  description?: string;
  eventDate?: string;
  submissionDeadline?: string;
  revealAt?: string;
  status?: QuestionStatus;
  showParticipantNames?: boolean;
  isManuallyUnlocked?: boolean;
}

export interface StorageAdapter {
  readonly mode: 'supabase' | 'local-sqlite';
  getSetting(key: string): Promise<string | null>;
  setSetting(key: string, value: string): Promise<void>;
  setSettingIfAbsent(key: string, value: string): Promise<boolean>;

  findParticipantByPhone(phoneNumber: string): Promise<Participant | null>;
  findParticipantById(id: string): Promise<Participant | null>;
  createParticipant(fullName: string, phoneNumber: string): Promise<Participant>;
  listParticipantsWithCounts(): Promise<AdminParticipantRow[]>;
  deleteParticipant(id: string): Promise<boolean>;
  countParticipants(): Promise<number>;

  createOtpChallenge(input: {
    phoneNumber: string;
    fullName: string | null;
    purpose: 'register' | 'login';
    codeHash: string;
    expiresAt: string;
  }): Promise<OtpChallengeRecord>;
  findOtpChallengeById(id: string): Promise<OtpChallengeRecord | null>;
  incrementOtpAttempts(id: string): Promise<number>;
  markOtpConsumed(id: string): Promise<void>;

  createSession(input: {
    tokenHash: string;
    role: 'participant' | 'admin';
    participantId: string | null;
    expiresAt: string;
  }): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  deleteSessionByTokenHash(tokenHash: string): Promise<void>;

  getActiveQuestion(): Promise<PublicQuestion | null>;
  getQuestionById(id: string): Promise<PublicQuestion | null>;
  listAllQuestionsWithCounts(): Promise<AdminQuestionSummary[]>;
  listRevealedQuestions(): Promise<PublicQuestion[]>;
  createQuestion(input: QuestionCreateInput): Promise<PublicQuestion>;
  updateQuestion(id: string, input: QuestionUpdateInput): Promise<PublicQuestion | null>;

  getParticipantResponseMeta(
    participantId: string,
    questionId: string
  ): Promise<{ submittedAt: string } | null>;
  createResponse(input: {
    participantId: string;
    questionId: string;
    responseText: string;
  }): Promise<{ id: string; submittedAt: string }>;
  listRevealedResponses(
    questionId: string,
    includeNames: boolean
  ): Promise<RevealedResponseItem[]>;
  getQuestionParticipation(questionId: string): Promise<AdminParticipationEntry[]>;
}

function decorateQuestion(row: {
  id: string;
  title: string;
  description: string;
  event_date: string;
  submission_deadline: string;
  reveal_at: string;
  status: string;
  show_participant_names: boolean | number;
  is_manually_unlocked: boolean | number;
  created_at: string;
}): PublicQuestion {
  const now = Date.now();
  const revealMs = new Date(row.reveal_at).getTime();
  const deadlineMs = new Date(row.submission_deadline).getTime();
  const isManuallyUnlocked = Boolean(row.is_manually_unlocked);
  const isRevealed = isManuallyUnlocked || (!Number.isNaN(revealMs) && now >= revealMs);
  const isDeadlinePassed = !Number.isNaN(deadlineMs) && now > deadlineMs;

  return {
    id: row.id,
    title: row.title,
    description: row.description ?? '',
    eventDate: row.event_date,
    submissionDeadline: row.submission_deadline,
    revealAt: row.reveal_at,
    status: row.status as QuestionStatus,
    showParticipantNames: Boolean(row.show_participant_names),
    isManuallyUnlocked,
    isRevealed,
    isDeadlinePassed,
    createdAt: row.created_at,
  };
}

// =============================================================================
// 1. LOCAL RELATIONAL SQLITE ADAPTER (Active out of the box in preview/local)
// =============================================================================
class SqliteStorage implements StorageAdapter {
  readonly mode = 'local-sqlite' as const;
  private db: Database.Database;

  constructor() {
    const dataDir = path.resolve(process.cwd(), '.data');
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, 'sealed-word.db');
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initializeSchema();
    this.seedInitialState();
  }

  private initializeSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY,
        full_name TEXT NOT NULL,
        phone_number TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS questions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        event_date TEXT NOT NULL,
        submission_deadline TEXT NOT NULL,
        reveal_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'closed', 'archived')),
        show_participant_names INTEGER NOT NULL DEFAULT 0,
        is_manually_unlocked INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS responses (
        id TEXT PRIMARY KEY,
        participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
        question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
        response_text TEXT NOT NULL,
        submitted_at TEXT NOT NULL,
        UNIQUE (participant_id, question_id)
      );

      CREATE TABLE IF NOT EXISTS otp_challenges (
        id TEXT PRIMARY KEY,
        phone_number TEXT NOT NULL,
        full_name TEXT,
        purpose TEXT NOT NULL CHECK (purpose IN ('register', 'login')),
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL CHECK (role IN ('participant', 'admin')),
        participant_id TEXT REFERENCES participants(id) ON DELETE CASCADE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_responses_question ON responses (question_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions (token_hash);
    `);
  }

  private seedInitialState(): void {
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`
      )
      .run('platform_name', 'The Sealed Word', nowIso);

    this.db
      .prepare(
        `UPDATE app_settings SET value = ?, updated_at = ? WHERE key = 'platform_name' AND value = 'Sewit'`
      )
      .run('The Sealed Word', nowIso);

    // Election: January 16, 2027 (WAT) | Submission Deadline: January 15, 2027 11:59 PM WAT
    // Reveal: January 17, 2027 at 12:00 AM WAT (2027-01-16T23:00:00.000Z)
    const deadlineIso = '2027-01-15T22:59:00.000Z';
    const eventDateIso = '2027-01-16T07:00:00.000Z';
    const revealAtIso = '2027-01-16T23:00:00.000Z';

    const existingCount = this.db
      .prepare(`SELECT COUNT(*) AS count FROM questions`)
      .get() as { count: number };

    if (existingCount.count === 0) {
      this.db
        .prepare(
          `INSERT INTO questions (
            id, title, description, event_date, submission_deadline, reveal_at,
            status, show_participant_names, is_manually_unlocked, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          crypto.randomUUID(),
          'Who will become the next President of Nigeria?',
          'Take quiet time in prayer before recording what you believe the Spirit of God has impressed upon your heart. Every response remains completely private until the appointed reveal at 12:00 AM on January 17.',
          eventDateIso,
          deadlineIso,
          revealAtIso,
          'active',
          0,
          0,
          nowIso,
          nowIso
        );
      this.db
        .prepare(
          `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`
        )
        .run('election_schedule_16_17_set', '1', nowIso);
    } else {
      // One-time update of the initial seeded Nigeria election question to the 16th / 17th 12:00 AM WAT
      const migrated = this.db
        .prepare(`SELECT value FROM app_settings WHERE key = 'election_schedule_16_17_set'`)
        .get() as { value: string } | undefined;
      if (!migrated) {
        this.db
          .prepare(
            `UPDATE questions
             SET event_date = ?, submission_deadline = ?, reveal_at = ?, updated_at = ?
             WHERE title = 'Who will become the next President of Nigeria?'`
          )
          .run(eventDateIso, deadlineIso, revealAtIso, nowIso);
        this.db
          .prepare(
            `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`
          )
          .run('election_schedule_16_17_set', '1', nowIso);
      }
    }
  }

  async getSetting(key: string): Promise<string | null> {
    const row = this.db
      .prepare(`SELECT value FROM app_settings WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, nowIso);
  }

  async setSettingIfAbsent(key: string, value: string): Promise<boolean> {
    const nowIso = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`
      )
      .run(key, value, nowIso);
    return result.changes > 0;
  }

  async findParticipantByPhone(phoneNumber: string): Promise<Participant | null> {
    const row = this.db
      .prepare(`SELECT id, full_name, phone_number, created_at FROM participants WHERE phone_number = ?`)
      .get(phoneNumber) as
      | { id: string; full_name: string; phone_number: string; created_at: string }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      fullName: row.full_name,
      phoneNumber: row.phone_number,
      createdAt: row.created_at,
    };
  }

  async findParticipantById(id: string): Promise<Participant | null> {
    const row = this.db
      .prepare(`SELECT id, full_name, phone_number, created_at FROM participants WHERE id = ?`)
      .get(id) as
      | { id: string; full_name: string; phone_number: string; created_at: string }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      fullName: row.full_name,
      phoneNumber: row.phone_number,
      createdAt: row.created_at,
    };
  }

  async createParticipant(fullName: string, phoneNumber: string): Promise<Participant> {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(`INSERT INTO participants (id, full_name, phone_number, created_at) VALUES (?, ?, ?, ?)`)
      .run(id, fullName, phoneNumber, createdAt);
    return { id, fullName, phoneNumber, createdAt };
  }

  async listParticipantsWithCounts(): Promise<AdminParticipantRow[]> {
    const rows = this.db
      .prepare(
        `SELECT p.id, p.full_name, p.phone_number, p.created_at, COUNT(r.id) AS response_count
         FROM participants p
         LEFT JOIN responses r ON r.participant_id = p.id
         GROUP BY p.id
         ORDER BY p.created_at DESC`
      )
      .all() as Array<{
      id: string;
      full_name: string;
      phone_number: string;
      created_at: string;
      response_count: number;
    }>;

    return rows.map((row) => ({
      id: row.id,
      fullName: row.full_name,
      phoneNumber: row.phone_number,
      createdAt: row.created_at,
      responseCount: Number(row.response_count) || 0,
    }));
  }

  async deleteParticipant(id: string): Promise<boolean> {
    const res = this.db.prepare(`DELETE FROM participants WHERE id = ?`).run(id);
    return res.changes > 0;
  }

  async countParticipants(): Promise<number> {
    const row = this.db.prepare(`SELECT COUNT(*) AS count FROM participants`).get() as {
      count: number;
    };
    return Number(row.count) || 0;
  }

  async createOtpChallenge(input: {
    phoneNumber: string;
    fullName: string | null;
    purpose: 'register' | 'login';
    codeHash: string;
    expiresAt: string;
  }): Promise<OtpChallengeRecord> {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO otp_challenges (id, phone_number, full_name, purpose, code_hash, attempts, expires_at, consumed_at, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?)`
      )
      .run(id, input.phoneNumber, input.fullName, input.purpose, input.codeHash, input.expiresAt, createdAt);

    return {
      id,
      phoneNumber: input.phoneNumber,
      fullName: input.fullName,
      purpose: input.purpose,
      codeHash: input.codeHash,
      attempts: 0,
      expiresAt: input.expiresAt,
      consumedAt: null,
      createdAt,
    };
  }

  async findOtpChallengeById(id: string): Promise<OtpChallengeRecord | null> {
    const row = this.db
      .prepare(
        `SELECT id, phone_number, full_name, purpose, code_hash, attempts, expires_at, consumed_at, created_at
         FROM otp_challenges WHERE id = ?`
      )
      .get(id) as
      | {
          id: string;
          phone_number: string;
          full_name: string | null;
          purpose: 'register' | 'login';
          code_hash: string;
          attempts: number;
          expires_at: string;
          consumed_at: string | null;
          created_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      id: row.id,
      phoneNumber: row.phone_number,
      fullName: row.full_name,
      purpose: row.purpose,
      codeHash: row.code_hash,
      attempts: row.attempts,
      expiresAt: row.expires_at,
      consumedAt: row.consumed_at,
      createdAt: row.created_at,
    };
  }

  async incrementOtpAttempts(id: string): Promise<number> {
    this.db.prepare(`UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ?`).run(id);
    const row = this.db.prepare(`SELECT attempts FROM otp_challenges WHERE id = ?`).get(id) as
      | { attempts: number }
      | undefined;
    return row ? row.attempts : 99;
  }

  async markOtpConsumed(id: string): Promise<void> {
    this.db
      .prepare(`UPDATE otp_challenges SET consumed_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id);
  }

  async createSession(input: {
    tokenHash: string;
    role: 'participant' | 'admin';
    participantId: string | null;
    expiresAt: string;
  }): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO sessions (id, token_hash, role, participant_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        crypto.randomUUID(),
        input.tokenHash,
        input.role,
        input.participantId,
        input.expiresAt,
        new Date().toISOString()
      );
  }

  async findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const row = this.db
      .prepare(
        `SELECT id, token_hash, role, participant_id, expires_at FROM sessions WHERE token_hash = ?`
      )
      .get(tokenHash) as
      | {
          id: string;
          token_hash: string;
          role: 'participant' | 'admin';
          participant_id: string | null;
          expires_at: string;
        }
      | undefined;

    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      this.db.prepare(`DELETE FROM sessions WHERE id = ?`).run(row.id);
      return null;
    }
    return {
      id: row.id,
      tokenHash: row.token_hash,
      role: row.role,
      participantId: row.participant_id,
      expiresAt: row.expires_at,
    };
  }

  async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
    this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
  }

  async getActiveQuestion(): Promise<PublicQuestion | null> {
    const row = this.db
      .prepare(
        `SELECT * FROM questions WHERE status = 'active' ORDER BY created_at DESC LIMIT 1`
      )
      .get() as any;
    return row ? decorateQuestion(row) : null;
  }

  async getQuestionById(id: string): Promise<PublicQuestion | null> {
    const row = this.db.prepare(`SELECT * FROM questions WHERE id = ?`).get(id) as any;
    return row ? decorateQuestion(row) : null;
  }

  async listAllQuestionsWithCounts(): Promise<AdminQuestionSummary[]> {
    const rows = this.db
      .prepare(
        `SELECT q.*, COUNT(r.id) AS response_count
         FROM questions q
         LEFT JOIN responses r ON r.question_id = q.id
         GROUP BY q.id
         ORDER BY
           CASE WHEN q.status = 'active' THEN 0 ELSE 1 END,
           q.created_at DESC`
      )
      .all() as any[];

    return rows.map((row) => ({
      ...decorateQuestion(row),
      responseCount: Number(row.response_count) || 0,
    }));
  }

  async listRevealedQuestions(): Promise<PublicQuestion[]> {
    const rows = this.db
      .prepare(
        `SELECT * FROM questions
         WHERE status IN ('active', 'closed', 'archived')
         ORDER BY reveal_at DESC`
      )
      .all() as any[];

    return rows.map(decorateQuestion).filter((q) => q.isRevealed);
  }

  async createQuestion(input: QuestionCreateInput): Promise<PublicQuestion> {
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    const insertTx = this.db.transaction(() => {
      if (input.status === 'active') {
        this.db
          .prepare(`UPDATE questions SET status = 'closed', updated_at = ? WHERE status = 'active'`)
          .run(nowIso);
      }
      this.db
        .prepare(
          `INSERT INTO questions (
            id, title, description, event_date, submission_deadline, reveal_at,
            status, show_participant_names, is_manually_unlocked, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(
          id,
          input.title,
          input.description,
          input.eventDate,
          input.submissionDeadline,
          input.revealAt,
          input.status,
          input.showParticipantNames ? 1 : 0,
          nowIso,
          nowIso
        );
    });

    insertTx();
    const created = await this.getQuestionById(id);
    if (!created) throw new Error('Failed to create question.');
    return created;
  }

  async updateQuestion(id: string, input: QuestionUpdateInput): Promise<PublicQuestion | null> {
    const existing = this.db.prepare(`SELECT * FROM questions WHERE id = ?`).get(id) as any;
    if (!existing) return null;

    const nowIso = new Date().toISOString();
    const nextStatus = input.status ?? existing.status;

    const updateTx = this.db.transaction(() => {
      if (nextStatus === 'active' && existing.status !== 'active') {
        this.db
          .prepare(
            `UPDATE questions SET status = 'closed', updated_at = ? WHERE status = 'active' AND id != ?`
          )
          .run(nowIso, id);
      }

      this.db
        .prepare(
          `UPDATE questions
           SET title = ?,
               description = ?,
               event_date = ?,
               submission_deadline = ?,
               reveal_at = ?,
               status = ?,
               show_participant_names = ?,
               is_manually_unlocked = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.title ?? existing.title,
          input.description !== undefined ? input.description : existing.description,
          input.eventDate ?? existing.event_date,
          input.submissionDeadline ?? existing.submission_deadline,
          input.revealAt ?? existing.reveal_at,
          nextStatus,
          input.showParticipantNames !== undefined
            ? input.showParticipantNames
              ? 1
              : 0
            : existing.show_participant_names,
          input.isManuallyUnlocked !== undefined
            ? input.isManuallyUnlocked
              ? 1
              : 0
            : existing.is_manually_unlocked,
          nowIso,
          id
        );
    });

    updateTx();
    return this.getQuestionById(id);
  }

  async getParticipantResponseMeta(
    participantId: string,
    questionId: string
  ): Promise<{ submittedAt: string } | null> {
    const row = this.db
      .prepare(
        `SELECT submitted_at FROM responses WHERE participant_id = ? AND question_id = ?`
      )
      .get(participantId, questionId) as { submitted_at: string } | undefined;
    return row ? { submittedAt: row.submitted_at } : null;
  }

  async createResponse(input: {
    participantId: string;
    questionId: string;
    responseText: string;
  }): Promise<{ id: string; submittedAt: string }> {
    const id = crypto.randomUUID();
    const submittedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO responses (id, participant_id, question_id, response_text, submitted_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, input.participantId, input.questionId, input.responseText, submittedAt);
    return { id, submittedAt };
  }

  async listRevealedResponses(
    questionId: string,
    includeNames: boolean
  ): Promise<RevealedResponseItem[]> {
    const rows = this.db
      .prepare(
        `SELECT r.id, r.response_text, r.submitted_at, p.full_name
         FROM responses r
         INNER JOIN participants p ON p.id = r.participant_id
         WHERE r.question_id = ?
         ORDER BY r.submitted_at ASC`
      )
      .all(questionId) as Array<{
      id: string;
      response_text: string;
      submitted_at: string;
      full_name: string;
    }>;

    return rows.map((row) =>
      includeNames
        ? {
            id: row.id,
            responseText: row.response_text,
            submittedAt: row.submitted_at,
            participantName: row.full_name,
          }
        : {
            id: row.id,
            responseText: row.response_text,
            submittedAt: row.submitted_at,
          }
    );
  }

  async getQuestionParticipation(questionId: string): Promise<AdminParticipationEntry[]> {
    const rows = this.db
      .prepare(
        `SELECT p.id AS participant_id, p.full_name, p.phone_number, r.submitted_at, r.response_text
         FROM participants p
         LEFT JOIN responses r ON r.participant_id = p.id AND r.question_id = ?
         ORDER BY
           CASE WHEN r.submitted_at IS NOT NULL THEN 0 ELSE 1 END,
           r.submitted_at DESC,
           p.full_name ASC`
      )
      .all(questionId) as Array<{
      participant_id: string;
      full_name: string;
      phone_number: string;
      submitted_at: string | null;
      response_text: string | null;
    }>;

    return rows.map((row) => ({
      participantId: row.participant_id,
      fullName: row.full_name,
      phoneNumber: row.phone_number,
      hasSubmitted: Boolean(row.submitted_at),
      submittedAt: row.submitted_at,
      responseText: row.response_text ?? null,
    }));
  }
}

// =============================================================================
// 2. SUPABASE POSTGRESQL ADAPTER (Automatically active when env vars are set)
// =============================================================================
class SupabaseStorage implements StorageAdapter {
  readonly mode = 'supabase' as const;
  private client: SupabaseClient;

  constructor(url: string, serviceRoleKey: string) {
    this.client = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  async getSetting(key: string): Promise<string | null> {
    const { data, error } = await this.client
      .from('app_settings')
      .select('value')
      .eq('key', key)
      .maybeSingle();
    if (error) throw new Error('Unable to read platform setting.');
    return data?.value ?? null;
  }

  async setSetting(key: string, value: string): Promise<void> {
    const { error } = await this.client
      .from('app_settings')
      .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) throw new Error('Unable to save platform setting.');
  }

  async setSettingIfAbsent(key: string, value: string): Promise<boolean> {
    const { error } = await this.client
      .from('app_settings')
      .insert({ key, value, updated_at: new Date().toISOString() });
    if (error) {
      if (error.code === '23505') return false;
      throw new Error('Unable to initialize platform setting.');
    }
    return true;
  }

  async findParticipantByPhone(phoneNumber: string): Promise<Participant | null> {
    const { data, error } = await this.client
      .from('participants')
      .select('id, full_name, phone_number, created_at')
      .eq('phone_number', phoneNumber)
      .maybeSingle();
    if (error) throw new Error('Unable to look up participant.');
    if (!data) return null;
    return {
      id: data.id,
      fullName: data.full_name,
      phoneNumber: data.phone_number,
      createdAt: data.created_at,
    };
  }

  async findParticipantById(id: string): Promise<Participant | null> {
    const { data, error } = await this.client
      .from('participants')
      .select('id, full_name, phone_number, created_at')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error('Unable to look up participant.');
    if (!data) return null;
    return {
      id: data.id,
      fullName: data.full_name,
      phoneNumber: data.phone_number,
      createdAt: data.created_at,
    };
  }

  async createParticipant(fullName: string, phoneNumber: string): Promise<Participant> {
    const { data, error } = await this.client
      .from('participants')
      .insert({ full_name: fullName, phone_number: phoneNumber })
      .select('id, full_name, phone_number, created_at')
      .single();
    if (error) {
      if (error.code === '23505') {
        const duplicateErr = new Error('DUPLICATE_PHONE');
        throw duplicateErr;
      }
      throw new Error('Unable to register participant.');
    }
    return {
      id: data.id,
      fullName: data.full_name,
      phoneNumber: data.phone_number,
      createdAt: data.created_at,
    };
  }

  async listParticipantsWithCounts(): Promise<AdminParticipantRow[]> {
    const [{ data: participants, error: pErr }, { data: responses, error: rErr }] =
      await Promise.all([
        this.client
          .from('participants')
          .select('id, full_name, phone_number, created_at')
          .order('created_at', { ascending: false }),
        this.client.from('responses').select('participant_id'),
      ]);

    if (pErr || rErr) throw new Error('Unable to load participants.');
    const countMap = new Map<string, number>();
    for (const r of responses ?? []) {
      countMap.set(r.participant_id, (countMap.get(r.participant_id) ?? 0) + 1);
    }
    return (participants ?? []).map((p) => ({
      id: p.id,
      fullName: p.full_name,
      phoneNumber: p.phone_number,
      createdAt: p.created_at,
      responseCount: countMap.get(p.id) ?? 0,
    }));
  }

  async deleteParticipant(id: string): Promise<boolean> {
    const { error, count } = await this.client
      .from('participants')
      .delete({ count: 'exact' })
      .eq('id', id);
    if (error) throw new Error('Unable to delete participant.');
    return (count ?? 0) > 0;
  }

  async countParticipants(): Promise<number> {
    const { count, error } = await this.client
      .from('participants')
      .select('*', { count: 'exact', head: true });
    if (error) throw new Error('Unable to count participants.');
    return count ?? 0;
  }

  async createOtpChallenge(input: {
    phoneNumber: string;
    fullName: string | null;
    purpose: 'register' | 'login';
    codeHash: string;
    expiresAt: string;
  }): Promise<OtpChallengeRecord> {
    const { data, error } = await this.client
      .from('otp_challenges')
      .insert({
        phone_number: input.phoneNumber,
        full_name: input.fullName,
        purpose: input.purpose,
        code_hash: input.codeHash,
        expires_at: input.expiresAt,
      })
      .select('*')
      .single();
    if (error) throw new Error('Unable to initiate verification.');
    return {
      id: data.id,
      phoneNumber: data.phone_number,
      fullName: data.full_name,
      purpose: data.purpose,
      codeHash: data.code_hash,
      attempts: data.attempts,
      expiresAt: data.expires_at,
      consumedAt: data.consumed_at,
      createdAt: data.created_at,
    };
  }

  async findOtpChallengeById(id: string): Promise<OtpChallengeRecord | null> {
    const { data, error } = await this.client
      .from('otp_challenges')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error('Unable to verify code.');
    if (!data) return null;
    return {
      id: data.id,
      phoneNumber: data.phone_number,
      fullName: data.full_name,
      purpose: data.purpose,
      codeHash: data.code_hash,
      attempts: data.attempts,
      expiresAt: data.expires_at,
      consumedAt: data.consumed_at,
      createdAt: data.created_at,
    };
  }

  async incrementOtpAttempts(id: string): Promise<number> {
    const existing = await this.findOtpChallengeById(id);
    const nextAttempts = (existing?.attempts ?? 0) + 1;
    await this.client
      .from('otp_challenges')
      .update({ attempts: nextAttempts })
      .eq('id', id);
    return nextAttempts;
  }

  async markOtpConsumed(id: string): Promise<void> {
    await this.client
      .from('otp_challenges')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', id);
  }

  async createSession(input: {
    tokenHash: string;
    role: 'participant' | 'admin';
    participantId: string | null;
    expiresAt: string;
  }): Promise<void> {
    const { error } = await this.client.from('sessions').insert({
      token_hash: input.tokenHash,
      role: input.role,
      participant_id: input.participantId,
      expires_at: input.expiresAt,
    });
    if (error) throw new Error('Unable to create session.');
  }

  async findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const { data, error } = await this.client
      .from('sessions')
      .select('id, token_hash, role, participant_id, expires_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();
    if (error || !data) return null;
    if (new Date(data.expires_at).getTime() <= Date.now()) {
      await this.client.from('sessions').delete().eq('id', data.id);
      return null;
    }
    return {
      id: data.id,
      tokenHash: data.token_hash,
      role: data.role,
      participantId: data.participant_id,
      expiresAt: data.expires_at,
    };
  }

  async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
    await this.client.from('sessions').delete().eq('token_hash', tokenHash);
  }

  async getActiveQuestion(): Promise<PublicQuestion | null> {
    const { data, error } = await this.client
      .from('questions')
      .select('*')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new Error('Unable to load active question.');
    return data ? decorateQuestion(data) : null;
  }

  async getQuestionById(id: string): Promise<PublicQuestion | null> {
    const { data, error } = await this.client
      .from('questions')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error('Unable to load question.');
    return data ? decorateQuestion(data) : null;
  }

  async listAllQuestionsWithCounts(): Promise<AdminQuestionSummary[]> {
    const [{ data: questions, error: qErr }, { data: responses, error: rErr }] = await Promise.all([
      this.client.from('questions').select('*').order('created_at', { ascending: false }),
      this.client.from('responses').select('question_id'),
    ]);
    if (qErr || rErr) throw new Error('Unable to load questions.');
    const countMap = new Map<string, number>();
    for (const r of responses ?? []) {
      countMap.set(r.question_id, (countMap.get(r.question_id) ?? 0) + 1);
    }
    const items = (questions ?? []).map((q) => ({
      ...decorateQuestion(q),
      responseCount: countMap.get(q.id) ?? 0,
    }));
    return items.sort((a, b) => (a.status === 'active' ? -1 : b.status === 'active' ? 1 : 0));
  }

  async listRevealedQuestions(): Promise<PublicQuestion[]> {
    const { data, error } = await this.client
      .from('questions')
      .select('*')
      .in('status', ['active', 'closed', 'archived'])
      .order('reveal_at', { ascending: false });
    if (error) throw new Error('Unable to load revealed questions.');
    return (data ?? []).map(decorateQuestion).filter((q) => q.isRevealed);
  }

  async createQuestion(input: QuestionCreateInput): Promise<PublicQuestion> {
    if (input.status === 'active') {
      await this.client
        .from('questions')
        .update({ status: 'closed', updated_at: new Date().toISOString() })
        .eq('status', 'active');
    }
    const { data, error } = await this.client
      .from('questions')
      .insert({
        title: input.title,
        description: input.description,
        event_date: input.eventDate,
        submission_deadline: input.submissionDeadline,
        reveal_at: input.revealAt,
        status: input.status,
        show_participant_names: input.showParticipantNames,
      })
      .select('*')
      .single();
    if (error) throw new Error('Unable to create question.');
    return decorateQuestion(data);
  }

  async updateQuestion(id: string, input: QuestionUpdateInput): Promise<PublicQuestion | null> {
    if (input.status === 'active') {
      await this.client
        .from('questions')
        .update({ status: 'closed', updated_at: new Date().toISOString() })
        .eq('status', 'active')
        .neq('id', id);
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (input.title !== undefined) patch.title = input.title;
    if (input.description !== undefined) patch.description = input.description;
    if (input.eventDate !== undefined) patch.event_date = input.eventDate;
    if (input.submissionDeadline !== undefined)
      patch.submission_deadline = input.submissionDeadline;
    if (input.revealAt !== undefined) patch.reveal_at = input.revealAt;
    if (input.status !== undefined) patch.status = input.status;
    if (input.showParticipantNames !== undefined)
      patch.show_participant_names = input.showParticipantNames;
    if (input.isManuallyUnlocked !== undefined)
      patch.is_manually_unlocked = input.isManuallyUnlocked;

    const { data, error } = await this.client
      .from('questions')
      .update(patch)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) throw new Error('Unable to update question.');
    return data ? decorateQuestion(data) : null;
  }

  async getParticipantResponseMeta(
    participantId: string,
    questionId: string
  ): Promise<{ submittedAt: string } | null> {
    const { data, error } = await this.client
      .from('responses')
      .select('submitted_at')
      .eq('participant_id', participantId)
      .eq('question_id', questionId)
      .maybeSingle();
    if (error) throw new Error('Unable to check submission status.');
    return data ? { submittedAt: data.submitted_at } : null;
  }

  async createResponse(input: {
    participantId: string;
    questionId: string;
    responseText: string;
  }): Promise<{ id: string; submittedAt: string }> {
    const { data, error } = await this.client
      .from('responses')
      .insert({
        participant_id: input.participantId,
        question_id: input.questionId,
        response_text: input.responseText,
      })
      .select('id, submitted_at')
      .single();
    if (error) {
      if (error.code === '23505') {
        throw new Error('DUPLICATE_RESPONSE');
      }
      throw new Error('Unable to record response.');
    }
    return { id: data.id, submittedAt: data.submitted_at };
  }

  async listRevealedResponses(
    questionId: string,
    includeNames: boolean
  ): Promise<RevealedResponseItem[]> {
    const { data, error } = await this.client
      .from('responses')
      .select('id, response_text, submitted_at, participants(full_name)')
      .eq('question_id', questionId)
      .order('submitted_at', { ascending: true });
    if (error) throw new Error('Unable to load revealed responses.');

    return (data ?? []).map((row: any) => {
      const joined = Array.isArray(row.participants) ? row.participants[0] : row.participants;
      return includeNames
        ? {
            id: row.id,
            responseText: row.response_text,
            submittedAt: row.submitted_at,
            participantName: joined?.full_name ?? 'Participant',
          }
        : {
            id: row.id,
            responseText: row.response_text,
            submittedAt: row.submitted_at,
          };
    });
  }

  async getQuestionParticipation(questionId: string): Promise<AdminParticipationEntry[]> {
    const [{ data: participants, error: pErr }, { data: responses, error: rErr }] =
      await Promise.all([
        this.client
          .from('participants')
          .select('id, full_name, phone_number')
          .order('full_name', { ascending: true }),
        this.client
          .from('responses')
          .select('participant_id, submitted_at, response_text')
          .eq('question_id', questionId),
      ]);
    if (pErr || rErr) throw new Error('Unable to load participation roster.');
    const map = new Map<string, { submittedAt: string; responseText: string }>();
    for (const r of responses ?? []) {
      map.set(r.participant_id, {
        submittedAt: r.submitted_at,
        responseText: r.response_text,
      });
    }

    return (participants ?? [])
      .map((p) => {
        const entry = map.get(p.id) ?? null;
        return {
          participantId: p.id,
          fullName: p.full_name,
          phoneNumber: p.phone_number,
          hasSubmitted: Boolean(entry),
          submittedAt: entry?.submittedAt ?? null,
          responseText: entry?.responseText ?? null,
        };
      })
      .sort((a, b) => Number(b.hasSubmitted) - Number(a.hasSubmitted));
  }
}

let cachedStorage: StorageAdapter | null = null;

export function getStorage(): StorageAdapter {
  if (cachedStorage) return cachedStorage;

  const supabaseUrl = process.env.SUPABASE_URL?.trim();
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (supabaseUrl && supabaseKey) {
    cachedStorage = new SupabaseStorage(supabaseUrl, supabaseKey);
  } else {
    cachedStorage = new SqliteStorage();
  }
  return cachedStorage;
}
