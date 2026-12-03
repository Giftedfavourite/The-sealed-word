import { useCallback, useEffect, useState } from 'react';
import { Check, Lock } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api, ApiError } from '../lib/api';
import { formatLagosDate, formatLagosDateTime, normalizePhoneNumber } from '../shared/format';
import type { PublicQuestion, RevealPayload } from '../shared/types';
import { ConfirmSealModal } from '../components/ConfirmSealModal';
import { CountdownTimer } from '../components/CountdownTimer';
import { useAnthemAudio } from '../context/AnthemAudioContext';

interface SinglePageExperienceProps {
  platformName: string;
  question: PublicQuestion | null;
  serverTime: string;
  loading: boolean;
  networkError: string | null;
  onRetry: () => void;
  onQuestionRefresh: () => Promise<void>;
}

const NIGERIA_HERO_IMAGE = '/assets/aistudio/fly_over_4c5c7470.jpeg';

function renderStylizedHeadline(title: string) {
  // Highlight "Nigeria" or "President" in warm orange italic to echo the editorial hero composition
  const match = title.match(/(.*?)(President)(.*)/i);
  if (match) {
    return (
      <>
        {match[1]}
        <em className="font-serif italic font-semibold text-[#FF904A]">{match[2]}</em>
        {match[3]}
      </>
    );
  }
  return title;
}

