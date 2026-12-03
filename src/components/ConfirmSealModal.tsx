import { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';

interface ConfirmSealModalProps {
  open: boolean;
  responsePreview: string;
  isSubmitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmSealModal({
  open,
  responsePreview,
  isSubmitting,
  onCancel,
  onConfirm,
}: ConfirmSealModalProps) {
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    cancelBtnRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, isSubmitting, onCancel]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0332]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="seal-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) {
              onCancel();
            }
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-lg rounded-xl border border-[#E2E4EC] bg-white p-6 shadow-xl sm:p-8"
          >
            <p className="text-xs font-medium tracking-[0.16em] text-[#E87732] uppercase">
              Final Confirmation
            </p>
            <h2
              id="seal-modal-title"
              className="mt-2 font-serif text-2xl font-medium text-[#0B0332] sm:text-3xl"
            >
              Seal your response
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#5C6170] sm:text-base">
              Are you sure you want to seal this response? You will not be able to edit it after
              submission.
            </p>

            <div className="mt-5 rounded-lg border border-[#E2E4EC] bg-[#F7F7F9] px-4 py-3.5">
              <p className="text-xs font-medium text-[#5C6170]">Your recorded response</p>
              <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#0B0332] sm:text-base">
                {responsePreview}
              </p>
            </div>

            <div className="mt-7 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button
                ref={cancelBtnRef}
                type="button"
                disabled={isSubmitting}
                onClick={onCancel}
                className="min-h-[44px] rounded-lg border border-[#D4D7E2] bg-white px-5 py-2.5 text-sm font-medium text-[#0B0332] transition-colors hover:bg-[#F7F7F9] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Go Back
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={onConfirm}
                className="min-h-[44px] rounded-lg bg-[#E87732] px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#D36522] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isSubmitting ? 'Sealing...' : 'Seal My Response'}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
