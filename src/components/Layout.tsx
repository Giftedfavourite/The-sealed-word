import type { ReactNode } from 'react';

export type AppRoute = 'home' | 'admin';

interface LayoutProps {
  platformName: string;
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  children: ReactNode;
}

export function Layout({
  platformName,
  currentRoute,
  onNavigate,
  children,
}: LayoutProps) {
  const scrollToElement = (elementId: string) => {
    if (currentRoute !== 'home') {
      onNavigate('home');
      window.setTimeout(() => {
        document.getElementById(elementId)?.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    } else {
      document.getElementById(elementId)?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F7F9] text-[#0B0332]">
      {/* Deep Navy Editorial Top Navigation Bar (Strict 3-Zone Contract) */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B0332]/95 text-white backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:h-[72px] sm:px-6 lg:px-8">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="font-serif text-xl font-semibold tracking-tight text-white transition-opacity hover:opacity-85 sm:text-2xl whitespace-nowrap shrink-0 cursor-pointer"
          >
            {platformName}
          </button>

          {/* Zone 2: Clean Single-Line Nav Links */}
          <nav
            aria-label="Primary"
            className="hidden sm:flex items-center gap-7 text-xs font-medium tracking-[0.14em] uppercase text-white/75"
          >
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className={`min-h-[40px] py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                currentRoute === 'home' ? 'text-[#FF904A]' : 'hover:text-white'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => scrollToElement('respond-section')}
              className="min-h-[40px] py-1 transition-colors hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              Record Response
            </button>
          </nav>

          {/* Zone 3: Single Primary Warm Orange Action */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() =>
                currentRoute === 'admin'
                  ? onNavigate('home')
                  : scrollToElement('respond-section')
              }
              className="inline-flex min-h-[40px] items-center justify-center rounded-md bg-[#E87732] px-4 py-2 text-xs font-semibold tracking-[0.12em] uppercase text-white transition-colors hover:bg-[#D36522] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {currentRoute === 'admin' ? 'Main Page' : 'Record Response'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      {/* Clean Footer */}
      <footer className="border-t border-[#E2E4EC] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-xs text-[#5C6170] sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="flex items-center gap-2">
            <span className="font-serif text-base font-semibold text-[#0B0332]">
              {platformName}
            </span>
            <span className="text-[#C7CAD6]" aria-hidden="true">·</span>
            <span>Receive. Record. Wait.</span>
          </div>
          <span>All responses remain private until the appointed reveal time.</span>
        </div>
      </footer>
    </div>
  );
}