export function SinglePageExperience({
  platformName,
  question,
  serverTime,
  loading,
  networkError,
  onRetry,
  onQuestionRefresh,
}: SinglePageExperienceProps) {
  const { stopAnthem } = useAnthemAudio();
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [responseText, setResponseText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [sealedRecord, setSealedRecord] = useState<{
    questionId: string;
    participantName: string;
    submittedAt: string;
  } | null>(null);

  const [revealData, setRevealData] = useState<RevealPayload | null>(null);
  const [loadingReveal, setLoadingReveal] = useState(false);

  // Restore device-level submission lock so a person who already voted cannot vote again on refresh
  useEffect(() => {
    if (!question?.id) return;
    try {
      const saved = window.localStorage.getItem(`sealed_word_submission:${question.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.questionId === question.id && parsed?.submittedAt) {
          setSealedRecord(parsed);
          stopAnthem();
        }
      }
    } catch {
      // Ignore storage access errors in restricted browsers
    }
  }, [question?.id, stopAnthem]);

  const fetchRevealIfReady = useCallback(async (questionId: string) => {
    setLoadingReveal(true);
    try {
      const data = await api.getReveal(questionId);
      setRevealData(data);
    } catch {
      // Keep locked countdown state if still sealed
    } finally {
      setLoadingReveal(false);
    }
  }, []);

  useEffect(() => {
    if (question?.isRevealed) {
      fetchRevealIfReady(question.id);
    } else {
      setRevealData(null);
    }
  }, [question?.id, question?.isRevealed, fetchRevealIfReady]);

  const handleCountdownComplete = useCallback(() => {
    if (!question) return;
    window.setTimeout(async () => {
      await onQuestionRefresh();
      await fetchRevealIfReady(question.id);
    }, 1100);
  }, [question, onQuestionRefresh, fetchRevealIfReady]);

  const scrollToSection = () => {
    document.getElementById('respond-section')?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleOpenConfirm = () => {
    setFormError(null);
    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      setFormError('Please enter your full name.');
      return;
    }

    const normalized = normalizePhoneNumber(phoneNumber);
    if (!normalized) {
      setFormError('Please enter a valid phone number (for example, 0803 123 4567).');
      return;
    }

    const trimmedResponse = responseText.trim();
    if (!trimmedResponse) {
      setFormError('Please write your response before sealing it.');
      return;
    }
    if (trimmedResponse.length > 2000) {
      setFormError('Please keep your response within 2,000 characters.');
      return;
    }

    setConfirmOpen(true);
  };

  const handleConfirmSeal = async () => {
    if (!question) return;
    setSubmitting(true);
    setFormError(null);

    try {
      const normalized = normalizePhoneNumber(phoneNumber) || phoneNumber.trim();
      const result = await api.sealResponse(question.id, {
        fullName: fullName.trim(),
        phoneNumber: normalized,
        responseText: responseText.trim(),
      });
      const record = {
        questionId: result.questionId,
        participantName: result.participantName,
        submittedAt: result.submittedAt,
      };
      setConfirmOpen(false);
      setSealedRecord(record);
      try {
        window.localStorage.setItem(
          `sealed_word_submission:${result.questionId}`,
          JSON.stringify(record)
        );
      } catch {
        // Ignore storage quota / private-mode errors
      }
      setResponseText('');
      stopAnthem();
    } catch (err) {
      setConfirmOpen(false);
      if (err instanceof ApiError) {
        if (err.code === 'ALREADY_SUBMITTED') {
          setFormError(
            'This phone number has already been used to submit a response. Each person is entitled to vote once.'
          );
          return;
        }
        setFormError(err.message);
      } else {
        setFormError('Unable to seal your response right now. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-[#0B0332] py-24 text-center text-white/75">
        <p className="text-sm">Loading active question...</p>
      </div>
    );
  }

  if (networkError) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-xl border border-[#E2E4EC] bg-white p-8 text-center sm:p-10">
          <h1 className="font-serif text-3xl font-semibold text-[#0B0332]">
            Unable to load right now
          </h1>
          <p className="mt-3 text-sm text-[#5C6170]">{networkError}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-6 min-h-[44px] rounded-lg bg-[#E87732] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#D36522] cursor-pointer"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (!question) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
        <div className="rounded-xl border border-[#E2E4EC] bg-white p-8 text-center sm:p-12">
          <p className="text-xs font-semibold tracking-[0.18em] text-[#E87732] uppercase">
            {platformName}
          </p>
          <h1 className="mt-3 font-serif text-3xl font-semibold text-[#0B0332] sm:text-4xl">
            No active question at this time
          </h1>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#5C6170]">
            Please check back when the next question is opened for prayerful responses.
          </p>
        </div>
      </div>
    );
  }

  const isSealedForThisQuestion = sealedRecord && sealedRecord.questionId === question.id;
  const isUnlocked = Boolean(question.isRevealed || (revealData && !revealData.locked));

  return (
    <div>
      {/* FULL-BLEED NIGERIA HERO SECTION (Reference Layout Composition in Navy & Warm Orange) */}
      <section className="relative isolate overflow-hidden bg-[#0B0332]">
        {/* Nigeria Location Background Image */}
        {!heroImgFailed ? (
          <img
            src={NIGERIA_HERO_IMAGE}
            alt="Illuminated Nigerian city flyover at night"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 -z-20 h-full w-full object-cover object-center"
          />
        ) : (
          <div className="absolute inset-0 -z-20 bg-gradient-to-br from-[#0B0332] via-[#170C4D] to-[#23145E]" />
        )}

        {/* Measured Deep Navy Scrim for High Legibility */}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-gradient-to-r from-[#0B0332]/88 via-[#0B0332]/74 to-[#0B0332]/58"
        />

        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8 lg:py-24">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Left Editorial Hero Column */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-7"
            >
              <h1 className="font-serif text-4xl font-bold leading-[1.06] tracking-tight text-white sm:text-5xl lg:text-[3.75rem]">
                {renderStylizedHeadline(question.title)}
              </h1>

              <p className="mt-4 font-serif text-xl italic text-[#FF904A] sm:text-2xl">
                Receive. Record. Wait for the Appointed Time.
              </p>

              <p className="mt-6 max-w-xl text-sm leading-relaxed text-white/85 sm:text-base">
                {question.description ||
                  'Take quiet time in prayer to record what you believe you have heard. Every response remains completely sealed and private until the appointed reveal time.'}
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={scrollToSection}
                  className="min-h-[48px] rounded-md bg-[#E87732] px-6 py-3 text-xs font-semibold tracking-[0.14em] uppercase text-white transition-colors hover:bg-[#D36522] whitespace-nowrap cursor-pointer"
                >
                  {isUnlocked
                    ? 'View Revealed Responses'
                    : isSealedForThisQuestion
                      ? 'View Sealed Confirmation'
                      : 'Record Your Response'}
                </button>

                <button
                  type="button"
                  onClick={scrollToSection}
                  className="min-h-[48px] rounded-md bg-white px-6 py-3 text-xs font-semibold tracking-[0.14em] uppercase text-[#0B0332] transition-colors hover:bg-[#F1F2F6] whitespace-nowrap cursor-pointer"
                >
                  {isUnlocked ? 'See All Answers' : `Election · ${formatLagosDate(question.eventDate)}`}
                </button>
              </div>
            </motion.div>

            {/* Right Translucent Deep Navy Countdown Card */}
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-5"
            >
              <CountdownTimer
                targetIso={question.revealAt}
                eventDateIso={question.eventDate}
                title="Nigeria Presidential Election"
                serverTimeIso={serverTime}
                label={isUnlocked ? 'Results Revealed' : 'Appointed Reveal'}
                actionLabel={isUnlocked ? 'Read Responses Below' : 'Seal Your Response'}
                onActionClick={scrollToSection}
                onComplete={handleCountdownComplete}
                variant="hero"
              />
            </motion.div>
          </div>
        </div>
      </section>

      {/* BELOW HERO: RESPONSE FORM / SEALED CONFIRMATION / UNVEILED RESPONSES */}
      <section
        id="respond-section"
        className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8"
      >
        <AnimatePresence mode="wait">
          {isUnlocked ? (
            <motion.div
              key="revealed-section"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-6"
            >
              <div className="rounded-xl bg-[#0B0332] px-6 py-8 text-center text-white shadow-sm sm:px-8">
                <p className="text-xs font-semibold tracking-[0.18em] text-[#FF904A] uppercase">
                  Unveiled Responses
                </p>
                <p className="mt-2 font-serif text-5xl font-semibold text-[#FF904A] tabular-nums">
                  {loadingReveal ? '—' : (revealData?.totalResponses ?? 0)}
                </p>
                <p className="mt-2 text-xs text-white/75 sm:text-sm">
                  Total sealed submissions ·{' '}
                  {question.showParticipantNames ? 'Named display' : 'Anonymous display'}
                </p>
              </div>

              {loadingReveal ? (
                <div className="rounded-xl border border-[#E2E4EC] bg-white p-8 text-center text-sm text-[#5C6170]">
                  Opening revealed responses...
                </div>
              ) : !revealData?.responses || revealData.responses.length === 0 ? (
                <div className="rounded-xl border border-[#E2E4EC] bg-white p-8 text-center text-sm text-[#5C6170]">
                  No responses were submitted before the reveal time.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {revealData.responses.map((item, idx) => (
                    <motion.article
                      key={item.id}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.4,
                        delay: Math.min(idx * 0.05, 0.45),
                        ease: [0.16, 1, 0.3, 1],
                      }}
                      className="rounded-xl border border-[#E2E4EC] bg-white p-6"
                    >
                      <div className="flex items-center justify-between gap-3 text-xs text-[#5C6170]">
                        <span className="font-semibold text-[#E87732] tabular-nums">
                          {item.participantName
                            ? item.participantName
                            : `Response ${String(idx + 1).padStart(2, '0')}`}
                        </span>
                        <span className="tabular-nums">{formatLagosDateTime(item.submittedAt)}</span>
                      </div>
                      <p className="mt-3.5 whitespace-pre-wrap break-words font-serif text-xl leading-relaxed text-[#0B0332]">
                        {item.responseText}
                      </p>
                    </motion.article>
                  ))}
                </div>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="response-form-section"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mx-auto max-w-2xl"
            >
              {isSealedForThisQuestion ? (
                <div className="rounded-xl border border-[#E2E4EC] bg-white px-6 py-10 text-center sm:px-10 sm:py-12">
                  <motion.div
                    initial={{ scale: 0.85, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                    className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border-2 border-[#FF904A] bg-[#FFF5EE] text-[#E87732]"
                  >
                    <Check className="h-6 w-6 stroke-[2]" aria-hidden="true" />
                  </motion.div>

                  <h2 className="mt-5 font-serif text-3xl font-semibold text-[#0B0332]">
                    Thank you, {sealedRecord.participantName}. Your response has been sealed.
                  </h2>
                  <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-[#5C6170]">
                    Your response has been safely recorded. It remains private and hidden until the
                    appointed reveal at{' '}
                    <span className="font-medium text-[#0B0332]">
                      {formatLagosDateTime(question.revealAt)}
                    </span>
                    . No participant can see another person&apos;s response.
                  </p>

                  <p className="mt-5 text-xs text-[#5C6170]">
                    Sealed on{' '}
                    <span className="font-medium text-[#0B0332]">
                      {formatLagosDateTime(sealedRecord.submittedAt)}
                    </span>
                  </p>
                </div>
              ) : question.isDeadlinePassed ? (
                <div className="rounded-xl border border-[#E2E4EC] bg-white px-6 py-10 text-center sm:px-10">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#E2E4EC] bg-[#F7F7F9] text-[#E87732]">
                    <Lock className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h2 className="mt-4 font-serif text-2xl font-semibold text-[#0B0332]">
                    Submissions are now closed
                  </h2>
                  <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#5C6170]">
                    All responses remain completely private and will unlock automatically at{' '}
                    <span className="font-medium text-[#0B0332]">
                      {formatLagosDateTime(question.revealAt)}
                    </span>
                    .
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-[#E2E4EC] bg-white p-6 sm:p-9">
                  <p className="text-xs font-semibold tracking-[0.16em] text-[#E87732] uppercase">
                    Private Submission
                  </p>
                  <h2 className="mt-2 font-serif text-3xl font-semibold text-[#0B0332]">
                    Record Your Response
                  </h2>
                  <p className="mt-1.5 text-sm text-[#5C6170]">
                    Submissions close on{' '}
                    <span className="font-medium text-[#0B0332]">
                      {formatLagosDateTime(question.submissionDeadline)}
                    </span>
                    .
                  </p>

                  <div className="mt-6 space-y-5">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="direct-full-name"
                          className="block text-sm font-medium text-[#0B0332]"
                        >
                          Full name
                        </label>
                        <input
                          id="direct-full-name"
                          type="text"
                          autoComplete="name"
                          required
                          value={fullName}
                          onChange={(e) => {
                            setFullName(e.target.value);
                            if (formError) setFormError(null);
                          }}
                          placeholder="e.g. Chidinma Okafor"
                          className="mt-1.5 block min-h-[48px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 px-4 text-base text-[#0B0332] placeholder:text-[#8C909E] focus:border-[#E87732] focus:bg-white focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="direct-phone"
                          className="block text-sm font-medium text-[#0B0332]"
                        >
                          Phone number
                        </label>
                        <input
                          id="direct-phone"
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          required
                          value={phoneNumber}
                          onChange={(e) => {
                            setPhoneNumber(e.target.value);
                            if (formError) setFormError(null);
                          }}
                          placeholder="e.g. 0803 123 4567"
                          className="mt-1.5 block min-h-[48px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 px-4 text-base text-[#0B0332] placeholder:text-[#8C909E] focus:border-[#E87732] focus:bg-white focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="direct-response"
                        className="block text-sm font-medium text-[#0B0332]"
                      >
                        Your response
                      </label>
                      <textarea
                        id="direct-response"
                        rows={4}
                        maxLength={2000}
                        value={responseText}
                        onChange={(e) => {
                          setResponseText(e.target.value);
                          if (formError) setFormError(null);
                        }}
                        placeholder="Write who you believe will become the next President of Nigeria..."
                        className="mt-1.5 block w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 p-4 text-base leading-relaxed text-[#0B0332] placeholder:text-[#8C909E] focus:border-[#E87732] focus:bg-white focus:outline-none"
                      />
                    </div>

                    {formError && (
                      <div
                        role="alert"
                        className="rounded-lg border border-[#E5B8B8] bg-[#FDF6F6] px-4 py-3 text-sm text-[#842020]"
                      >
                        {formError}
                      </div>
                    )}

                    <p className="text-xs leading-relaxed text-[#5C6170]">
                      Each person is entitled to submit once. Once sealed, your response cannot be
                      edited or resubmitted, and remains completely private until January 17 at
                      12:00 AM WAT.
                    </p>

                    <button
                      type="button"
                      onClick={handleOpenConfirm}
                      className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-lg bg-[#E87732] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#D36522] cursor-pointer"
                    >
                      <Lock className="h-4 w-4" aria-hidden="true" />
                      <span>Seal My Response</span>
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <ConfirmSealModal
        open={confirmOpen}
        responsePreview={responseText.trim()}
        isSubmitting={submitting}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={handleConfirmSeal}
      />
    </div>
  );
}
