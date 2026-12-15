import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { NETWORKS } from '../services/animeProvider';

function NetworkBrandTile({ id }: { id: string }) {
  if (id === 'disney-hotstar') {
    return (
      <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-gradient-to-br from-[#06184c] via-[#041038] to-[#02081f] border border-blue-400/25 flex flex-col items-center justify-center p-2 sm:p-2.5 shadow-[0_8px_22px_rgba(4,16,56,0.65)]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(59,130,246,0.28),transparent_70%)] pointer-events-none" />
        <svg viewBox="0 0 120 90" className="w-[84%] h-[78%] relative z-10 select-none" aria-hidden="true">
          <defs>
            <linearGradient id="dh-arc" x1="0%" y1="50%" x2="100%" y2="50%">
              <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.15" />
              <stop offset="50%" stopColor="#e0f2fe" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#93c5fd" stopOpacity="0.9" />
            </linearGradient>
          </defs>
          <path d="M 18 39 C 34 12, 78 10, 99 28" fill="none" stroke="url(#dh-arc)" strokeWidth="2.6" strokeLinecap="round" />
          <circle cx="99" cy="28" r="2.2" fill="#ffffff" />
          <text x="56" y="49" textAnchor="middle" fill="#ffffff" fontSize="20" fontWeight="800" fontStyle="italic" fontFamily="Georgia, 'Times New Roman', serif" letterSpacing="-0.5">
            Disney+
          </text>
          <text x="60" y="71" textAnchor="middle" fill="#e2e8f0" fontSize="16" fontWeight="700" fontFamily="system-ui, -apple-system, sans-serif" letterSpacing="0.2">
            hotstar
          </text>
        </svg>
      </div>
    );
  }

  if (id === 'crunchyroll') {
    return (
      <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-gradient-to-br from-[#ff7a1a] via-[#f47521] to-[#d95306] border border-orange-300/35 flex flex-col items-center justify-center p-2 sm:p-2.5 shadow-[0_8px_22px_rgba(244,117,33,0.4)]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.22),transparent_65%)] pointer-events-none" />
        <svg viewBox="0 0 120 100" className="w-[82%] h-[82%] relative z-10 select-none" aria-hidden="true">
          <path d="M 60 14 A 24 24 0 1 0 84 38 A 18.5 18.5 0 1 1 60 14 Z" fill="#ffffff" />
          <circle cx="66" cy="36" r="14.5" fill="#ffffff" />
          <circle cx="71" cy="33" r="5.2" fill="#f47521" />
          <text x="60" y="84" textAnchor="middle" fill="#ffffff" fontSize="14.5" fontWeight="800" fontFamily="system-ui, -apple-system, sans-serif" letterSpacing="-0.2">
            crunchyroll
          </text>
        </svg>
      </div>
    );
  }

  if (id === 'disney-channel') {
    return (
      <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-gradient-to-br from-[#14cdfa] via-[#009fe3] to-[#006eb8] border border-cyan-200/35 flex flex-col items-center justify-center p-2 sm:p-2.5 shadow-[0_8px_22px_rgba(0,159,227,0.4)]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_25%,rgba(255,255,255,0.25),transparent_65%)] pointer-events-none" />
        <svg viewBox="0 0 120 96" className="w-[86%] h-[82%] relative z-10 select-none" aria-hidden="true">
          <circle cx="38" cy="28" r="13.5" fill="#032b4d" stroke="#7de8ff" strokeWidth="2.5" />
          <circle cx="82" cy="28" r="13.5" fill="#032b4d" stroke="#7de8ff" strokeWidth="2.5" />
          <rect x="23" y="29" width="74" height="45" rx="22" fill="#032b4d" stroke="#7de8ff" strokeWidth="2.5" />
          <text x="60" y="53" textAnchor="middle" fill="#ffffff" fontSize="21" fontWeight="800" fontStyle="italic" fontFamily="Georgia, 'Times New Roman', serif">
            Disney
          </text>
          <text x="60" y="68" textAnchor="middle" fill="#6ee7ff" fontSize="10" fontWeight="900" fontFamily="system-ui, -apple-system, sans-serif" letterSpacing="2">
            CHANNEL
          </text>
        </svg>
      </div>
    );
  }

  if (id === 'hungama') {
    return (
      <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-gradient-to-br from-[#ffe648] via-[#ffd000] to-[#f59e0b] border border-yellow-200/50 flex flex-col items-center justify-center p-2 sm:p-2.5 shadow-[0_8px_22px_rgba(245,158,11,0.38)]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.35),transparent_65%)] pointer-events-none" />
        <svg viewBox="0 0 120 100" className="w-[86%] h-[84%] relative z-10 select-none" aria-hidden="true">
          <circle cx="60" cy="45" r="30" fill="none" stroke="#ff2e63" strokeWidth="5.5" strokeDasharray="135 28" />
          <circle cx="60" cy="45" r="22" fill="none" stroke="#f97316" strokeWidth="5" strokeDasharray="105 22" strokeDashoffset="15" />
          <circle cx="60" cy="45" r="14" fill="none" stroke="#8b5cf6" strokeWidth="4.5" strokeDasharray="70 16" />
          <circle cx="60" cy="45" r="7" fill="#06b6d4" />
          <path d="M 18 76 Q 60 90 102 62" fill="none" stroke="#b91c1c" strokeWidth="18" strokeLinecap="round" />
          <text x="60" y="78" textAnchor="middle" fill="#ffffff" fontSize="16" fontWeight="900" fontFamily="system-ui, -apple-system, sans-serif" transform="rotate(-9 60 76)" letterSpacing="0.3">
            hungama
          </text>
        </svg>
      </div>
    );
  }

  if (id === 'netflix') {
    return (
      <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-gradient-to-br from-[#1b0508] via-[#0d0203] to-[#000000] border border-red-500/30 flex flex-col items-center justify-center p-2 sm:p-2.5 shadow-[0_8px_22px_rgba(229,9,20,0.28)]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_20%,rgba(229,9,20,0.28),transparent_68%)] pointer-events-none" />
        <svg viewBox="0 0 120 100" className="w-[80%] h-[80%] relative z-10 select-none" aria-hidden="true">
          {/* Iconic N Ribbon */}
          <rect x="34" y="14" width="13" height="54" fill="#b20710" rx="1.5" />
          <rect x="73" y="14" width="13" height="54" fill="#b20710" rx="1.5" />
          <polygon points="34,14 47,14 86,68 73,68" fill="#e50914" />
          <text x="60" y="88" textAnchor="middle" fill="#e50914" fontSize="13.5" fontWeight="900" fontFamily="system-ui, -apple-system, sans-serif" letterSpacing="2">
            NETFLIX
          </text>
        </svg>
      </div>
    );
  }

  if (id === 'prime-video') {
    return (
      <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-gradient-to-br from-[#06324d] via-[#041f33] to-[#021220] border border-sky-400/30 flex flex-col items-center justify-center p-2 sm:p-2.5 shadow-[0_8px_22px_rgba(0,168,225,0.3)]">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_25%,rgba(0,168,225,0.25),transparent_70%)] pointer-events-none" />
        <svg viewBox="0 0 120 96" className="w-[86%] h-[82%] relative z-10 select-none" aria-hidden="true">
          <text x="60" y="45" textAnchor="middle" fill="#ffffff" fontSize="22" fontWeight="900" fontFamily="system-ui, -apple-system, sans-serif" letterSpacing="-0.5">
            prime
          </text>
          <text x="60" y="61" textAnchor="middle" fill="#38bdf8" fontSize="11.5" fontWeight="700" fontFamily="system-ui, -apple-system, sans-serif" letterSpacing="2">
            VIDEO
          </text>
          <path d="M 27 69 Q 60 85 92 67" fill="none" stroke="#00a8e1" strokeWidth="4" strokeLinecap="round" />
          <polygon points="87,64 95,66 91,74" fill="#00a8e1" />
        </svg>
      </div>
    );
  }

  if (id === 'cartoon-network') {
    return (
      <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-gradient-to-br from-[#1f2026] via-[#111216] to-[#050507] border border-white/20 flex flex-col items-center justify-center p-2 sm:p-2.5 shadow-[0_8px_22px_rgba(0,0,0,0.65)]">
        <svg viewBox="0 0 120 96" className="w-[86%] h-[82%] relative z-10 select-none" aria-hidden="true">
          <rect x="20" y="16" width="38" height="38" fill="#000000" stroke="#ffffff" strokeWidth="2.5" rx="3" />
          <rect x="62" y="16" width="38" height="38" fill="#ffffff" stroke="#ffffff" strokeWidth="2.5" rx="3" />
          <text x="39" y="43" textAnchor="middle" fill="#ffffff" fontSize="25" fontWeight="900" fontFamily="system-ui, -apple-system, sans-serif">
            C
          </text>
          <text x="81" y="43" textAnchor="middle" fill="#000000" fontSize="25" fontWeight="900" fontFamily="system-ui, -apple-system, sans-serif">
            N
          </text>
          <text x="60" y="75" textAnchor="middle" fill="#e4e4e7" fontSize="9" fontWeight="800" fontFamily="system-ui, -apple-system, sans-serif" letterSpacing="1.2">
            CARTOON NETWORK
          </text>
        </svg>
      </div>
    );
  }

  // sony-yay
  return (
    <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-gradient-to-br from-[#6d28d9] via-[#4c1d95] to-[#2e1065] border border-purple-300/35 flex flex-col items-center justify-center p-2 sm:p-2.5 shadow-[0_8px_22px_rgba(124,58,237,0.4)]">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_35%_20%,rgba(249,115,22,0.3),transparent_65%)] pointer-events-none" />
      <svg viewBox="0 0 120 96" className="w-[86%] h-[82%] relative z-10 select-none" aria-hidden="true">
        <text x="60" y="37" textAnchor="middle" fill="#e9d5ff" fontSize="13.5" fontWeight="800" fontFamily="Georgia, serif" letterSpacing="2">
          SONY
        </text>
        <rect x="20" y="44" width="80" height="30" rx="15" fill="#f97316" />
        <text x="60" y="65" textAnchor="middle" fill="#ffffff" fontSize="20" fontWeight="900" fontStyle="italic" fontFamily="system-ui, -apple-system, sans-serif" letterSpacing="0.5">
          YAY!
        </text>
      </svg>
    </div>
  );
}

export function NetworkSection() {
  return (
    <section id="sec-network" className="py-5 border-b border-blue-500/15">
      <div className="flex items-center justify-between pb-3 mb-4 border-b border-white/10 px-1">
        <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">
          Network
        </h2>
        <Link
          to="/network/crunchyroll"
          className="text-xs text-[#00d2ff] hover:text-white font-semibold uppercase tracking-wider transition-colors flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <span>Explore All</span>
          <ArrowRight size={14} />
        </Link>
      </div>

      <div className="grid grid-cols-4 md:grid-cols-8 gap-3 sm:gap-4">
        {NETWORKS.map((net) => (
          <Link
            key={net.id}
            to={`/network/${net.slug}`}
            aria-label={`Open ${net.name} catalog`}
            className="group block rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00d2ff] transition-transform duration-200 hover:-translate-y-1 active:scale-95 touch-manipulation"
          >
            <NetworkBrandTile id={net.id} />
            <p className="mt-1.5 text-[11px] font-medium text-zinc-300 group-hover:text-white text-center truncate px-0.5">
              {net.name}
            </p>
          </Link>
        ))}
      </div>
    </section>
  );
}

export default NetworkSection;
