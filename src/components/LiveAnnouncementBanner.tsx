import React, { useState, useEffect } from 'react';
import { ref, onValue } from '@firebase/database';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { Megaphone, X } from 'lucide-react';

interface AnnouncementData {
  message: string;
  type?: 'info' | 'alert' | 'warning';
  active?: boolean;
  updatedAt?: number;
}

export function LiveAnnouncementBanner() {
  const [announcement, setAnnouncement] = useState<AnnouncementData | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!db || !isFirebaseConfigured) return;
    try {
      const announcementRef = ref(db, 'system/announcement');
      const unsubscribe = onValue(announcementRef, (snapshot) => {
        const val = snapshot.val();
        if (val && val.active && val.message) {
          setAnnouncement(val);
          setDismissed(false);
        } else {
          setAnnouncement(null);
        }
      });
      return () => unsubscribe();
    } catch {
      // ignore
    }
  }, []);

  if (!announcement || !announcement.active || dismissed) {
    return null;
  }

  const isAlert = announcement.type === 'alert' || announcement.type === 'warning';

  return (
    <div
      className={`w-full z-40 px-4 py-2 flex items-center justify-between text-xs sm:text-sm font-medium transition-all duration-300 ${
        isAlert
          ? 'bg-gradient-to-r from-amber-600 via-amber-500 to-amber-700 text-black shadow-lg shadow-amber-500/20'
          : 'bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 text-white shadow-lg shadow-blue-500/20'
      }`}
    >
      <div className="max-w-7xl mx-auto flex items-center gap-2.5 overflow-hidden flex-1">
        <div className="flex items-center gap-1.5 shrink-0 px-2 py-0.5 rounded bg-black/20 font-bold uppercase tracking-wider text-[10px]">
          <Megaphone className="w-3.5 h-3.5 animate-pulse" />
          <span>ঘোষণা</span>
        </div>
        <p className="truncate flex-1 tracking-wide font-medium">
          {announcement.message}
        </p>
      </div>

      <button
        onClick={() => setDismissed(true)}
        className="ml-3 p-1 rounded-full hover:bg-black/20 transition-colors shrink-0"
        title="বন্ধ করুন"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
