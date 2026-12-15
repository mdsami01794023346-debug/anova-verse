import React from 'react';
import { cn } from '../lib/utils';

export const LOADER_BG_IMAGE = '/assets/aistudio/IMG_1365_7407b32a.jpeg';
export const LOADER_SPINNER_GIF = '/assets/aistudio/IMG_1364_eec648a1.gif';

interface RealLoaderOverlayProps {
  fullScreen?: boolean;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'overlay' | 'inline' | 'card';
  className?: string;
  testId?: string;
  backgroundSrc?: string;
  spinnerSrc?: string;
  interactive?: boolean;
}

const SIZE_CLASSES: Record<'sm' | 'md' | 'lg', { gif: string; aura: string }> = {
  sm: {
    gif: 'w-12 sm:w-14',
    aura: 'w-20 h-20',
  },
  md: {
    gif: 'w-16 sm:w-20',
    aura: 'w-28 h-28',
  },
  lg: {
    gif: 'w-24 sm:w-28 md:w-32',
    aura: 'w-40 h-40 sm:w-48 sm:h-48',
  },
};

/**
 * Real loading & buffering overlay.
 * - `overlay` (default): full-screen or video player overlay with faint blurred anime background + dark scrim + blended Pikachu GIF.
 * - `inline`: transparent, borderless centered Pikachu loader that floats directly over the page's own background with no dark card box.
 * - `card`: subtle poster-slot loader for thumbnail loading states.
 */
export function RealLoaderOverlay({
  fullScreen = false,
  size = 'lg',
  variant = 'overlay',
  className,
  testId = 'real-loader-overlay',
  backgroundSrc = LOADER_BG_IMAGE,
  spinnerSrc = LOADER_SPINNER_GIF,
  interactive = false,
}: RealLoaderOverlayProps) {
  const sizeCfg = SIZE_CLASSES[size];

  if (variant === 'inline') {
    return (
      <div
        data-testid={testId}
        role="status"
        aria-live="polite"
        aria-label="Loading"
        className={cn(
          'relative w-full flex items-center justify-center py-8 select-none',
          interactive ? 'pointer-events-auto' : 'pointer-events-none',
          className
        )}
      >
        {/* Soft golden radial ambient glow behind Pikachu (zero card/box, smooth feathering) */}
        <div
          aria-hidden="true"
          className={cn(
            'absolute rounded-full pointer-events-none',
            sizeCfg.aura
          )}
          style={{
            background:
              'radial-gradient(circle, rgba(250,204,21,0.20) 0%, rgba(250,204,21,0.06) 45%, rgba(250,204,21,0) 72%)',
          }}
        />

        {/* Centered running Pikachu animation blended directly onto page surface */}
        <img
          src={spinnerSrc}
          alt="Loading..."
          decoding="async"
          className={cn(
            'relative z-10 h-auto object-contain mix-blend-screen pointer-events-none select-none drop-shadow-[0_6px_18px_rgba(250,204,21,0.22)]',
            sizeCfg.gif
          )}
        />
      </div>
    );
  }

  return (
    <div
      data-testid={testId}
      role="status"
      aria-live="polite"
      aria-label="Loading"
      className={cn(
        fullScreen ? 'fixed inset-0 z-[9998]' : 'absolute inset-0 z-40',
        'flex items-center justify-center overflow-hidden select-none',
        variant === 'card' ? 'bg-[#070c18]/75' : 'bg-[#050812]/88',
        interactive ? 'pointer-events-auto' : 'pointer-events-none',
        className
      )}
    >
      {variant === 'overlay' && (
        <>
          {/* Subtle dimly blurred background image */}
          <img
            src={backgroundSrc}
            alt=""
            aria-hidden="true"
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover object-center opacity-[0.18] blur-[4px] scale-105 pointer-events-none select-none"
          />

          {/* Soft cinematic dark vignette so centered animation pops cleanly */}
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-gradient-to-b from-[#03060f]/60 via-[#050812]/70 to-[#03060f]/85 pointer-events-none"
          />
        </>
      )}

      {/* Soft golden radial ambient glow behind Pikachu (no box, smooth feathering) */}
      <div
        aria-hidden="true"
        className={cn(
          'absolute rounded-full pointer-events-none',
          sizeCfg.aura
        )}
        style={{
          background:
            'radial-gradient(circle, rgba(250,204,21,0.22) 0%, rgba(250,204,21,0.07) 45%, rgba(250,204,21,0) 72%)',
        }}
      />

      {/* Centered running loader animation blended smoothly without any harsh box */}
      <img
        src={spinnerSrc}
        alt="Loading..."
        decoding="async"
        className={cn(
          'relative z-10 h-auto object-contain mix-blend-screen pointer-events-none select-none drop-shadow-[0_6px_18px_rgba(250,204,21,0.25)]',
          sizeCfg.gif
        )}
      />
    </div>
  );
}
