import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  ImageDown,
  LockOpen,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { renderResponsesImageDataUrl, triggerImageDownload } from '../lib/exportImage';
import {
  formatLagosDate,
  formatLagosDateTime,
  formatPhoneDisplay,
  fromLagosDateTimeInput,
  toLagosDateTimeInput,
} from '../shared/format';
import type {
  AdminAuthStatus,
  AdminDashboardPayload,
  AdminParticipantRow,
  AdminQuestionDetail,
  AdminQuestionSummary,
  QuestionStatus,
} from '../shared/types';

interface AdminDashboardPageProps {
  adminToken: string | null;
  onAdminTokenChange: (token: string | null) => void;
  onPlatformNameUpdated: (nextName: string) => void;
  onQuestionsChanged: () => void;
}

type AdminTab = 'questions' | 'participants' | 'settings';

interface QuestionFormState {
  id: string | null;
  isDraft: boolean;
  title: string;
  description: string;
  eventDate: string;
  submissionDeadline: string;
  revealAt: string;
  status: QuestionStatus;
  showParticipantNames: boolean;
}

function createEmptyQuestionForm(): QuestionFormState {
  const now = Date.now();
  const defaultDeadline = new Date(now + 14 * 24 * 60 * 60 * 1000).toISOString();
  const defaultEvent = new Date(now + 18 * 24 * 60 * 60 * 1000).toISOString();
  const defaultReveal = new Date(now + 20 * 24 * 60 * 60 * 1000).toISOString();

  return {
    id: null,
    isDraft: true,
    title: '',
    description: '',
    eventDate: toLagosDateTimeInput(defaultEvent),
    submissionDeadline: toLagosDateTimeInput(defaultDeadline),
    revealAt: toLagosDateTimeInput(defaultReveal),
    status: 'draft',
    showParticipantNames: false,
  };
}

