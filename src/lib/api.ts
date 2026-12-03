import type {
  ActiveQuestionPayload,
  AdminAuthStatus,
  AdminDashboardPayload,
  AdminParticipantRow,
  AdminQuestionDetail,
  Participant,
  PlatformConfig,
  PublicQuestion,
  QuestionStatus,
  RequestOtpResponse,
  RevealedQuestionSummary,
  RevealPayload,
  VerifyOtpResponse,
} from '../shared/types';

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: any;

  constructor(message: string, status: number, code?: string, data?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function requestJson<T>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
    acceptLocked?: boolean;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the server. Please check your internet connection and try again.',
      0,
      'NETWORK_ERROR'
    );
  }

  let data: any = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (options.acceptLocked && response.status === 403 && data?.locked === true) {
    return data as T;
  }

  if (!response.ok) {
    throw new ApiError(
      data?.error || 'Something went wrong. Please try again.',
      response.status,
      data?.code,
      data
    );
  }

  return data as T;
}

export const api = {
  getConfig(): Promise<PlatformConfig> {
    return requestJson<PlatformConfig>('/api/config');
  },

  requestOtp(payload: {
    mode: 'register' | 'login';
    phoneNumber: string;
    fullName?: string;
  }): Promise<RequestOtpResponse> {
    return requestJson<RequestOtpResponse>('/api/auth/request-otp', {
      method: 'POST',
      body: payload,
    });
  },

  verifyOtp(payload: { challengeId: string; code: string }): Promise<VerifyOtpResponse> {
    return requestJson<VerifyOtpResponse>('/api/auth/verify-otp', {
      method: 'POST',
      body: payload,
    });
  },

  getMe(token: string): Promise<{ participant: Participant }> {
    return requestJson<{ participant: Participant }>('/api/auth/me', { token });
  },

  logoutParticipant(token: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST', token });
  },

  getActiveQuestion(token?: string | null): Promise<ActiveQuestionPayload> {
    return requestJson<ActiveQuestionPayload>('/api/questions/active', { token });
  },

  getRevealedQuestions(): Promise<{ questions: RevealedQuestionSummary[]; serverTime: string }> {
    return requestJson('/api/questions/revealed');
  },

  sealResponse(
    questionId: string,
    payload: { fullName: string; phoneNumber: string; responseText: string }
  ): Promise<{ questionId: string; participantName: string; submittedAt: string }> {
    return requestJson(`/api/questions/${encodeURIComponent(questionId)}/seal`, {
      method: 'POST',
      body: payload,
    });
  },

  submitResponse(
    questionId: string,
    responseText: string,
    token: string
  ): Promise<{ questionId: string; submittedAt: string }> {
    return requestJson(`/api/questions/${encodeURIComponent(questionId)}/responses`, {
      method: 'POST',
      body: { responseText },
      token,
    });
  },

  getReveal(questionId: string): Promise<RevealPayload> {
    return requestJson<RevealPayload>(
      `/api/questions/${encodeURIComponent(questionId)}/reveal`,
      { acceptLocked: true }
    );
  },

  // Administrator endpoints
  getAdminAuthStatus(adminToken?: string | null): Promise<AdminAuthStatus> {
    return requestJson<AdminAuthStatus>('/api/admin/auth-status', { token: adminToken });
  },

  bootstrapAdmin(password: string): Promise<{ token: string }> {
    return requestJson<{ token: string }>('/api/admin/bootstrap', {
      method: 'POST',
      body: { password },
    });
  },

  loginAdmin(password: string): Promise<{ token: string }> {
    return requestJson<{ token: string }>('/api/admin/login', {
      method: 'POST',
      body: { password },
    });
  },

  logoutAdmin(adminToken: string): Promise<{ ok: boolean }> {
    return requestJson<{ ok: boolean }>('/api/admin/logout', {
      method: 'POST',
      token: adminToken,
    });
  },

  getAdminDashboard(adminToken: string): Promise<AdminDashboardPayload> {
    return requestJson<AdminDashboardPayload>('/api/admin/dashboard', { token: adminToken });
  },

  getAdminQuestionDetail(questionId: string, adminToken: string): Promise<AdminQuestionDetail> {
    return requestJson<AdminQuestionDetail>(
      `/api/admin/questions/${encodeURIComponent(questionId)}`,
      { token: adminToken }
    );
  },

  createQuestion(
    payload: {
      title: string;
      description: string;
      eventDate: string;
      submissionDeadline: string;
      revealAt: string;
      status: QuestionStatus;
      showParticipantNames: boolean;
    },
    adminToken: string
  ): Promise<{ question: PublicQuestion }> {
    return requestJson('/api/admin/questions', {
      method: 'POST',
      body: payload,
      token: adminToken,
    });
  },

  updateQuestion(
    questionId: string,
    payload: Partial<{
      title: string;
      description: string;
      eventDate: string;
      submissionDeadline: string;
      revealAt: string;
      status: QuestionStatus;
      showParticipantNames: boolean;
      isManuallyUnlocked: boolean;
    }>,
    adminToken: string
  ): Promise<{ question: PublicQuestion }> {
    return requestJson(`/api/admin/questions/${encodeURIComponent(questionId)}`, {
      method: 'PATCH',
      body: payload,
      token: adminToken,
    });
  },

  getAdminParticipants(adminToken: string): Promise<{ participants: AdminParticipantRow[] }> {
    return requestJson('/api/admin/participants', { token: adminToken });
  },

  deleteParticipant(participantId: string, adminToken: string): Promise<{ ok: boolean }> {
    return requestJson(`/api/admin/participants/${encodeURIComponent(participantId)}`, {
      method: 'DELETE',
      token: adminToken,
    });
  },

  updateSettings(
    payload: { platformName: string },
    adminToken: string
  ): Promise<{ platformName: string }> {
    return requestJson('/api/admin/settings', {
      method: 'PATCH',
      body: payload,
      token: adminToken,
    });
  },

  async downloadCsv(questionId: string, adminToken: string, fallbackName: string): Promise<void> {
    let response: Response;
    try {
      response = await fetch(
        `/api/admin/questions/${encodeURIComponent(questionId)}/export-csv`,
        {
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      );
    } catch {
      throw new ApiError('Unable to reach the server to export CSV.', 0, 'NETWORK_ERROR');
    }

    if (!response.ok) {
      let message = 'Unable to export responses right now.';
      try {
        const data = await response.json();
        if (data?.error) message = data.error;
      } catch {
        // ignore JSON parse failure
      }
      throw new ApiError(message, response.status);
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${fallbackName}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};
