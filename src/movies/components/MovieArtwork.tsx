import React, { useState } from 'react';
import type { MovieArtworkTheme } from '../types';

interface MovieArtworkProps {
  src?: string;
  alt: string;
  title: string;
  subtitle?: string;
  theme: MovieArtworkTheme;
  variant?: 'poster' | 'backdrop';
  className?: string;
  imgClassName?: string;
  showTitleInFallback?: boolean;
}

function MotifSvg({ motif, accent }: { motif: MovieArtworkTheme['motif']; accent: string }) {
  switch (motif) {
    case 'horizon':
      return (
        <svg viewBox="0 0 400 500" className="w-full h-full opacity-55" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs>
            <radialGradient id="sunGlow" cx="65%" cy="32%" r="45%">
              <stop offset="0%" stopColor={accent} stopOpacity="0.65" />
              <stop offset="100%" stopColor={accent} stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect width="400" height="500" fill="url(#sunGlow)" />
          <circle cx="268" cy="148" r="46" fill="none" stroke={accent} strokeOpacity="0.45" strokeWidth="1.5" />
          <circle cx="315" cy="112" r="14" fill={accent} fillOpacity="0.22" />
          <path d="M0 365 L120 310 L235 352 L340 295 L400 330 L400 500 L0 500 Z" fill="#030712" fillOpacity="0.82" />
          <path d="M0 405 L165 372 L290 418 L400 385 L400 500 L0 500 Z" fill="#02050d" fillOpacity="0.94" />
        </svg>
      );
    case 'ocean':
      return (
        <svg viewBox="0 0 400 500" className="w-full h-full opacity-55" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <path d="M190 0 L280 420 L110 420 Z" fill={accent} fillOpacity="0.16" />
          <ellipse cx="200" cy="255" rx="92" ry="22" fill="#020617" fillOpacity="0.85" stroke={accent} strokeOpacity="0.35" />
          <path d="M0 320 Q100 298 200 320 T400 320 L400 500 L0 500 Z" fill="#020612" fillOpacity="0.72" />
          <circle cx="145" cy="210" r="3" fill={accent} fillOpacity="0.5" />
          <circle cx="242" cy="192" r="2" fill="#ffffff" fillOpacity="0.4" />
        </svg>
      );
    case 'citadel':
      return (
        <svg viewBox="0 0 400 500" className="w-full h-full opacity-55" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <path d="M40 120 Q200 40 360 135" fill="none" stroke={accent} strokeOpacity="0.4" strokeWidth="18" />
          <polygon points="165,360 185,155 200,118 215,155 235,360" fill="#030712" fillOpacity="0.9" />
          <polygon points="120,380 142,220 165,240 165,380" fill="#050b1a" fillOpacity="0.88" />
          <polygon points="235,380 235,235 262,212 282,380" fill="#050b1a" fillOpacity="0.88" />
          <path d="M0 355 L110 315 L205 348 L310 305 L400 360 L400 500 L0 500 Z" fill="#02050d" fillOpacity="0.94" />
        </svg>
      );
    case 'cosmos':
      return (
        <svg viewBox="0 0 400 500" className="w-full h-full opacity-55" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <circle cx="200" cy="195" r="88" fill="none" stroke={accent} strokeOpacity="0.35" strokeWidth="1.2" />
          <ellipse cx="200" cy="195" rx="145" ry="34" transform="rotate(-18 200 195)" fill="none" stroke={accent} strokeOpacity="0.45" strokeWidth="1.4" />
          <circle cx="200" cy="195" r="46" fill={accent} fillOpacity="0.16" />
          <circle cx="95" cy="92" r="2" fill="#e2e8f0" fillOpacity="0.6" />
          <circle cx="310" cy="118" r="2.5" fill={accent} fillOpacity="0.7" />
          <circle cx="132" cy="312" r="1.8" fill="#e2e8f0" fillOpacity="0.45" />
        </svg>
      );
    case 'prism':
      return (
        <svg viewBox="0 0 400 500" className="w-full h-full opacity-50" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <polygon points="200,72 325,335 75,335" fill="none" stroke={accent} strokeOpacity="0.42" strokeWidth="1.5" />
          <line x1="200" y1="72" x2="200" y2="420" stroke={accent} strokeOpacity="0.25" strokeWidth="1" />
          <line x1="65" y1="240" x2="345" y2="175" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1.2" />
        </svg>
      );
    case 'silhouette':
    case 'monolith':
    case 'metropolis':
    default:
      return (
        <svg viewBox="0 0 400 500" className="w-full h-full opacity-55" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <rect x="48" y="185" width="44" height="315" fill="#030712" fillOpacity="0.82" />
          <rect x="108" y="130" width="58" height="370" fill="#040a17" fillOpacity="0.9" />
          <rect x="184" y="95" width="64" height="405" fill="#020612" fillOpacity="0.95" stroke={accent} strokeOpacity="0.25" />
          <rect x="268" y="158" width="52" height="342" fill="#040a17" fillOpacity="0.88" />
          <rect x="334" y="210" width="38" height="290" fill="#030712" fillOpacity="0.82" />
          <line x1="0" y1="382" x2="400" y2="382" stroke={accent} strokeOpacity="0.35" strokeWidth="1" />
        </svg>
      );
  }
}

export const MovieArtwork: React.FC<MovieArtworkProps> = ({
  src,
  alt,
  title,
  subtitle,
  theme,
  variant = 'poster',
  className = '',
  imgClassName = '',
  showTitleInFallback = true,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  if (src && !imgFailed) {
    return (
      <div className={`relative overflow-hidden bg-[#060c1c] ${className}`}>
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className={`w-full h-full object-cover ${imgClassName}`}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden select-none ${className}`}
      style={{
        background: `radial-gradient(circle at 70% 22%, ${theme.accent}26 0%, transparent 52%), linear-gradient(155deg, ${theme.secondary} 0%, ${theme.primary} 56%, #03060f 100%)`,
      }}
    >
      <MotifSvg motif={theme.motif} accent={theme.accent} />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            variant === 'backdrop'
              ? 'linear-gradient(180deg, rgba(4,7,17,0.2) 0%, rgba(4,7,17,0.8) 100%)'
              : 'linear-gradient(180deg, rgba(4,7,17,0.12) 0%, rgba(4,7,17,0.45) 55%, rgba(4,7,17,0.92) 100%)',
        }}
      />
      {showTitleInFallback && (
        <div className="absolute inset-x-0 bottom-0 p-4 flex flex-col justify-end">
          <p className="font-movie-display text-sm sm:text-base font-bold leading-snug text-white tracking-tight line-clamp-2">
            {title}
          </p>
          {subtitle && (
            <p className="mt-1 text-[11px] text-slate-300/80 truncate">{subtitle}</p>
          )}
        </div>
      )}
    </div>
  );
};