export function AdminDashboardPage({
  adminToken,
  onAdminTokenChange,
  onPlatformNameUpdated,
  onQuestionsChanged,
}: AdminDashboardPageProps) {
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('questions');
  const [dashboard, setDashboard] = useState<AdminDashboardPayload | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(null);
  const [questionDetail, setQuestionDetail] = useState<AdminQuestionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [participationFilter, setParticipationFilter] = useState<'all' | 'submitted' | 'pending'>(
    'all'
  );
  const [confirmUnlockId, setConfirmUnlockId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [questionForm, setQuestionForm] = useState<QuestionFormState>(createEmptyQuestionForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSaving, setFormSaving] = useState(false);

  const [participants, setParticipants] = useState<AdminParticipantRow[]>([]);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [participantSearch, setParticipantSearch] = useState('');
  const [confirmDeleteParticipantId, setConfirmDeleteParticipantId] = useState<string | null>(null);

  const [platformNameInput, setPlatformNameInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Shareable image export modal state
  const [imageModalOpen, setImageModalOpen] = useState(false);
  const [includePhonesInImage, setIncludePhonesInImage] = useState(false);
  const [generatedImageUrl, setGeneratedImageUrl] = useState<string | null>(null);

  const checkAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const status = await api.getAdminAuthStatus(adminToken);
      setAuthStatus(status);
      if (!status.isAuthenticated && adminToken) {
        onAdminTokenChange(null);
      }
    } catch (err) {
      setAuthError(
        err instanceof ApiError ? err.message : 'Unable to reach administrator authentication.'
      );
    } finally {
      setAuthLoading(false);
    }
  }, [adminToken, onAdminTokenChange]);

  useEffect(() => {
    checkAuthStatus();
  }, [checkAuthStatus]);

  const loadDashboard = useCallback(async () => {
    if (!adminToken) return;
    setDashboardLoading(true);
    setDashboardError(null);
    try {
      const data = await api.getAdminDashboard(adminToken);
      setDashboard(data);
      setPlatformNameInput(data.platformName);

      setSelectedQuestionId((prev) => {
        if (prev && data.questions.some((q) => q.id === prev)) return prev;
        return data.activeQuestion?.id || data.questions[0]?.id || null;
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        onAdminTokenChange(null);
        return;
      }
      setDashboardError(
        err instanceof ApiError ? err.message : 'Unable to load administrator dashboard.'
      );
    } finally {
      setDashboardLoading(false);
    }
  }, [adminToken, onAdminTokenChange]);

  const loadQuestionDetail = useCallback(
    async (questionId: string) => {
      if (!adminToken) return;
      setDetailLoading(true);
      try {
        const detail = await api.getAdminQuestionDetail(questionId, adminToken);
        setQuestionDetail(detail);
      } catch (err) {
        setDashboardError(
          err instanceof ApiError ? err.message : 'Unable to load question participation details.'
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [adminToken]
  );

  const loadParticipants = useCallback(async () => {
    if (!adminToken) return;
    setParticipantsLoading(true);
    try {
      const res = await api.getAdminParticipants(adminToken);
      setParticipants(res.participants);
    } catch (err) {
      setDashboardError(
        err instanceof ApiError ? err.message : 'Unable to load registered participants.'
      );
    } finally {
      setParticipantsLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    if (authStatus?.isAuthenticated && adminToken) {
      loadDashboard();
    }
  }, [authStatus?.isAuthenticated, adminToken, loadDashboard]);

  useEffect(() => {
    if (authStatus?.isAuthenticated && adminToken && selectedQuestionId && activeTab === 'questions') {
      loadQuestionDetail(selectedQuestionId);
    }
  }, [authStatus?.isAuthenticated, adminToken, selectedQuestionId, activeTab, loadQuestionDetail]);

  useEffect(() => {
    if (authStatus?.isAuthenticated && adminToken && activeTab === 'participants') {
      loadParticipants();
    }
  }, [authStatus?.isAuthenticated, adminToken, activeTab, loadParticipants]);

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (passwordInput.length < 8) {
      setAuthError('Choose a passphrase of at least 8 characters.');
      return;
    }
    if (passwordInput !== confirmPasswordInput) {
      setAuthError('Passphrases do not match.');
      return;
    }
    setAuthSubmitting(true);
    try {
      const { token } = await api.bootstrapAdmin(passwordInput);
      setPasswordInput('');
      setConfirmPasswordInput('');
      setShowPassword(false);
      setShowConfirmPassword(false);
      onAdminTokenChange(token);
      setAuthStatus({
        isAuthenticated: true,
        needsBootstrap: false,
        envPasswordConfigured: false,
      });
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : 'Unable to set administrator passphrase.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!passwordInput) {
      setAuthError('Please enter your administrator passphrase.');
      return;
    }
    setAuthSubmitting(true);
    try {
      const { token } = await api.loginAdmin(passwordInput);
      setPasswordInput('');
      setShowPassword(false);
      onAdminTokenChange(token);
      setAuthStatus((prev) => ({
        isAuthenticated: true,
        needsBootstrap: false,
        envPasswordConfigured: prev?.envPasswordConfigured ?? false,
      }));
    } catch (err) {
      setAuthError(err instanceof ApiError ? err.message : 'Unable to sign in.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAdminLogout = async () => {
    if (adminToken) {
      try {
        await api.logoutAdmin(adminToken);
      } catch {
        // ignore network error on sign out
      }
    }
    onAdminTokenChange(null);
    setDashboard(null);
    setQuestionDetail(null);
    setAuthStatus((prev) =>
      prev
        ? { ...prev, isAuthenticated: false }
        : { isAuthenticated: false, needsBootstrap: false, envPasswordConfigured: false }
    );
  };

  const openCreateForm = () => {
    setQuestionForm(createEmptyQuestionForm());
    setFormError(null);
    setFormOpen(true);
  };

  const openEditForm = (q: AdminQuestionSummary) => {
    setQuestionForm({
      id: q.id,
      isDraft: q.status === 'draft',
      title: q.title,
      description: q.description,
      eventDate: toLagosDateTimeInput(q.eventDate),
      submissionDeadline: toLagosDateTimeInput(q.submissionDeadline),
      revealAt: toLagosDateTimeInput(q.revealAt),
      status: q.status,
      showParticipantNames: q.showParticipantNames,
    });
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setFormError(null);

    const eventIso = fromLagosDateTimeInput(questionForm.eventDate);
    const deadlineIso = fromLagosDateTimeInput(questionForm.submissionDeadline);
    const revealIso = fromLagosDateTimeInput(questionForm.revealAt);

    if (!eventIso || !deadlineIso || !revealIso) {
      setFormError('Please provide valid dates and times in Africa/Lagos (WAT).');
      return;
    }
    if (new Date(revealIso).getTime() < new Date(deadlineIso).getTime()) {
      setFormError('Reveal date and time must be on or after the submission deadline.');
      return;
    }

    setFormSaving(true);
    try {
      if (questionForm.id) {
        const patch: Record<string, any> = {
          eventDate: eventIso,
          submissionDeadline: deadlineIso,
          revealAt: revealIso,
          status: questionForm.status,
          showParticipantNames: questionForm.showParticipantNames,
        };
        if (questionForm.isDraft) {
          patch.title = questionForm.title.trim();
          patch.description = questionForm.description.trim();
        }
        await api.updateQuestion(questionForm.id, patch, adminToken);
        setNotice('Question updated.');
      } else {
        const created = await api.createQuestion(
          {
            title: questionForm.title.trim(),
            description: questionForm.description.trim(),
            eventDate: eventIso,
            submissionDeadline: deadlineIso,
            revealAt: revealIso,
            status: questionForm.status,
            showParticipantNames: questionForm.showParticipantNames,
          },
          adminToken
        );
        setSelectedQuestionId(created.question.id);
        setNotice('Question created.');
      }

      setFormOpen(false);
      await loadDashboard();
      if (selectedQuestionId) {
        await loadQuestionDetail(selectedQuestionId);
      }
      onQuestionsChanged();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save question.');
    } finally {
      setFormSaving(false);
    }
  };

  const handleToggleActive = async (q: AdminQuestionSummary) => {
    if (!adminToken) return;
    setNotice(null);
    setDashboardError(null);
    try {
      const nextStatus: QuestionStatus = q.status === 'active' ? 'closed' : 'active';
      await api.updateQuestion(q.id, { status: nextStatus }, adminToken);
      setNotice(
        nextStatus === 'active'
          ? 'Question is now active for participants.'
          : 'Question has been deactivated.'
      );
      await loadDashboard();
      if (selectedQuestionId === q.id) {
        await loadQuestionDetail(q.id);
      }
      onQuestionsChanged();
    } catch (err) {
      setDashboardError(err instanceof ApiError ? err.message : 'Unable to update question status.');
    }
  };

  const handleToggleNamedReveal = async (q: AdminQuestionSummary) => {
    if (!adminToken) return;
    setNotice(null);
    setDashboardError(null);
    try {
      await api.updateQuestion(
        q.id,
        { showParticipantNames: !q.showParticipantNames },
        adminToken
      );
      setNotice(
        !q.showParticipantNames
          ? 'Public reveal page will display participant names.'
          : 'Public reveal page set to anonymous display.'
      );
      await loadDashboard();
      if (selectedQuestionId === q.id) {
        await loadQuestionDetail(q.id);
      }
      onQuestionsChanged();
    } catch (err) {
      setDashboardError(
        err instanceof ApiError ? err.message : 'Unable to update visibility setting.'
      );
    }
  };

  const handleManualUnlock = async (questionId: string) => {
    if (!adminToken) return;
    setNotice(null);
    setDashboardError(null);
    try {
      await api.updateQuestion(questionId, { isManuallyUnlocked: true }, adminToken);
      setConfirmUnlockId(null);
      setNotice('Results have been unlocked and are now publicly visible.');
      await loadDashboard();
      await loadQuestionDetail(questionId);
      onQuestionsChanged();
    } catch (err) {
      setDashboardError(err instanceof ApiError ? err.message : 'Unable to unlock results.');
    }
  };

  const handleExportCsv = async (questionId: string, title: string) => {
    if (!adminToken) return;
    setDashboardError(null);
    try {
      const slug =
        title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 40) || 'sealed-responses';
      await api.downloadCsv(questionId, adminToken, slug);
    } catch (err) {
      setDashboardError(err instanceof ApiError ? err.message : 'Unable to export CSV.');
    }
  };

  const regenerateShareImage = useCallback(
    (includePhones: boolean) => {
      if (!questionDetail) return;
      const submittedOnly = questionDetail.participation.filter((p) => p.hasSubmitted);
      try {
        const url = renderResponsesImageDataUrl({
          platformName: dashboard?.platformName || 'The Sealed Word',
          question: questionDetail.question,
          submissions: submittedOnly,
          includePhoneNumbers: includePhones,
        });
        setGeneratedImageUrl(url);
      } catch (err: any) {
        setDashboardError(err?.message || 'Unable to generate image right now.');
      }
    },
    [questionDetail, dashboard?.platformName]
  );

  const handleOpenImageModal = () => {
    if (!questionDetail) return;
    setDashboardError(null);
    regenerateShareImage(includePhonesInImage);
    setImageModalOpen(true);
  };

  const handleTogglePhonesInImage = (nextValue: boolean) => {
    setIncludePhonesInImage(nextValue);
    regenerateShareImage(nextValue);
  };

  const handleDownloadImage = () => {
    if (!generatedImageUrl || !questionDetail) return;
    const slug =
      questionDetail.question.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'sealed-responses';
    triggerImageDownload(generatedImageUrl, slug);
  };

  const handlePrintImage = () => {
    window.print();
  };

  const handleDeleteParticipant = async (participantId: string) => {
    if (!adminToken) return;
    setDashboardError(null);
    try {
      await api.deleteParticipant(participantId, adminToken);
      setConfirmDeleteParticipantId(null);
      setNotice('Participant removed.');
      await loadParticipants();
      await loadDashboard();
      if (selectedQuestionId) {
        await loadQuestionDetail(selectedQuestionId);
      }
    } catch (err) {
      setDashboardError(err instanceof ApiError ? err.message : 'Unable to remove participant.');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    const trimmed = platformNameInput.trim();
    if (trimmed.length < 2) {
      setDashboardError('Platform name must be at least 2 characters.');
      return;
    }
    setSavingSettings(true);
    setDashboardError(null);
    setNotice(null);
    try {
      const updated = await api.updateSettings({ platformName: trimmed }, adminToken);
      onPlatformNameUpdated(updated.platformName);
      setNotice('Platform name saved.');
      await loadDashboard();
    } catch (err) {
      setDashboardError(err instanceof ApiError ? err.message : 'Unable to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  // ---------------------------------------------------------------------------
  // AUTH GATE (First-Run Setup or Sign-In with Show/Hide Password Toggle)
  // ---------------------------------------------------------------------------
  if (authLoading) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <div className="rounded-xl border border-[#E2E4EC] bg-white p-8">
          <div className="h-4 w-32 animate-pulse rounded bg-[#ECEEF4]" />
          <div className="mt-4 h-8 w-2/3 animate-pulse rounded bg-[#ECEEF4]" />
        </div>
      </div>
    );
  }

  if (!authStatus?.isAuthenticated) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12 sm:py-16">
        <div className="rounded-xl border border-[#E2E4EC] bg-white p-6 sm:p-10">
          <p className="text-xs font-semibold tracking-[0.16em] text-[#E87732] uppercase">
            Leadership Access
          </p>
          <h1 className="mt-2 font-serif text-3xl font-semibold text-[#0B0332] sm:text-4xl">
            {authStatus?.needsBootstrap ? 'Initial Administrator Setup' : 'Administrator Sign In'}
          </h1>

          <p className="mt-4 text-sm leading-relaxed text-[#5C6170]">
            {authStatus?.needsBootstrap
              ? 'Create the initial administrator passphrase to manage questions, view participant choices, and control reveal timing. This setup locks permanently once completed.'
              : 'Enter the administrator passphrase to manage questions, view responses, and control reveals.'}
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-5 rounded-lg border border-[#E5B8B8] bg-[#FDF6F6] px-4 py-3 text-sm text-[#842020]"
            >
              {authError}
            </div>
          )}

          {authStatus?.needsBootstrap ? (
            <form onSubmit={handleBootstrap} className="mt-6 space-y-5">
              <div>
                <label
                  htmlFor="admin-new-passphrase"
                  className="block text-sm font-medium text-[#0B0332]"
                >
                  Administrator passphrase
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="admin-new-passphrase"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="block min-h-[48px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 pl-4 pr-12 text-base text-[#0B0332] placeholder:text-[#8C909E] focus:border-[#E87732] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide passphrase' : 'Show passphrase'}
                    aria-pressed={showPassword}
                    className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-[#5C6170] transition-colors hover:bg-[#F1F2F6] hover:text-[#0B0332] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="admin-confirm-passphrase"
                  className="block text-sm font-medium text-[#0B0332]"
                >
                  Confirm passphrase
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="admin-confirm-passphrase"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPasswordInput}
                    onChange={(e) => setConfirmPasswordInput(e.target.value)}
                    placeholder="Re-enter passphrase"
                    className="block min-h-[48px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 pl-4 pr-12 text-base text-[#0B0332] placeholder:text-[#8C909E] focus:border-[#E87732] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword ? 'Hide confirmed passphrase' : 'Show confirmed passphrase'
                    }
                    aria-pressed={showConfirmPassword}
                    className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-[#5C6170] transition-colors hover:bg-[#F1F2F6] hover:text-[#0B0332] cursor-pointer"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={authSubmitting}
                className="min-h-[48px] w-full rounded-lg bg-[#E87732] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#D36522] disabled:opacity-60 cursor-pointer"
              >
                {authSubmitting ? 'Saving Passphrase...' : 'Claim Administrator Access'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="mt-6 space-y-5">
              <div>
                <label
                  htmlFor="admin-passphrase"
                  className="block text-sm font-medium text-[#0B0332]"
                >
                  Passphrase
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="admin-passphrase"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    placeholder="Enter administrator passphrase"
                    className="block min-h-[48px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 pl-4 pr-12 text-base text-[#0B0332] placeholder:text-[#8C909E] focus:border-[#E87732] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide passphrase' : 'Show passphrase'}
                    aria-pressed={showPassword}
                    className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-[#5C6170] transition-colors hover:bg-[#F1F2F6] hover:text-[#0B0332] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-xs text-[#5C6170]">
                  Tap the eye icon to view your passphrase and verify it is typed correctly.
                </p>
              </div>

              <button
                type="submit"
                disabled={authSubmitting}
                className="min-h-[48px] w-full rounded-lg bg-[#E87732] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#D36522] disabled:opacity-60 cursor-pointer"
              >
                {authSubmitting ? 'Signing In...' : 'Sign In to Dashboard'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // AUTHENTICATED ADMINISTRATOR WORKSPACE
  // ---------------------------------------------------------------------------
  const filteredParticipation = (questionDetail?.participation || []).filter((entry) => {
    if (participationFilter === 'submitted') return entry.hasSubmitted;
    if (participationFilter === 'pending') return !entry.hasSubmitted;
    return true;
  });

  const filteredParticipants = participants.filter((p) => {
    const query = participantSearch.trim().toLowerCase();
    if (!query) return true;
    return (
      p.fullName.toLowerCase().includes(query) || p.phoneNumber.toLowerCase().includes(query)
    );
  });

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8">
      {/* Header Row */}
      <div className="flex flex-col gap-4 border-b border-[#E2E4EC] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold tracking-[0.16em] text-[#E87732] uppercase">
            Administrator Dashboard
          </p>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-[#0B0332] sm:text-4xl">
            Stewardship &amp; Reveals
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              loadDashboard();
              if (selectedQuestionId) loadQuestionDetail(selectedQuestionId);
              if (activeTab === 'participants') loadParticipants();
            }}
            disabled={dashboardLoading || detailLoading}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#D4D7E2] bg-white px-4 py-2 text-sm font-medium text-[#0B0332] transition-colors hover:bg-[#F7F7F9] disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw
              className={`h-4 w-4 ${dashboardLoading || detailLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#E87732] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#D36522] whitespace-nowrap cursor-pointer"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>New Question</span>
          </button>

          <button
            type="button"
            onClick={handleAdminLogout}
            className="min-h-[44px] rounded-lg border border-[#D4D7E2] bg-white px-4 py-2 text-sm font-medium text-[#0B0332] transition-colors hover:bg-[#F7F7F9] whitespace-nowrap cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>

      {/* Summary Metrics Strip */}
      {dashboard && (
        <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-[#E2E4EC] bg-white p-5">
            <p className="text-xs font-medium text-[#5C6170]">Registered Participants</p>
            <p className="mt-2 font-serif text-4xl font-semibold text-[#0B0332] tabular-nums">
              {dashboard.totalParticipants}
            </p>
          </div>
          <div className="rounded-xl bg-[#0B0332] p-5 text-white">
            <p className="text-xs font-medium text-white/75">Active Question Submissions</p>
            <p className="mt-2 font-serif text-4xl font-semibold text-[#FF904A] tabular-nums">
              {dashboard.activeQuestion ? dashboard.activeQuestion.responseCount : 0}
            </p>
            <p className="mt-1 truncate text-xs text-white/75">
              {dashboard.activeQuestion ? dashboard.activeQuestion.title : 'No active question'}
            </p>
          </div>
          <div className="rounded-xl border border-[#E2E4EC] bg-white p-5">
            <p className="text-xs font-medium text-[#5C6170]">Total Questions Managed</p>
            <p className="mt-2 font-serif text-4xl font-semibold text-[#0B0332] tabular-nums">
              {dashboard.questions.length}
            </p>
            <p className="mt-1 text-xs text-[#5C6170]">
              {dashboard.questions.filter((q) => q.isRevealed).length} revealed
            </p>
          </div>
        </div>
      )}

      {/* Workspace Navigation Tabs */}
      <div className="mt-8 flex items-center gap-1 overflow-x-auto rounded-lg bg-[#ECEEF4] p-1 sm:inline-flex">
        {(
          [
            { id: 'questions', label: 'Questions & Responses' },
            { id: 'participants', label: 'Participants' },
            { id: 'settings', label: 'Platform Settings' },
          ] as Array<{ id: AdminTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setActiveTab(tab.id);
              setNotice(null);
            }}
            className={`min-h-[40px] rounded-md px-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'bg-[#0B0332] text-white shadow-xs'
                : 'text-[#5C6170] hover:text-[#0B0332]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Feedback Banners */}
      {dashboardError && (
        <div
          role="alert"
          className="mt-5 rounded-lg border border-[#E5B8B8] bg-[#FDF6F6] px-4 py-3 text-sm text-[#842020]"
        >
          {dashboardError}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="mt-5 rounded-lg border border-[#FFD1B2] bg-[#FFF6F0] px-4 py-3 text-sm text-[#0B0332]"
        >
          {notice}
        </div>
      )}

      {/* TAB 1: QUESTIONS & RESPONSES */}
      {activeTab === 'questions' && (
        <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column: All Questions List */}
          <div className="space-y-3 lg:col-span-5">
            <h2 className="font-serif text-2xl font-semibold text-[#0B0332]">All Questions</h2>

            {dashboardLoading && !dashboard ? (
              <div className="rounded-xl border border-[#E2E4EC] bg-white p-6">
                <div className="h-5 w-2/3 animate-pulse rounded bg-[#ECEEF4]" />
              </div>
            ) : !dashboard || dashboard.questions.length === 0 ? (
              <div className="rounded-xl border border-[#E2E4EC] bg-white p-6 text-sm text-[#5C6170]">
                No questions created yet. Select “New Question” to prepare your first exercise.
              </div>
            ) : (
              dashboard.questions.map((q) => {
                const isSelected = selectedQuestionId === q.id;
                return (
                  <div
                    key={q.id}
                    className={`rounded-xl border bg-white p-5 transition-colors ${
                      isSelected
                        ? 'border-[#0B0332] ring-1 ring-[#0B0332]/10'
                        : 'border-[#E2E4EC] hover:border-[#C7CAD6]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedQuestionId(q.id)}
                      className="w-full text-left cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[#5C6170]">
                        <span
                          className={
                            q.status === 'active'
                              ? 'text-[#E87732] font-semibold'
                              : 'text-[#5C6170]'
                          }
                        >
                          {q.status.charAt(0).toUpperCase() + q.status.slice(1)}
                        </span>
                        <span className="text-[#C7CAD6]" aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {q.responseCount} {q.responseCount === 1 ? 'response' : 'responses'}
                        </span>
                        <span className="text-[#C7CAD6]" aria-hidden="true">·</span>
                        <span>{q.isRevealed ? 'Revealed' : 'Sealed'}</span>
                      </div>

                      <h3 className="mt-2 font-serif text-xl font-semibold text-[#0B0332]">
                        {q.title}
                      </h3>
                      <p className="mt-2 text-xs text-[#5C6170]">
                        Reveal: {formatLagosDateTime(q.revealAt)}
                      </p>
                    </button>

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#E2E4EC] pt-3.5 text-xs">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(q)}
                        className="min-h-[36px] rounded-md border border-[#D4D7E2] px-3 py-1.5 font-medium text-[#0B0332] hover:bg-[#F7F7F9] cursor-pointer"
                      >
                        {q.status === 'active' ? 'Deactivate' : 'Set Active'}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(q)}
                        className="min-h-[36px] rounded-md border border-[#D4D7E2] px-3 py-1.5 font-medium text-[#0B0332] hover:bg-[#F7F7F9] cursor-pointer"
                      >
                        {q.status === 'draft' ? 'Edit Question' : 'Edit Schedule'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleNamedReveal(q)}
                        className="min-h-[36px] rounded-md border border-[#D4D7E2] px-3 py-1.5 font-medium text-[#5C6170] hover:bg-[#F7F7F9] hover:text-[#0B0332] cursor-pointer"
                      >
                        {q.showParticipantNames ? 'Reveal: Named' : 'Reveal: Anonymous'}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Right Column: Selected Question Detail, Participant Choices & Controls */}
          <div className="lg:col-span-7">
            {detailLoading ? (
              <div className="rounded-xl border border-[#E2E4EC] bg-white p-8">
                <div className="h-4 w-40 animate-pulse rounded bg-[#ECEEF4]" />
                <div className="mt-4 h-8 w-3/4 animate-pulse rounded bg-[#ECEEF4]" />
                <div className="mt-6 h-40 w-full animate-pulse rounded-lg bg-[#F1F2F6]" />
              </div>
            ) : !questionDetail ? (
              <div className="rounded-xl border border-[#E2E4EC] bg-white p-8 text-center text-sm text-[#5C6170]">
                Select a question to view responses, reveal controls, and CSV export.
              </div>
            ) : (
              <div className="space-y-6">
                {/* Question Overview & Unlock/Export Controls */}
                <div className="rounded-xl border border-[#E2E4EC] bg-white p-6">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5C6170]">
                    <span className="font-semibold text-[#E87732] uppercase tracking-[0.12em]">
                      {questionDetail.question.isRevealed ? 'Publicly Revealed' : 'Sealed to Public'}
                    </span>
                    <span className="text-[#C7CAD6]" aria-hidden="true">·</span>
                    <span>Event: {formatLagosDate(questionDetail.question.eventDate)}</span>
                    <span className="text-[#C7CAD6]" aria-hidden="true">·</span>
                    <span>
                      Deadline: {formatLagosDateTime(questionDetail.question.submissionDeadline)}
                    </span>
                  </div>

                  <h2 className="mt-3 font-serif text-2xl font-semibold text-[#0B0332] sm:text-3xl">
                    “{questionDetail.question.title}”
                  </h2>

                  {questionDetail.question.description && (
                    <p className="mt-2 text-sm leading-relaxed text-[#5C6170]">
                      {questionDetail.question.description}
                    </p>
                  )}

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[#E2E4EC] pt-5">
                    <div className="text-sm text-[#5C6170]">
                      <span className="font-semibold text-[#0B0332] tabular-nums">
                        {questionDetail.submittedCount}
                      </span>{' '}
                      of{' '}
                      <span className="font-semibold text-[#0B0332] tabular-nums">
                        {questionDetail.totalParticipants}
                      </span>{' '}
                      registered participants have sealed a response.
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      {!questionDetail.question.isRevealed &&
                        (confirmUnlockId === questionDetail.question.id ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-[#842020]">Unlock publicly now?</span>
                            <button
                              type="button"
                              onClick={() => handleManualUnlock(questionDetail.question.id)}
                              className="min-h-[40px] rounded-lg bg-[#E87732] px-4 text-xs font-semibold text-white hover:bg-[#D36522] cursor-pointer"
                            >
                              Confirm Unlock
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmUnlockId(null)}
                              className="min-h-[40px] rounded-lg border border-[#D4D7E2] px-3 text-xs font-medium text-[#0B0332] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmUnlockId(questionDetail.question.id)}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#FF904A] bg-[#FFF6F0] px-4 py-2 text-xs font-semibold text-[#0B0332] transition-colors hover:bg-[#FFE9DA] cursor-pointer"
                          >
                            <LockOpen className="h-3.5 w-3.5 text-[#E87732]" aria-hidden="true" />
                            <span>Unlock Public Reveal</span>
                          </button>
                        ))}

                      <button
                        type="button"
                        onClick={handleOpenImageModal}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#E87732] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#D36522] cursor-pointer"
                      >
                        <ImageDown className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Save / Print as Image</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleExportCsv(
                            questionDetail.question.id,
                            questionDetail.question.title
                          )
                        }
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0B0332] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#160D4A] cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Export CSV</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Submissions Table: Name, Phone, Choice / Response & Timestamp */}
                <div className="rounded-xl border border-[#E2E4EC] bg-white p-6">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="font-serif text-xl font-semibold text-[#0B0332]">
                        Responses by Participant
                      </h3>
                      <p className="mt-0.5 text-xs text-[#5C6170]">
                        {questionDetail.question.isRevealed
                          ? 'Responses are now publicly visible.'
                          : 'Visible only to signed-in administrators until the reveal time.'}
                      </p>
                    </div>
                    <div className="inline-flex rounded-lg bg-[#ECEEF4] p-1 text-xs">
                      {(
                        [
                          { id: 'all', label: `All (${questionDetail.totalParticipants})` },
                          { id: 'submitted', label: `Submitted (${questionDetail.submittedCount})` },
                          {
                            id: 'pending',
                            label: `Not Yet (${questionDetail.totalParticipants - questionDetail.submittedCount})`,
                          },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setParticipationFilter(f.id)}
                          className={`min-h-[34px] rounded-md px-3 font-medium transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                            participationFilter === f.id
                              ? 'bg-white text-[#0B0332] shadow-xs'
                              : 'text-[#5C6170] hover:text-[#0B0332]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredParticipation.length === 0 ? (
                    <p className="mt-5 text-sm text-[#5C6170]">
                      No participants match this filter yet.
                    </p>
                  ) : (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-[#E2E4EC] text-xs font-medium text-[#5C6170]">
                            <th className="py-2.5 pr-4">Participant</th>
                            <th className="py-2.5 pr-4">Choice / Response</th>
                            <th className="py-2.5 text-right">Submitted</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F2F6]">
                          {filteredParticipation.map((entry) => (
                            <tr key={entry.participantId} className="align-top">
                              <td className="py-3.5 pr-4">
                                <p className="font-medium text-[#0B0332]">{entry.fullName}</p>
                                <p className="mt-0.5 text-xs text-[#5C6170] tabular-nums">
                                  {formatPhoneDisplay(entry.phoneNumber)}
                                </p>
                              </td>
                              <td className="py-3.5 pr-4">
                                {entry.hasSubmitted && entry.responseText ? (
                                  <p className="max-w-md whitespace-pre-wrap break-words font-medium text-[#0B0332]">
                                    {entry.responseText}
                                  </p>
                                ) : (
                                  <span className="text-xs text-[#8C909E]">No response yet</span>
                                )}
                              </td>
                              <td className="py-3.5 text-right text-xs text-[#5C6170] tabular-nums whitespace-nowrap">
                                {entry.hasSubmitted && entry.submittedAt
                                  ? formatLagosDateTime(entry.submittedAt)
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PARTICIPANTS DIRECTORY */}
      {activeTab === 'participants' && (
        <div className="mt-7 rounded-xl border border-[#E2E4EC] bg-white p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-[#0B0332]">
                Registered Participants
              </h2>
              <p className="mt-1 text-xs text-[#5C6170]">
                {participants.length} total registered members
              </p>
            </div>

            <div className="relative w-full sm:w-72">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8C909E]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={participantSearch}
                onChange={(e) => setParticipantSearch(e.target.value)}
                placeholder="Search by name or phone..."
                className="min-h-[44px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 pl-9 pr-3 text-sm text-[#0B0332] focus:border-[#E87732] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {participantsLoading ? (
            <p className="mt-6 text-sm text-[#5C6170]">Loading participants...</p>
          ) : filteredParticipants.length === 0 ? (
            <p className="mt-6 text-sm text-[#5C6170]">
              {participantSearch
                ? 'No participants match your search.'
                : 'No participants have registered yet.'}
            </p>
          ) : (
            <div className="mt-5 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E2E4EC] text-xs font-medium text-[#5C6170]">
                    <th className="py-3 pr-4">Full Name</th>
                    <th className="py-3 pr-4">Phone Number</th>
                    <th className="py-3 pr-4">Registered</th>
                    <th className="py-3 pr-4 text-right">Responses</th>
                    <th className="py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F2F6]">
                  {filteredParticipants.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3.5 pr-4 font-medium text-[#0B0332]">{p.fullName}</td>
                      <td className="py-3.5 pr-4 text-xs text-[#5C6170] tabular-nums">
                        {formatPhoneDisplay(p.phoneNumber)}
                      </td>
                      <td className="py-3.5 pr-4 text-xs text-[#5C6170] tabular-nums">
                        {formatLagosDate(p.createdAt)}
                      </td>
                      <td className="py-3.5 pr-4 text-right text-xs font-semibold text-[#0B0332] tabular-nums">
                        {p.responseCount}
                      </td>
                      <td className="py-3.5 text-right">
                        {confirmDeleteParticipantId === p.id ? (
                          <span className="inline-flex items-center gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => handleDeleteParticipant(p.id)}
                              className="font-semibold text-[#842020] underline cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteParticipantId(null)}
                              className="text-[#5C6170] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            aria-label={`Remove ${p.fullName}`}
                            onClick={() => setConfirmDeleteParticipantId(p.id)}
                            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md text-[#8C909E] transition-colors hover:bg-[#FDF6F6] hover:text-[#842020] cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PLATFORM SETTINGS */}
      {activeTab === 'settings' && (
        <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleSaveSettings}
            className="rounded-xl border border-[#E2E4EC] bg-white p-6"
          >
            <h2 className="font-serif text-2xl font-semibold text-[#0B0332]">Platform Identity</h2>
            <p className="mt-1.5 text-sm text-[#5C6170]">
              Update the platform name displayed across the header, footer, and page title.
            </p>

            <div className="mt-5">
              <label htmlFor="platform-name" className="block text-sm font-medium text-[#0B0332]">
                Platform name
              </label>
              <input
                id="platform-name"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={platformNameInput}
                onChange={(e) => setPlatformNameInput(e.target.value)}
                className="mt-1.5 block min-h-[48px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 px-4 text-base text-[#0B0332] focus:border-[#E87732] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="mt-6 min-h-[44px] rounded-lg bg-[#E87732] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#D36522] disabled:opacity-60 cursor-pointer"
            >
              {savingSettings ? 'Saving...' : 'Save Platform Name'}
            </button>
          </form>

          <div className="rounded-xl border border-[#E2E4EC] bg-white p-6">
            <h2 className="font-serif text-2xl font-semibold text-[#0B0332]">
              Backend &amp; Deployment Setup
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#5C6170]">
              Current environment overview for administrators preparing production deployment.
            </p>

            <dl className="mt-5 space-y-4 border-t border-[#E2E4EC] pt-5 text-sm">
              <div>
                <dt className="text-xs font-medium text-[#5C6170]">Database Persistence</dt>
                <dd className="mt-1 font-medium text-[#0B0332]">
                  {dashboard?.storageMode === 'supabase'
                    ? 'Supabase PostgreSQL (Configured)'
                    : 'Local SQLite Database (Active for preview)'}
                </dd>
                {dashboard?.storageMode !== 'supabase' && (
                  <p className="mt-1 text-xs leading-relaxed text-[#5C6170]">
                    Run <code className="font-mono">supabase/schema.sql</code> in your Supabase SQL
                    Editor and set <code className="font-mono">SUPABASE_URL</code> and{' '}
                    <code className="font-mono">SUPABASE_SERVICE_ROLE_KEY</code> in server
                    secrets to switch to hosted Supabase PostgreSQL with RLS.
                  </p>
                )}
              </div>

              <div>
                <dt className="text-xs font-medium text-[#5C6170]">Default Timezone</dt>
                <dd className="mt-1 font-medium text-[#0B0332]">Africa/Lagos (WAT, UTC+1)</dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {/* CREATE / EDIT QUESTION MODAL */}
      {formOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="question-form-title"
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0B0332]/55 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget && !formSaving) setFormOpen(false);
          }}
        >
          <div className="my-8 w-full max-w-2xl rounded-xl border border-[#E2E4EC] bg-white p-6 shadow-xl sm:p-8">
            <h2
              id="question-form-title"
              className="font-serif text-3xl font-semibold text-[#0B0332]"
            >
              {questionForm.id
                ? questionForm.isDraft
                  ? 'Edit Draft Question'
                  : 'Edit Question Schedule & Settings'
                : 'Create New Question'}
            </h2>
            <p className="mt-1 text-xs text-[#5C6170]">
              All dates and times are configured in Africa/Lagos (WAT).
            </p>

            {formError && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-[#E5B8B8] bg-[#FDF6F6] px-4 py-3 text-sm text-[#842020]"
              >
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveQuestion} className="mt-6 space-y-5">
              <div>
                <label htmlFor="q-title" className="block text-sm font-medium text-[#0B0332]">
                  Question title
                </label>
                <input
                  id="q-title"
                  type="text"
                  required
                  disabled={!questionForm.isDraft}
                  value={questionForm.title}
                  onChange={(e) => setQuestionForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="e.g. Who will become the next President of Nigeria?"
                  className="mt-1.5 block min-h-[48px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 px-4 text-sm text-[#0B0332] focus:border-[#E87732] focus:bg-white focus:outline-none disabled:opacity-60"
                />
                {!questionForm.isDraft && (
                  <p className="mt-1 text-xs text-[#5C6170]">
                    Question wording is locked once live so all participants answer the exact same
                    question.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="q-desc" className="block text-sm font-medium text-[#0B0332]">
                  Description or prayer instructions (optional)
                </label>
                <textarea
                  id="q-desc"
                  rows={3}
                  disabled={!questionForm.isDraft}
                  value={questionForm.description}
                  onChange={(e) => setQuestionForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="Guidance for participants reflecting before submitting..."
                  className="mt-1.5 block w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 p-3.5 text-sm text-[#0B0332] focus:border-[#E87732] focus:bg-white focus:outline-none disabled:opacity-60"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="q-event" className="block text-xs font-medium text-[#0B0332]">
                    Election / Event Date (WAT)
                  </label>
                  <input
                    id="q-event"
                    type="datetime-local"
                    required
                    value={questionForm.eventDate}
                    onChange={(e) => setQuestionForm((f) => ({ ...f, eventDate: e.target.value }))}
                    className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 px-3 text-xs text-[#0B0332] focus:border-[#E87732] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="q-deadline" className="block text-xs font-medium text-[#0B0332]">
                    Submission Deadline (WAT)
                  </label>
                  <input
                    id="q-deadline"
                    type="datetime-local"
                    required
                    value={questionForm.submissionDeadline}
                    onChange={(e) =>
                      setQuestionForm((f) => ({ ...f, submissionDeadline: e.target.value }))
                    }
                    className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 px-3 text-xs text-[#0B0332] focus:border-[#E87732] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="q-reveal" className="block text-xs font-medium text-[#0B0332]">
                    Reveal Date &amp; Time (WAT)
                  </label>
                  <input
                    id="q-reveal"
                    type="datetime-local"
                    required
                    value={questionForm.revealAt}
                    onChange={(e) => setQuestionForm((f) => ({ ...f, revealAt: e.target.value }))}
                    className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-[#D4D7E2] bg-[#F7F7F9]/70 px-3 text-xs text-[#0B0332] focus:border-[#E87732] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="q-status" className="block text-sm font-medium text-[#0B0332]">
                    Status
                  </label>
                  <select
                    id="q-status"
                    value={questionForm.status}
                    onChange={(e) =>
                      setQuestionForm((f) => ({
                        ...f,
                        status: e.target.value as QuestionStatus,
                      }))
                    }
                    className="mt-1.5 block min-h-[44px] w-full rounded-lg border border-[#D4D7E2] bg-white px-3 text-sm text-[#0B0332] focus:border-[#E87732] focus:outline-none"
                  >
                    <option value="draft">Draft (Not visible to participants)</option>
                    <option value="active">Active (Open for submissions)</option>
                    <option value="closed">Closed (No new submissions)</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>

                <div className="flex items-end">
                  <label className="flex min-h-[44px] w-full cursor-pointer items-center gap-3 rounded-lg border border-[#E2E4EC] bg-[#F7F7F9] px-4 py-2 text-sm text-[#0B0332]">
                    <input
                      type="checkbox"
                      checked={questionForm.showParticipantNames}
                      onChange={(e) =>
                        setQuestionForm((f) => ({
                          ...f,
                          showParticipantNames: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-[#E87732]"
                    />
                    <span>Show participant names on Reveal</span>
                  </label>
                </div>
              </div>

              <div className="flex flex-col-reverse gap-3 border-t border-[#E2E4EC] pt-5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={formSaving}
                  onClick={() => setFormOpen(false)}
                  className="min-h-[44px] rounded-lg border border-[#D4D7E2] bg-white px-5 py-2 text-sm font-medium text-[#0B0332] hover:bg-[#F7F7F9] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSaving}
                  className="min-h-[44px] rounded-lg bg-[#E87732] px-6 py-2 text-sm font-semibold text-white hover:bg-[#D36522] disabled:opacity-60 cursor-pointer"
                >
                  {formSaving ? 'Saving...' : questionForm.id ? 'Save Changes' : 'Create Question'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* PRINT / SAVE AS IMAGE MODAL FOR GROUP SHARING */}
      {imageModalOpen && questionDetail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-image-title"
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0B0332]/60 p-4 backdrop-blur-[2px] print:static print:bg-white print:p-0"
          onClick={(e) => {
            if (e.target === e.currentTarget) setImageModalOpen(false);
          }}
        >
          <div className="my-6 flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[#E2E4EC] bg-white shadow-2xl print:max-h-none print:border-0 print:shadow-none">
            <div className="flex items-center justify-between gap-4 border-b border-[#E2E4EC] px-6 py-4 print:hidden">
              <div>
                <h2
                  id="share-image-title"
                  className="font-serif text-2xl font-semibold text-[#0B0332]"
                >
                  Share Responses as Image
                </h2>
                <p className="text-xs text-[#5C6170]">
                  Download this high-resolution PNG to share directly in WhatsApp or print.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close image preview"
                onClick={() => setImageModalOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-lg text-[#5C6170] hover:bg-[#F1F2F6] hover:text-[#0B0332] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E4EC] bg-[#F7F7F9] px-6 py-3 print:hidden">
              <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-[#0B0332]">
                <input
                  type="checkbox"
                  checked={includePhonesInImage}
                  onChange={(e) => handleTogglePhonesInImage(e.target.checked)}
                  className="h-4 w-4 accent-[#E87732]"
                />
                <span>Include phone numbers on image</span>
              </label>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={handlePrintImage}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#D4D7E2] bg-white px-4 py-2 text-xs font-semibold text-[#0B0332] hover:bg-[#F1F2F6] cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadImage}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#E87732] px-5 py-2 text-xs font-semibold text-white hover:bg-[#D36522] cursor-pointer"
                >
                  <ImageDown className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download Image (PNG)</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-[#ECEEF4] p-4 sm:p-6 print:overflow-visible print:bg-white print:p-0">
              {generatedImageUrl ? (
                <img
                  src={generatedImageUrl}
                  alt="Formatted summary of all submitted responses ready to share"
                  className="mx-auto w-full max-w-2xl rounded-lg border border-[#D4D7E2] bg-white shadow-sm print:max-w-none print:border-0 print:shadow-none"
                />
              ) : (
                <p className="py-12 text-center text-sm text-[#5C6170]">Generating image...</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
