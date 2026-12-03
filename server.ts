import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { DEFAULT_TIMEZONE, normalizePhoneNumber } from './src/shared/format.ts';
import type { QuestionStatus } from './src/shared/types.ts';
import {
  checkRateLimit,
  escapeCsvCell,
  generateOtpCode,
  generateSessionToken,
  hashOtpCode,
  hashPassword,
  hashSessionToken,
  timingSafeStringEqual,
  verifyOtpHash,
  verifyPassword,
} from './src/server/security.ts';
import { isSmsGatewayConfigured, sendOtpSms } from './src/server/sms.ts';
import { getStorage, type SessionRecord } from './src/server/storage.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const PARTICIPANT_SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;
const VALID_STATUSES: QuestionStatus[] = ['draft', 'active', 'closed', 'archived'];

interface AuthenticatedRequest extends Request {
  session?: SessionRecord;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}

async function resolveOptionalSession(req: AuthenticatedRequest): Promise<SessionRecord | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  const storage = getStorage();
  const session = await storage.findSessionByTokenHash(hashSessionToken(token));
  if (session) {
    req.session = session;
  }
  return session;
}

async function requireParticipant(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const session = await resolveOptionalSession(req);
    if (!session || session.role !== 'participant' || !session.participantId) {
      res.status(401).json({ error: 'Please verify your phone number to continue.' });
      return;
    }
    next();
  } catch {
    res.status(500).json({ error: 'Unable to verify your session right now.' });
  }
}

async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const session = await resolveOptionalSession(req);
    if (!session || session.role !== 'admin') {
      res.status(403).json({ error: 'Administrator authorization is required.' });
      return;
    }
    next();
  } catch {
    res.status(500).json({ error: 'Unable to verify administrator authorization.' });
  }
}

