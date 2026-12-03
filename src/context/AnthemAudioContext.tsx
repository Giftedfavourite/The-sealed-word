import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';

const ANTHEM_AUDIO_SRC = '/assets/audio/nigeria_we_hail_thee.mp3';

interface AnthemAudioContextValue {
  stopAnthem: () => void;
}

const AnthemAudioContext = createContext<AnthemAudioContextValue | null>(null);

export function AnthemAudioProvider({
  disabled = false,
  children,
}: {
  disabled?: boolean;
  children: ReactNode;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stoppedRef = useRef(false);
  const fadeIntervalRef = useRef<number | null>(null);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (disabled) {
      if (!audio.paused) {
        audio.pause();
      }
      return;
    }

    const cleanupListeners = () => {
      window.removeEventListener('pointerdown', handleFirstGesture, true);
      window.removeEventListener('touchstart', handleFirstGesture, true);
      window.removeEventListener('click', handleFirstGesture, true);
      window.removeEventListener('keydown', handleFirstGesture, true);
    };

    const handleFirstGesture = () => {
      if (stoppedRef.current || disabled) {
        cleanupListeners();
        return;
      }
      if (!audio.paused) {
        cleanupListeners();
        return;
      }
      audio.volume = 0.65;
      audio
        .play()
        .then(() => {
          cleanupListeners();
        })
        .catch(() => {
          // Wait for next user gesture if this event did not unlock browser audio
        });
    };

    if (!stoppedRef.current) {
      audio.volume = 0.65;
      audio
        .play()
        .then(() => {
          cleanupListeners();
        })
        .catch(() => {
          // Browser blocked initial unmuted autoplay; unlock invisibly on first gesture
          window.addEventListener('pointerdown', handleFirstGesture, true);
          window.addEventListener('touchstart', handleFirstGesture, true);
          window.addEventListener('click', handleFirstGesture, true);
          window.addEventListener('keydown', handleFirstGesture, true);
        });
    }

    return () => {
      cleanupListeners();
      if (fadeIntervalRef.current !== null) {
        window.clearInterval(fadeIntervalRef.current);
      }
    };
  }, [disabled]);

  const stopAnthem = useCallback(() => {
    stoppedRef.current = true;
    const audio = audioRef.current;
    if (!audio || audio.paused) return;

    if (fadeIntervalRef.current !== null) {
      window.clearInterval(fadeIntervalRef.current);
    }

    // Gentle fade-out once the participant finishes registering/submitting
    fadeIntervalRef.current = window.setInterval(() => {
      if (!audio) return;
      const nextVol = Math.max(0, audio.volume - 0.08);
      audio.volume = nextVol;
      if (nextVol <= 0.01) {
        if (fadeIntervalRef.current !== null) {
          window.clearInterval(fadeIntervalRef.current);
          fadeIntervalRef.current = null;
        }
        audio.pause();
        audio.currentTime = 0;
      }
    }, 60);
  }, []);

  return (
    <AnthemAudioContext.Provider value={{ stopAnthem }}>
      <audio
        ref={audioRef}
        src={ANTHEM_AUDIO_SRC}
        autoPlay
        loop
        preload="auto"
        playsInline
        aria-hidden="true"
        className="hidden"
      />
      {children}
    </AnthemAudioContext.Provider>
  );
}

export function useAnthemAudio() {
  const ctx = useContext(AnthemAudioContext);
  if (!ctx) {
    throw new Error('useAnthemAudio must be used within an AnthemAudioProvider');
  }
  return ctx;
}
