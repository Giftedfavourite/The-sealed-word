import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Calendar, MapPin } from 'lucide-react';
import { formatLagosDate, formatLagosDateTime } from '../shared/format';

interface CountdownTimerProps {
  targetIso: string;
  eventDateIso?: string;
  title?: string;
  serverTimeIso?: string;
  label?: string;
  onComplete?: () => void;
  onActionClick?: () => void;
  actionLabel?: string;
  variant?: 'hero' | 'standard';
}

interface TimeRemaining {
  totalMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
}

function computeRemaining(targetMs: number, offsetMs: number): TimeRemaining {
  const correctedNow = Date.now() + offsetMs;
  const totalMs = Math.max(0, targetMs - correctedNow);
  const totalSeconds = Math.floor(totalMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { totalMs, days, hours, minutes, seconds };
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function CountdownTimer({
  targetIso,
  eventDateIso,
  title = 'Nigeria Presidential Election',
  serverTimeIso,
  label = 'Appointed Reveal',
  onComplete,
  onActionClick,
  actionLabel = 'Seal Your Response',
  variant = 'hero',
}: CountdownTimerProps) {
  const targetMs = new Date(targetIso).getTime();
  const offsetRef = useRef<number>(
    serverTimeIso ? new Date(serverTimeIso).getTime() - Date.now() : 0
  );
  const completedRef = useRef<boolean>(false);

  useEffect(() => {
    if (serverTimeIso) {
      const serverMs = new Date(serverTimeIso).getTime();
      if (!Number.isNaN(serverMs)) {
        offsetRef.current = serverMs - Date.now();
      }
    }
  }, [serverTimeIso]);

  useEffect(() => {
    completedRef.current = false;
  }, [targetIso]);

  const [remaining, setRemaining] = useState<TimeRemaining>(() =>
    Number.isNaN(targetMs)
      ? { totalMs: 0, days: 0, hours: 0, minutes: 0, seconds: 0 }
      : computeRemaining(targetMs, offsetRef.current)
  );

  useEffect(() => {
    if (Number.isNaN(targetMs)) return;

    const tick = () => {
      const next = computeRemaining(targetMs, offsetRef.current);
      setRemaining(next);
      if (next.totalMs === 0 && !completedRef.current) {
        completedRef.current = true;
        onComplete?.();
      }
    };

    tick();
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [targetMs, onComplete]);

  const isZero = remaining.totalMs <= 0;

  const segments = [
    { value: String(remaining.days), unit: 'DAYS' },
    { value: pad(remaining.hours), unit: 'HRS' },
    { value: pad(remaining.minutes), unit: 'MINS' },
    { value: pad(remaining.seconds), unit: 'SECS' },
  ];

  return (
    <div
      className={`relative rounded-xl border border-white/15 bg-[#0B0332]/75 text-white backdrop-blur-md shadow-xl ${
        variant === 'hero' ? 'p-6 sm:p-7' : 'p-6 sm:p-8'
      }`}
      aria-live="off"
    >
      {/* Top-Right Warm Orange Accent Button matching reference card */}
      {onActionClick && (
        <button
          type="button"
          onClick={onActionClick}
          aria-label={actionLabel}
          className="absolute right-0 top-0 flex h-12 w-12 items-center justify-center rounded-tr-xl rounded-bl-lg bg-[#E87732] text-white transition-colors hover:bg-[#D36522] cursor-pointer"
        >
          <ArrowUpRight className="h-5 w-5" aria-hidden="true" />
        </button>
      )}

      <p className="pr-12 text-[11px] font-semibold tracking-[0.18em] text-[#FF904A] uppercase">
        {label}
      </p>
      <h2 className="mt-1.5 pr-12 font-serif text-2xl font-semibold text-white">
        {title}
      </h2>

      {/* Embedded Dark Countdown Grid with Hairline Separators */}
      <div className="mt-5 rounded-lg border border-white/10 bg-[#06021E]/75 px-3 py-4 sm:px-4 sm:py-5">
        {isZero ? (
          <div className="py-2 text-center">
            <p className="font-serif text-xl font-medium text-[#FF904A]">
              The appointed time has arrived
            </p>
            <p className="mt-1 text-xs text-white/75">Unlocking sealed responses...</p>
          </div>
        ) : (
          <div className="grid grid-cols-4 divide-x divide-white/12 text-center">
            {segments.map((seg) => (
              <div key={seg.unit} className="px-1.5 sm:px-2">
                <p className="font-serif text-2xl font-bold leading-none text-[#FF904A] tabular-nums sm:text-3xl">
                  {seg.value}
                </p>
                <p className="mt-2 text-[10px] font-medium tracking-[0.14em] text-white/70">
                  {seg.unit}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Event & Location Details */}
      <div className="mt-5 space-y-2.5 text-xs text-white/85">
        {eventDateIso && (
          <div className="flex items-start gap-2.5">
            <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF904A]" aria-hidden="true" />
            <span>
              Election: <strong className="font-medium text-white">{formatLagosDate(eventDateIso)}</strong>
              <span className="mx-1.5 text-white/35">·</span>
              Reveal: <strong className="font-medium text-white">{formatLagosDateTime(targetIso)}</strong>
            </span>
          </div>
        )}
        <div className="flex items-start gap-2.5">
          <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FF904A]" aria-hidden="true" />
          <span>Federal Republic of Nigeria · Africa/Lagos Time (WAT)</span>
        </div>
      </div>

      {onActionClick && (
        <div className="mt-5 pt-1">
          <button
            type="button"
            onClick={onActionClick}
            className="border-b border-white/40 pb-1 text-[11px] font-semibold tracking-[0.16em] uppercase text-white transition-colors hover:border-[#FF904A] hover:text-[#FF904A] cursor-pointer"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}