async function createApp() {
  const app = express();
  const storage = getStorage();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Baseline security headers (iframe-compatible)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // ---------------------------------------------------------------------------
  // PUBLIC PLATFORM CONFIG
  // ---------------------------------------------------------------------------
  app.get('/api/config', async (_req, res) => {
    try {
      const platformName = (await storage.getSetting('platform_name')) || 'The Sealed Word';
      res.json({
        platformName,
        timezone: DEFAULT_TIMEZONE,
        serverTime: new Date().toISOString(),
        storageMode: storage.mode,
        smsConfigured: isSmsGatewayConfigured(),
      });
    } catch (error) {
      console.error('Config error:', error);
      res.status(500).json({ error: 'Unable to load platform configuration.' });
    }
  });

  // ---------------------------------------------------------------------------
  // PARTICIPANT PHONE REGISTRATION & OTP VERIFICATION
  // ---------------------------------------------------------------------------
  app.post('/api/auth/request-otp', async (req, res) => {
    try {
      const ip = getClientIp(req);
      if (!checkRateLimit(`otp:${ip}`, 15, 10 * 60 * 1000)) {
        res
          .status(429)
          .json({ error: 'Too many verification requests. Please wait a few minutes and try again.' });
        return;
      }

      const mode = req.body?.mode === 'login' ? 'login' : 'register';
      const rawPhone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : '';
      const rawName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';

      const normalizedPhone = normalizePhoneNumber(rawPhone);
      if (!normalizedPhone) {
        res.status(400).json({
          error:
            'Please enter a valid phone number (for example, 0803 123 4567 or +234 803 123 4567).',
        });
        return;
      }

      const existing = await storage.findParticipantByPhone(normalizedPhone);

      if (mode === 'register') {
        if (rawName.length < 2 || rawName.length > 120) {
          res
            .status(400)
            .json({ error: 'Please enter your full name (at least 2 characters).' });
          return;
        }
        if (existing) {
          res.status(409).json({
            code: 'PHONE_ALREADY_REGISTERED',
            error:
              'This phone number is already registered. Switch to Returning Member to verify and sign in.',
          });
          return;
        }
      } else {
        if (!existing) {
          res.status(404).json({
            code: 'PHONE_NOT_FOUND',
            error:
              'We could not find a registration for this phone number. Please register as a new participant first.',
          });
          return;
        }
      }

      const code = generateOtpCode();
      const codeHash = hashOtpCode(code, normalizedPhone);
      const expiresAt = new Date(Date.now() + OTP_EXPIRY_MS).toISOString();

      const challenge = await storage.createOtpChallenge({
        phoneNumber: normalizedPhone,
        fullName: mode === 'register' ? rawName : existing!.fullName,
        purpose: mode,
        codeHash,
        expiresAt,
      });

      const platformName = (await storage.getSetting('platform_name')) || 'The Sealed Word';
      const delivery = await sendOtpSms(normalizedPhone, code, platformName);

      res.json({
        challengeId: challenge.id,
        normalizedPhone,
        expiresAt,
        deliveredVia: delivery.deliveredVia,
        ...(delivery.previewCode ? { previewCode: delivery.previewCode } : {}),
      });
    } catch (error: any) {
      console.error('Request OTP error:', error);
      res.status(500).json({
        error: error?.message || 'Unable to send verification code. Please try again.',
      });
    }
  });

  app.post('/api/auth/verify-otp', async (req, res) => {
    try {
      const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
      const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

      if (!challengeId || !/^\d{6}$/.test(code)) {
        res.status(400).json({ error: 'Please enter the 6-digit verification code.' });
        return;
      }

      const challenge = await storage.findOtpChallengeById(challengeId);
      if (!challenge) {
        res.status(400).json({ error: 'Verification session not found. Please request a new code.' });
        return;
      }

      if (challenge.consumedAt) {
        res.status(400).json({ error: 'This verification code has already been used. Please request a new code.' });
        return;
      }

      if (new Date(challenge.expiresAt).getTime() <= Date.now()) {
        res.status(400).json({ error: 'This verification code has expired. Please request a new code.' });
        return;
      }

      if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
        res.status(429).json({
          error: 'Too many incorrect verification attempts. Please request a new code.',
        });
        return;
      }

      const isValid = verifyOtpHash(code, challenge.phoneNumber, challenge.codeHash);
      if (!isValid) {
        const attempts = await storage.incrementOtpAttempts(challenge.id);
        const remaining = Math.max(0, MAX_OTP_ATTEMPTS - attempts);
        res.status(400).json({
          error:
            remaining > 0
              ? `Incorrect verification code. You have ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`
              : 'Incorrect verification code. Please request a new code.',
        });
        return;
      }

      await storage.markOtpConsumed(challenge.id);

      let participant = await storage.findParticipantByPhone(challenge.phoneNumber);
      if (challenge.purpose === 'register') {
        if (!participant) {
          participant = await storage.createParticipant(
            challenge.fullName || 'Participant',
            challenge.phoneNumber
          );
        }
      } else if (!participant) {
        res.status(404).json({ error: 'Account not found. Please register again.' });
        return;
      }

      const { rawToken, tokenHash } = generateSessionToken();
      await storage.createSession({
        tokenHash,
        role: 'participant',
        participantId: participant.id,
        expiresAt: new Date(Date.now() + PARTICIPANT_SESSION_MS).toISOString(),
      });

      res.json({
        token: rawToken,
        participant,
      });
    } catch (error: any) {
      console.error('Verify OTP error:', error);
      res.status(500).json({ error: 'Verification failed. Please try again.' });
    }
  });

  app.get('/api/auth/me', requireParticipant, async (req: AuthenticatedRequest, res) => {
    try {
      const participant = await storage.findParticipantById(req.session!.participantId!);
      if (!participant) {
        res.status(401).json({ error: 'Session no longer valid.' });
        return;
      }
      res.json({ participant });
    } catch {
      res.status(500).json({ error: 'Unable to load participant account.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    try {
      const token = extractBearerToken(req);
      if (token) {
        await storage.deleteSessionByTokenHash(hashSessionToken(token));
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to sign out right now.' });
    }
  });

  // ---------------------------------------------------------------------------
  // ACTIVE QUESTION & SEALED RESPONSE SUBMISSION (ZERO PRE-REVEAL LEAKAGE)
  // ---------------------------------------------------------------------------
  app.get('/api/questions/active', async (req: AuthenticatedRequest, res) => {
    try {
      const question = await storage.getActiveQuestion();
      const session = await resolveOptionalSession(req);
      let submission = null;

      if (question && session && session.role === 'participant' && session.participantId) {
        const meta = await storage.getParticipantResponseMeta(
          session.participantId,
          question.id
        );
        submission = {
          hasSubmitted: Boolean(meta),
          submittedAt: meta ? meta.submittedAt : null,
        };
      }

      // Strictly return ONLY question metadata and the caller's own submission status.
      // Never include response counts, statistics, rankings, or other answers.
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        question,
        submission,
        serverTime: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Active question error:', error);
      res.status(500).json({ error: 'Unable to load the active question right now.' });
    }
  });

  app.get('/api/questions/revealed', async (_req, res) => {
    try {
      const questions = await storage.listRevealedQuestions();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        questions: questions.map((q) => ({
          id: q.id,
          title: q.title,
          eventDate: q.eventDate,
          revealAt: q.revealAt,
          status: q.status,
          isRevealed: q.isRevealed,
        })),
        serverTime: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Revealed questions list error:', error);
      res.status(500).json({ error: 'Unable to load revealed questions.' });
    }
  });

  // Single-step direct sealing endpoint (Full Name + Phone Number + Response, no OTP step)
  app.post('/api/questions/:id/seal', async (req, res) => {
    try {
      const ip = getClientIp(req);
      if (!checkRateLimit(`seal:${ip}`, 30, 10 * 60 * 1000)) {
        res
          .status(429)
          .json({ error: 'Too many requests. Please wait a few minutes and try again.' });
        return;
      }

      const questionId = String(req.params.id || '').trim();
      const rawName = typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';
      const rawPhone = typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : '';
      const rawResponse =
        typeof req.body?.responseText === 'string' ? req.body.responseText.trim() : '';

      if (rawName.length < 2 || rawName.length > 120) {
        res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
        return;
      }

      const normalizedPhone = normalizePhoneNumber(rawPhone);
      if (!normalizedPhone) {
        res.status(400).json({
          error: 'Please enter a valid phone number (for example, 0803 123 4567).',
        });
        return;
      }

      if (!rawResponse) {
        res.status(400).json({ error: 'Please write your response before sealing it.' });
        return;
      }
      if (rawResponse.length > 2000) {
        res.status(400).json({ error: 'Your response must be 2,000 characters or fewer.' });
        return;
      }

      const question = await storage.getQuestionById(questionId);
      if (!question || question.status !== 'active') {
        res.status(404).json({ error: 'This question is not currently open for responses.' });
        return;
      }

      if (question.isRevealed) {
        res.status(403).json({
          code: 'ALREADY_REVEALED',
          error: 'Responses for this question have already been revealed.',
        });
        return;
      }

      if (Date.now() > new Date(question.submissionDeadline).getTime()) {
        res.status(403).json({
          code: 'DEADLINE_PASSED',
          error: 'The submission deadline for this question has passed.',
        });
        return;
      }

      let participant = await storage.findParticipantByPhone(normalizedPhone);
      if (!participant) {
        participant = await storage.createParticipant(rawName, normalizedPhone);
      }

      const existing = await storage.getParticipantResponseMeta(participant.id, question.id);
      if (existing) {
        res.status(409).json({
          code: 'ALREADY_SUBMITTED',
          error: 'A response has already been sealed for this phone number on this question.',
          submittedAt: existing.submittedAt,
        });
        return;
      }

      const created = await storage.createResponse({
        participantId: participant.id,
        questionId: question.id,
        responseText: rawResponse,
      });

      res.status(201).json({
        questionId: question.id,
        participantName: participant.fullName,
        submittedAt: created.submittedAt,
      });
    } catch (error: any) {
      if (
        error?.message === 'DUPLICATE_RESPONSE' ||
        error?.code === 'SQLITE_CONSTRAINT_UNIQUE'
      ) {
        res.status(409).json({
          code: 'ALREADY_SUBMITTED',
          error: 'A response has already been sealed for this phone number on this question.',
        });
        return;
      }
      console.error('Direct seal error:', error);
      res.status(500).json({ error: 'Unable to seal your response right now. Please try again.' });
    }
  });

  app.post(
    '/api/questions/:id/responses',
    requireParticipant,
    async (req: AuthenticatedRequest, res) => {
      try {
        const questionId = String(req.params.id || '').trim();
        const rawResponse =
          typeof req.body?.responseText === 'string' ? req.body.responseText.trim() : '';

        if (!rawResponse) {
          res
            .status(400)
            .json({ error: 'Please write your response before sealing it.' });
          return;
        }
        if (rawResponse.length > 2000) {
          res
            .status(400)
            .json({ error: 'Your response must be 2,000 characters or fewer.' });
          return;
        }

        const question = await storage.getQuestionById(questionId);
        if (!question || question.status !== 'active') {
          res
            .status(404)
            .json({ error: 'This question is not currently open for responses.' });
          return;
        }

        if (Date.now() > new Date(question.submissionDeadline).getTime()) {
          res.status(403).json({
            code: 'DEADLINE_PASSED',
            error: 'The submission deadline for this question has passed.',
          });
          return;
        }

        const participantId = req.session!.participantId!;
        const existing = await storage.getParticipantResponseMeta(participantId, question.id);
        if (existing) {
          res.status(409).json({
            code: 'ALREADY_SUBMITTED',
            error: 'You have already sealed a response for this question.',
            submittedAt: existing.submittedAt,
          });
          return;
        }

        const created = await storage.createResponse({
          participantId,
          questionId: question.id,
          responseText: rawResponse,
        });

        res.status(201).json({
          questionId: question.id,
          submittedAt: created.submittedAt,
        });
      } catch (error: any) {
        if (
          error?.message === 'DUPLICATE_RESPONSE' ||
          error?.code === 'SQLITE_CONSTRAINT_UNIQUE'
        ) {
          res.status(409).json({
            code: 'ALREADY_SUBMITTED',
            error: 'You have already sealed a response for this question.',
          });
          return;
        }
        console.error('Submit response error:', error);
        res.status(500).json({ error: 'Unable to seal your response right now. Please try again.' });
      }
    }
  );

  // ---------------------------------------------------------------------------
  // REVEAL ENDPOINT — STRICT SERVER-SIDE TIME LOCK ENFORCEMENT
  // ---------------------------------------------------------------------------
  app.get('/api/questions/:id/reveal', async (req, res) => {
    try {
      const questionId = String(req.params.id || '').trim();
      const question = await storage.getQuestionById(questionId);
      if (!question || question.status === 'draft') {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const nowMs = Date.now();
      const revealMs = new Date(question.revealAt).getTime();
      const eligible = question.isManuallyUnlocked || nowMs >= revealMs;

      res.setHeader('Cache-Control', 'no-store');

      if (!eligible) {
        // CRITICAL PRIVACY GUARANTEE:
        // Never query or serialize any response records before the appointed reveal time.
        res.status(403).json({
          locked: true,
          question,
          serverTime: new Date().toISOString(),
        });
        return;
      }

      const responses = await storage.listRevealedResponses(
        question.id,
        question.showParticipantNames
      );

      res.json({
        locked: false,
        question,
        totalResponses: responses.length,
        responses,
        serverTime: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Reveal endpoint error:', error);
      res.status(500).json({ error: 'Unable to load reveal status right now.' });
    }
  });

  // ---------------------------------------------------------------------------
  // ADMINISTRATOR AUTHENTICATION (No hardcoded credentials)
  // ---------------------------------------------------------------------------
  app.get('/api/admin/auth-status', async (req: AuthenticatedRequest, res) => {
    try {
      const session = await resolveOptionalSession(req);
      const envPassword = process.env.ADMIN_ACCESS_PASSWORD?.trim() || '';
      const storedHash = await storage.getSetting('admin_password_hash');

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        isAuthenticated: Boolean(session && session.role === 'admin'),
        needsBootstrap: !envPassword && !storedHash,
        envPasswordConfigured: Boolean(envPassword),
      });
    } catch {
      res.status(500).json({ error: 'Unable to check administrator status.' });
    }
  });

  app.post('/api/admin/bootstrap', async (req, res) => {
    try {
      const envPassword = process.env.ADMIN_ACCESS_PASSWORD?.trim() || '';
      if (envPassword) {
        res.status(403).json({
          error: 'Administrator password is already configured through environment secrets.',
        });
        return;
      }

      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (password.length < 8 || password.length > 128) {
        res
          .status(400)
          .json({ error: 'Choose an administrator passphrase of at least 8 characters.' });
        return;
      }

      const passwordHash = hashPassword(password);
      const claimed = await storage.setSettingIfAbsent('admin_password_hash', passwordHash);
      if (!claimed) {
        res.status(403).json({
          error: 'Administrator access has already been set up. Please sign in instead.',
        });
        return;
      }

      const { rawToken, tokenHash } = generateSessionToken();
      await storage.createSession({
        tokenHash,
        role: 'admin',
        participantId: null,
        expiresAt: new Date(Date.now() + ADMIN_SESSION_MS).toISOString(),
      });

      res.status(201).json({ token: rawToken });
    } catch (error) {
      console.error('Admin bootstrap error:', error);
      res.status(500).json({ error: 'Unable to complete administrator setup.' });
    }
  });

  app.post('/api/admin/login', async (req, res) => {
    try {
      const ip = getClientIp(req);
      if (!checkRateLimit(`admin-login:${ip}`, 10, 15 * 60 * 1000)) {
        res.status(429).json({
          error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
        });
        return;
      }

      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!password) {
        res.status(400).json({ error: 'Please enter the administrator passphrase.' });
        return;
      }

      const envPassword = process.env.ADMIN_ACCESS_PASSWORD?.trim() || '';
      let valid = false;

      if (envPassword) {
        // Configured environment secret always takes precedence
        valid = timingSafeStringEqual(password, envPassword);
      } else {
        const storedHash = await storage.getSetting('admin_password_hash');
        if (!storedHash) {
          res.status(400).json({
            error: 'Administrator setup is required before signing in.',
          });
          return;
        }
        valid = verifyPassword(password, storedHash);
      }

      if (!valid) {
        res.status(401).json({ error: 'Incorrect administrator passphrase.' });
        return;
      }

      const { rawToken, tokenHash } = generateSessionToken();
      await storage.createSession({
        tokenHash,
        role: 'admin',
        participantId: null,
        expiresAt: new Date(Date.now() + ADMIN_SESSION_MS).toISOString(),
      });

      res.json({ token: rawToken });
    } catch (error) {
      console.error('Admin login error:', error);
      res.status(500).json({ error: 'Unable to sign in right now.' });
    }
  });

  app.post('/api/admin/logout', requireAdmin, async (req, res) => {
    try {
      const token = extractBearerToken(req);
      if (token) {
        await storage.deleteSessionByTokenHash(hashSessionToken(token));
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to sign out.' });
    }
  });

  // ---------------------------------------------------------------------------
  // PROTECTED ADMINISTRATOR ROUTES
  // ---------------------------------------------------------------------------
  app.get('/api/admin/dashboard', requireAdmin, async (_req, res) => {
    try {
      const [platformName, totalParticipants, questions] = await Promise.all([
        storage.getSetting('platform_name'),
        storage.countParticipants(),
        storage.listAllQuestionsWithCounts(),
      ]);

      const activeQuestion = questions.find((q) => q.status === 'active') || null;

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        platformName: platformName || 'The Sealed Word',
        storageMode: storage.mode,
        smsConfigured: isSmsGatewayConfigured(),
        totalParticipants,
        activeQuestion,
        questions,
        serverTime: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Admin dashboard error:', error);
      res.status(500).json({ error: 'Unable to load administrator dashboard.' });
    }
  });

  app.get('/api/admin/questions/:id', requireAdmin, async (req, res) => {
    try {
      const questionId = String(req.params.id || '').trim();
      const question = await storage.getQuestionById(questionId);
      if (!question) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const participation = await storage.getQuestionParticipation(question.id);
      const submittedCount = participation.filter((p) => p.hasSubmitted).length;

      // Authenticated administrators can inspect participant names and choices
      // while the public /reveal endpoint remains strictly locked until revealAt.
      const revealedResponses = await storage.listRevealedResponses(question.id, true);

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        question,
        totalParticipants: participation.length,
        submittedCount,
        participation,
        revealedResponses,
        serverTime: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Admin question detail error:', error);
      res.status(500).json({ error: 'Unable to load question details.' });
    }
  });

  app.post('/api/admin/questions', requireAdmin, async (req, res) => {
    try {
      const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const description =
        typeof req.body?.description === 'string' ? req.body.description.trim() : '';
      const eventDate = req.body?.eventDate;
      const submissionDeadline = req.body?.submissionDeadline;
      const revealAt = req.body?.revealAt;
      const status: QuestionStatus = VALID_STATUSES.includes(req.body?.status)
        ? req.body.status
        : 'draft';
      const showParticipantNames = Boolean(req.body?.showParticipantNames);

      if (title.length < 3 || title.length > 300) {
        res.status(400).json({ error: 'Question title must be between 3 and 300 characters.' });
        return;
      }
      if (!isValidIsoDate(eventDate) || !isValidIsoDate(submissionDeadline) || !isValidIsoDate(revealAt)) {
        res.status(400).json({ error: 'Please provide valid event, deadline, and reveal dates.' });
        return;
      }
      if (new Date(revealAt).getTime() < new Date(submissionDeadline).getTime()) {
        res
          .status(400)
          .json({ error: 'The reveal date and time must be on or after the submission deadline.' });
        return;
      }

      const created = await storage.createQuestion({
        title,
        description,
        eventDate,
        submissionDeadline,
        revealAt,
        status,
        showParticipantNames,
      });

      res.status(201).json({ question: created });
    } catch (error) {
      console.error('Create question error:', error);
      res.status(500).json({ error: 'Unable to create question.' });
    }
  });

  app.patch('/api/admin/questions/:id', requireAdmin, async (req, res) => {
    try {
      const questionId = String(req.params.id || '').trim();
      const existing = await storage.getQuestionById(questionId);
      if (!existing) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }

      const patch: Record<string, any> = {};

      // Question text/description can only be edited before it goes live (draft)
      if (req.body?.title !== undefined || req.body?.description !== undefined) {
        if (existing.status !== 'draft') {
          res.status(400).json({
            error:
              'Question wording can only be edited while the question is in draft before going live.',
          });
          return;
        }
        if (typeof req.body.title === 'string') {
          const title = req.body.title.trim();
          if (title.length < 3 || title.length > 300) {
            res.status(400).json({ error: 'Question title must be between 3 and 300 characters.' });
            return;
          }
          patch.title = title;
        }
        if (typeof req.body.description === 'string') {
          patch.description = req.body.description.trim();
        }
      }

      if (req.body?.eventDate !== undefined) {
        if (!isValidIsoDate(req.body.eventDate)) {
          res.status(400).json({ error: 'Invalid event date.' });
          return;
        }
        patch.eventDate = req.body.eventDate;
      }

      if (req.body?.submissionDeadline !== undefined) {
        if (!isValidIsoDate(req.body.submissionDeadline)) {
          res.status(400).json({ error: 'Invalid submission deadline.' });
          return;
        }
        patch.submissionDeadline = req.body.submissionDeadline;
      }

      if (req.body?.revealAt !== undefined) {
        if (!isValidIsoDate(req.body.revealAt)) {
          res.status(400).json({ error: 'Invalid reveal date and time.' });
          return;
        }
        patch.revealAt = req.body.revealAt;
      }

      const nextDeadline = patch.submissionDeadline ?? existing.submissionDeadline;
      const nextReveal = patch.revealAt ?? existing.revealAt;
      if (new Date(nextReveal).getTime() < new Date(nextDeadline).getTime()) {
        res
          .status(400)
          .json({ error: 'The reveal date and time must be on or after the submission deadline.' });
        return;
      }

      if (req.body?.status !== undefined) {
        if (!VALID_STATUSES.includes(req.body.status)) {
          res.status(400).json({ error: 'Invalid question status.' });
          return;
        }
        patch.status = req.body.status;
      }

      if (req.body?.showParticipantNames !== undefined) {
        patch.showParticipantNames = Boolean(req.body.showParticipantNames);
      }

      if (req.body?.isManuallyUnlocked !== undefined) {
        patch.isManuallyUnlocked = Boolean(req.body.isManuallyUnlocked);
      }

      const updated = await storage.updateQuestion(questionId, patch);
      res.json({ question: updated });
    } catch (error) {
      console.error('Update question error:', error);
      res.status(500).json({ error: 'Unable to update question.' });
    }
  });

  app.get('/api/admin/questions/:id/export-csv', requireAdmin, async (req, res) => {
    try {
      const questionId = String(req.params.id || '').trim();
      const question = await storage.getQuestionById(questionId);
      if (!question) {
        res.status(404).json({ error: 'Question not found.' });
        return;
      }
      const participation = await storage.getQuestionParticipation(question.id);
      const submittedRows = participation.filter((entry) => entry.hasSubmitted);

      const headers = [
        'Submission #',
        'Participant Name',
        'Phone Number',
        'Response / Choice',
        'Submitted At (UTC)',
      ];

      const lines = [
        headers.map(escapeCsvCell).join(','),
        ...submittedRows.map((entry, idx) =>
          [
            String(idx + 1),
            entry.fullName,
            entry.phoneNumber,
            entry.responseText || '',
            entry.submittedAt || '',
          ]
            .map(escapeCsvCell)
            .join(',')
        ),
      ];

      const safeFilename = question.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48);

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeFilename || 'revealed-responses'}.csv"`
      );
      res.send(lines.join('\r\n'));
    } catch (error) {
      console.error('CSV export error:', error);
      res.status(500).json({ error: 'Unable to export responses.' });
    }
  });

  app.get('/api/admin/participants', requireAdmin, async (_req, res) => {
    try {
      const participants = await storage.listParticipantsWithCounts();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ participants });
    } catch (error) {
      console.error('List participants error:', error);
      res.status(500).json({ error: 'Unable to load participants.' });
    }
  });

  app.delete('/api/admin/participants/:id', requireAdmin, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      const deleted = await storage.deleteParticipant(id);
      if (!deleted) {
        res.status(404).json({ error: 'Participant not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete participant error:', error);
      res.status(500).json({ error: 'Unable to remove participant.' });
    }
  });

  app.patch('/api/admin/settings', requireAdmin, async (req, res) => {
    try {
      const rawName = typeof req.body?.platformName === 'string' ? req.body.platformName.trim() : '';
      if (rawName.length < 2 || rawName.length > 80) {
        res.status(400).json({ error: 'Platform name must be between 2 and 80 characters.' });
        return;
      }
      await storage.setSetting('platform_name', rawName);
      res.json({ platformName: rawName });
    } catch (error) {
      console.error('Update settings error:', error);
      res.status(500).json({ error: 'Unable to save platform settings.' });
    }
  });

  // ---------------------------------------------------------------------------
  // VITE DEV MIDDLEWARE / STATIC PRODUCTION SERVING
  // ---------------------------------------------------------------------------
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    app.use(express.static(path.resolve(__dirname, 'public')));
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`The Sealed Word server listening on http://0.0.0.0:${PORT} (storage: ${storage.mode})`);
  });
}

createApp().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
