export const DEFAULT_TIMEZONE = 'Africa/Lagos';

/**
 * Normalizes Nigerian local numbers (e.g. 0803 123 4567 -> +2348031234567)
 * as well as international E.164 phone numbers (+[country][number]).
 * Returns null if the input is not a valid phone number.
 */
export function normalizePhoneNumber(rawInput: string): string | null {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Allow digits, spaces, hyphens, parentheses, and a single leading +
  if (!/^\+?[\d\s\-()]+$/.test(trimmed)) {
    return null;
  }

  const hasLeadingPlus = trimmed.startsWith('+');
  const digitsOnly = trimmed.replace(/\D/g, '');

  if (hasLeadingPlus) {
    // International E.164: 8 to 15 digits after +
    if (digitsOnly.length < 8 || digitsOnly.length > 15) {
      return null;
    }
    return `+${digitsOnly}`;
  }

  // Nigerian 11-digit local format starting with 0 (e.g. 0803..., 070..., 090..., 081..., 091...)
  if (digitsOnly.length === 11 && digitsOnly.startsWith('0')) {
    return `+234${digitsOnly.slice(1)}`;
  }

  // Nigerian 10-digit local format without leading 0 (e.g. 8031234567)
  if (digitsOnly.length === 10 && /^[789]/.test(digitsOnly)) {
    return `+234${digitsOnly}`;
  }

  // Nigerian number with country code 234 without + (e.g. 2348031234567)
  if (digitsOnly.length === 13 && digitsOnly.startsWith('234')) {
    return `+${digitsOnly}`;
  }

  // Generic international number without + (10 to 15 digits)
  if (digitsOnly.length >= 10 && digitsOnly.length <= 15) {
    return `+${digitsOnly}`;
  }

  return null;
}

export function formatPhoneDisplay(e164: string): string {
  if (e164.startsWith('+234') && e164.length === 14) {
    return `+234 ${e164.slice(4, 7)} ${e164.slice(7, 10)} ${e164.slice(10)}`;
  }
  return e164;
}

export function formatLagosDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-NG', {
    timeZone: DEFAULT_TIMEZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

export function formatLagosDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  const formatted = new Intl.DateTimeFormat('en-NG', {
    timeZone: DEFAULT_TIMEZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
  return `${formatted} WAT`;
}

/**
 * Converts an ISO UTC timestamp into a `YYYY-MM-DDTHH:mm` string in Africa/Lagos (UTC+1)
 * for `<input type="datetime-local" />` controls in the Admin Dashboard.
 */
export function toLagosDateTimeInput(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  // Africa/Lagos is permanently UTC+1 (no DST)
  const lagosMs = date.getTime() + 60 * 60 * 1000;
  const lagos = new Date(lagosMs);
  const yyyy = lagos.getUTCFullYear();
  const mm = String(lagos.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(lagos.getUTCDate()).padStart(2, '0');
  const hh = String(lagos.getUTCHours()).padStart(2, '0');
  const min = String(lagos.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

/**
 * Converts a `YYYY-MM-DDTHH:mm` string interpreted in Africa/Lagos (UTC+1)
 * into a standard UTC ISO string for database persistence.
 */
export function fromLagosDateTimeInput(localInput: string): string | null {
  if (!localInput || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(localInput)) {
    return null;
  }
  const normalized = localInput.length === 16 ? `${localInput}:00+01:00` : `${localInput}+01:00`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}
