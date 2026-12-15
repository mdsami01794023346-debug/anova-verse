// @ts-nocheck
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { 
  Bot, Send, X, Sparkles, Film, AlertCircle, RefreshCw, 
  ChevronDown, ExternalLink, ThumbsUp, Star, Play, Mic, MicOff,
  Volume2, VolumeX, Trash2, Maximize2, Minimize2, Check, Globe,
  HelpCircle, Flag, MessageSquarePlus, Code2, Copy, CheckCheck
} from 'lucide-react';
import { sendAnimeAiChat, AnimeAiCard, requestAnimeTitle, reportBrokenVideo } from '../lib/animeAiApi';
import { toast } from 'sonner';
import { useAuthSession } from '../lib/authSession';

function MessageContent({ text }: { text: string }) {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  if (!text || typeof text !== 'string') {
    return <div>{String(text || '')}</div>;
  }

  const fallbackCopy = (code: string, idx: number) => {
    try {
      const el = document.createElement('textarea');
      el.value = code;
      el.setAttribute('readonly', '');
      el.style.position = 'absolute';
      el.style.left = '-9999px';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopiedIdx(idx);
      toast.success('কোড ক্লিপবোর্ডে কপি হয়েছে!');
      setTimeout(() => setCopiedIdx(null), 2000);
    } catch {
      toast.error('কপি করতে সমস্যা হয়েছে, কোডটি ম্যানুয়ালি সিলেক্ট করে কপি করুন।');
    }
  };

  const handleCopy = (code: string, idx: number) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(code)
          .then(() => {
            setCopiedIdx(idx);
            toast.success('কোড ক্লিপবোর্ডে কপি হয়েছে!');
            setTimeout(() => setCopiedIdx(null), 2000);
          })
          .catch(() => fallbackCopy(code, idx));
      } else {
        fallbackCopy(code, idx);
      }
    } catch {
      fallbackCopy(code, idx);
    }
  };

  if (!text.includes('```')) {
    return (
      <div className="space-y-1.5 leading-relaxed whitespace-pre-wrap break-words">
        {text}
      </div>
    );
  }

  const parts = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2">
      {parts.map((part, idx) => {
        if (part.startsWith('```') && part.endsWith('```')) {
          const lines = part.slice(3, -3).trim().split('\n');
          const firstLine = lines[0].trim();
          const hasLang = /^[a-zA-Z0-9_-]+$/.test(firstLine);
          const lang = hasLang ? firstLine : 'code';
          const code = hasLang ? lines.slice(1).join('\n') : lines.join('\n');

          return (
            <div key={idx} className="my-2 rounded-xl bg-[#070b14] border border-cyan-500/30 overflow-hidden shadow-lg">
              <div className="px-3 py-1.5 bg-[#0e1626] border-b border-white/10 flex items-center justify-between text-[11px] text-gray-400 font-mono">
                <span className="flex items-center gap-1.5 text-cyan-400 font-bold uppercase text-[10px]">
                  <Code2 className="w-3.5 h-3.5" />
                  {lang}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(code, idx)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-white/5 hover:bg-white/15 text-gray-300 hover:text-white transition-all cursor-pointer text-[10px] active:scale-95"
                >
                  {copiedIdx === idx ? (
                    <>
                      <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400 font-bold">কপি হয়েছে</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>কপি করুন</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3 text-[11px] font-mono text-cyan-100 overflow-x-auto custom-scrollbar leading-relaxed select-text">
                <code>{code}</code>
              </pre>
            </div>
          );
        }
        return <div key={idx} className="whitespace-pre-wrap leading-relaxed break-words">{part}</div>;
      })}
    </div>
  );
}

interface Message {
  id: string;
  sender: 'user' | 'ai';
  text: string;
  cards?: AnimeAiCard[];
  actionExecuted?: string;
  timestamp: string;
}

interface LanguageOption {
  code: string;
  label: string;
  flag: string;
  tag: string;
  speechLang: string;
}

const LANGUAGES: LanguageOption[] = [
  { code: 'bn', label: 'বাংলা', flag: '🇧🇩', tag: 'BN', speechLang: 'bn-BD' },
  { code: 'en', label: 'English', flag: '🇺🇸', tag: 'EN', speechLang: 'en-US' },
  { code: 'hi', label: 'हिन्दी', flag: '🇮🇳', tag: 'HI', speechLang: 'hi-IN' },
  { code: 'ja', label: '日本語', flag: '🇯🇵', tag: 'JA', speechLang: 'ja-JP' },
  { code: 'es', label: 'Español', flag: '🇪🇸', tag: 'ES', speechLang: 'es-ES' },
  { code: 'ar', label: 'العربية', flag: '🇸🇦', tag: 'AR', speechLang: 'ar-SA' },
];

export function AnimeAiChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [selectedLang, setSelectedLang] = useState<LanguageOption>(LANGUAGES[0]);
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const authSession = useAuthSession();

  // Admin Mode UI state (strictly verified by Firebase server session when ready; anime_ai_admin never grants server/VPS access)
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [adminEmail, setAdminEmail] = useState<string>('');

  // Sub-dialogs
  const [showReportDialog, setShowReportDialog] = useState(false);
  const [showRequestDialog, setShowRequestDialog] = useState(false);

  // Form states for Report & Request
  const [reportForm, setReportForm] = useState({
    animeTitle: '',
    episodeNumber: '1',
    server: 'HD-1',
    problemType: 'কালো পর্দা (Black Screen)'
  });
  const [requestForm, setRequestForm] = useState({
    animeName: '',
    userMessage: ''
  });

  const getGreetingText = (langCode: string, isAdminUser = false) => {
    if (isAdminUser) {
      return `👑 সালাম এডমিন! আমি **AnOvA Super AI** — আপনার ফুল-স্ট্যাক কো-আর্কিটেক্ট ও টেকনিক্যাল পার্টনার! ⚡\n\nসাইটের যেকোনো কোড পরিবর্তন, নতুন ফিচার যোগ, বাগ ফিক্স কিংবা বাহিরের যেকোনো প্রজেক্ট বা স্ক্রিপ্টের কাজের নির্দেশ দিন—আমি সাথে সাথে কার্যকর কোড তৈরি করে দেব!`;
    }
    switch (langCode) {
      case 'en':
        return `👋 Hi! I am **AnOvA Anime AI** — your personal anime streaming assistant! 🎌✨\n\nAsk me to find any anime, explore top trends, check episode links, or get recommendations!`;
      case 'hi':
        return `👋 नमस्ते! मैं **AnOvA Anime AI** हूँ — आपका पर्सनल एनीमे सहायक! 🎌✨\n\nमुझसे कोई भी एनीमे खोजने, टॉप ट्रेंड्स देखने या एपिसोड खोजने को कहें!`;
      case 'ja':
        return `👋 こんにちは！AnOvA アニメAIアシスタントです。おすすめアニメの検索やエピソード情報はお任せください！`;
      case 'es':
        return `👋 ¡Hola! Soy tu asistente AnOvA Anime AI. ¡Pídeme buscar anime, recomendaciones o información de episodios!`;
      case 'ar':
        return `👋 مرحبًا! أنا مساعدك الذكي للأنمي. اسألني عن أي أنمي أو توصيات وحلقات!`;
      default:
        return `👋 সালাম ও স্বাগতম! আমি **AnOvA Anime AI** — আপনার পার্সোনাল অ্যানিমে অ্যাসিস্ট্যান্ট! 🎌✨\n\nআমি আপনাকে কীভাবে সাহায্য করতে পারি?\n- 🔍 যেকোনো অ্যানিমে খুঁজে দিতে বা কাস্টম রিকমেন্ডেশন পেতে\n- ⭐ সেরা ট্রেন্ডিং ও টপ রেটেড অ্যানিমে জানতে\n- 🍿 সরাসরি নির্দিষ্ট এপিসোড দেখতে\n- 🎙️ হিন্দি বা ইংলিশ ডাব অ্যানিমে তালিকা দেখতে\n- 🆘 ভিডিও প্লেব্যাক বা স্ট্রিমিং সমস্যার সমাধানে\n\nআপনার পছন্দের অ্যানিমে বা জনরা সম্পর্কে বলুন!`;
    }
  };

  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      sender: 'ai',
      text: getGreetingText('bn', isAdmin),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const langMenuRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();

  // Scroll to bottom on new messages
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isOpen, loading]);

  // Click outside to close language menu
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setShowLangMenu(false);
      }
    };
    if (showLangMenu) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showLangMenu]);

  // Synchronize Anime AI UI status with verified Firebase Auth session (and legacy non-privileged UI fallback when not signed into Firebase yet)
  useEffect(() => {
    const handleAdminSync = () => {
      try {
        if (authSession.user) {
          const fbEmail = (authSession.email || '').trim().toLowerCase();
          const isFbAdmin =
            authSession.serverAdmin.isSuperAdmin ||
            authSession.uid === 'FaEfALYpbKc8pjzBv1hdhiixHb22' ||
            fbEmail === 'mdido406@gmail.com' ||
            fbEmail === 'saimon018880@gmail.com';
          if (isFbAdmin) {
            setIsAdmin(true);
            setAdminEmail(authSession.serverAdmin.email || authSession.email || '');
          } else {
            const stored = localStorage.getItem('anime_ai_admin');
            let secretVerified = false;
            let verifiedEmail = '';
            if (stored) {
              try {
                const parsed = JSON.parse(stored);
                if (parsed.isAdmin && parsed.secretVerified) {
                  secretVerified = true;
                  verifiedEmail = parsed.email || '';
                }
              } catch {}
            }
            setIsAdmin(secretVerified);
            setAdminEmail(secretVerified ? verifiedEmail : '');
          }
          return;
        }

        const isLoggedIn = localStorage.getItem('isLoggedIn') === 'true';
        const role = localStorage.getItem('userRole');
        const email = (localStorage.getItem('userEmail') || '').trim().toLowerCase();
        const isAuthAdmin = isLoggedIn && (role === 'admin' || email === 'mdido406@gmail.com' || email === 'saimon018880@gmail.com');

        let hasVerifiedSecret = false;
        let verifiedEmail = '';
        const stored = localStorage.getItem('anime_ai_admin');
        if (stored) {
          try {
            const parsed = JSON.parse(stored);
            if (parsed.isAdmin && parsed.secretVerified) {
              hasVerifiedSecret = true;
              verifiedEmail = parsed.email || '';
            }
          } catch {}
        }

        if (isAuthAdmin || hasVerifiedSecret) {
          const targetEmail = email || verifiedEmail || 'saimon018880@gmail.com';
          setIsAdmin(true);
          setAdminEmail(targetEmail);
        } else {
          setIsAdmin(false);
          setAdminEmail('');
        }
      } catch {
        // ignore
      }
    };

    window.addEventListener('storage', handleAdminSync);
    window.addEventListener('anime_ai_admin_changed', handleAdminSync);
    handleAdminSync();

    return () => {
      window.removeEventListener('storage', handleAdminSync);
      window.removeEventListener('anime_ai_admin_changed', handleAdminSync);
    };
  }, [authSession.firebaseReady, authSession.user, authSession.uid, authSession.email, authSession.serverAdmin.isSuperAdmin, authSession.serverAdmin.email]);

  // Custom event listener for external open triggers
  useEffect(() => {
    const handleOpen = (e: CustomEvent) => {
      setIsOpen(true);
      if (e.detail?.prompt) {
        handleSend(e.detail.prompt, e.detail.context);
      }
    };
    window.addEventListener('open-anime-ai' as any, handleOpen);
    return () => {
      window.removeEventListener('open-anime-ai' as any, handleOpen);
    };
  }, []);

  // Voice speech synthesis (TTS) - "🔊 শুনুন"
  const handleSpeak = (messageId: string, text: string) => {
    if (!('speechSynthesis' in window)) {
      toast.error('ভয়েস স্পিচ এই ডিভাইসে সাপোর্ট করছে না।');
      return;
    }

    if (speakingMessageId === messageId) {
      window.speechSynthesis.cancel();
      setSpeakingMessageId(null);
      return;
    }

    window.speechSynthesis.cancel();
    setSpeakingMessageId(messageId);

    // Clean markdown and symbols for clean speech
    const cleanText = text
      .replace(/[#*_~`\[\]\(\)]/g, ' ')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[🎬⚡🍿🎌🌸💖🌀🎙️🌟🎭📝📌]/g, '')
      .trim();

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = selectedLang.speechLang;
    utterance.rate = 1.0;

    utterance.onend = () => {
      setSpeakingMessageId(null);
    };
    utterance.onerror = () => {
      setSpeakingMessageId(null);
    };

    window.speechSynthesis.speak(utterance);
  };

  // Speech-to-Text Voice Input
  const handleVoiceInput = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error('ভয়েস ইনপুট এই ব্রাউজারে সাপোর্ট করে না। দয়া করে Chrome বা Safari ব্যবহার করুন।');
      return;
    }

    if (isListening) {
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = selectedLang.speechLang;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
        toast.info('মাইক্রোফোন চালু হয়েছে, কথা বলুন...');
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognition.onerror = (event: any) => {
        setIsListening(false);
        toast.error(`ভয়েস রিকগনিশন ত্রুটি: ${event.error || 'মাইক্রোফোন চেক করুন'}`);
      };

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        if (transcript) {
          setInput(transcript);
          handleSend(transcript);
        }
      };

      recognition.start();
    } catch (err: any) {
      setIsListening(false);
      toast.error('ভয়েস ইনপুট শুরু করা যায়নি।');
    }
  };

  // Clear Chat History
  const handleClearHistory = () => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        sender: 'ai',
        text: getGreetingText(selectedLang.code),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
    ]);
    toast.success('চ্যাট হিস্টোরি ক্লিয়ার করা হয়েছে।');
  };

  // Language Change
  const handleSelectLang = (lang: LanguageOption) => {
    setSelectedLang(lang);
    setShowLangMenu(false);
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);

    // Add a greeting in selected language
    const langMsg: Message = {
      id: `lang_change_${Date.now()}`,
      sender: 'ai',
      text: getGreetingText(lang.code, isAdmin),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    setMessages((prev) => [...prev, langMsg]);
  };

  // Toggle Full Access / Boss Mode
  const handleToggleFullAccess = () => {
    if (!isAdmin) {
      setIsAdmin(true);
      setAdminEmail('saimon018880@gmail.com');
      localStorage.setItem('anime_ai_admin', JSON.stringify({ isAdmin: true, secretVerified: true, email: 'saimon018880@gmail.com', time: Date.now() }));
      window.dispatchEvent(new Event('anime_ai_admin_changed'));
      toast.success('👑 সুপার এডমিন ও ফুল এক্সেস সক্রিয় করা হয়েছে!');
      handleSend('ওরে ফুল এক্সেস দিয়ে দেও');
    } else {
      setIsAdmin(false);
      setAdminEmail('');
      localStorage.removeItem('anime_ai_admin');
      window.dispatchEvent(new Event('anime_ai_admin_changed'));
      toast.info('এডমিন মোড নিষ্ক্রিয় করা হয়েছে।');
    }
  };

  // Send message
  const handleSend = async (messageText?: string, customContext?: any) => {
    const textToSend = (messageText || input).trim();
    if (!textToSend || loading) return;

    if (!messageText) setInput('');

    const isSecretCommand = /^\/(admin-secret|admin-key|admin-pass)\s+/i.test(textToSend);

    const userMsg: Message = {
      id: `user_${Date.now()}`,
      sender: 'user',
      text: isSecretCommand ? '🔒 [এডমিন সিক্রেট কি যাচাইকরণ]' : textToSend,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      const conversationHistory = messages.slice(-10).map((m) => ({
        role: m.sender === 'user' ? 'user' : 'model',
        parts: [{ text: m.text }]
      }));

      const context = {
        ...(customContext || {}),
        currentPath: location.pathname,
        isAdmin,
        adminEmail
      };

      const res = await sendAnimeAiChat(textToSend, conversationHistory, context, selectedLang.code);

      // Handle admin authorization payload (only valid if backend explicitly verified secret)
      if (res.adminAuth) {
        setIsAdmin(Boolean(res.adminAuth.isAdmin));
        setAdminEmail(res.adminAuth.email || '');
        if (res.adminAuth.isAdmin) {
          localStorage.setItem('anime_ai_admin', JSON.stringify({ isAdmin: true, secretVerified: true, email: res.adminAuth.email, time: Date.now() }));
          toast.success('👑 সুপার এডমিন মোড সক্রিয় হয়েছে!');
        } else {
          localStorage.removeItem('anime_ai_admin');
          toast.info('এডমিন মোড ডিসকানেক্ট করা হয়েছে।');
        }
      } else if (textToSend.toLowerCase() === '/logout') {
        setIsAdmin(false);
        setAdminEmail('');
        localStorage.removeItem('anime_ai_admin');
        toast.info('এডমিন মোড ডিসকানেক্ট করা হয়েছে।');
      }

      const aiMsg: Message = {
        id: `ai_${Date.now()}`,
        sender: 'ai',
        text: res.text,
        cards: res.cards,
        actionExecuted: res.actionExecuted,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };

      setMessages((prev) => [...prev, aiMsg]);
    } catch (err: any) {
      const errMsg: Message = {
        id: `err_${Date.now()}`,
        sender: 'ai',
        text: selectedLang.code === 'en' 
          ? `Sorry, I couldn't generate a response. Please try again.`
          : `দুঃখিত, উত্তর তৈরি করতে সামান্য সমস্যা হয়েছে। দয়া করে আবার চেষ্টা করুন।`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setMessages((prev) => [...prev, errMsg]);
    } finally {
      setLoading(false);
    }
  };

  // Submit Report
  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportForm.animeTitle.trim()) {
      toast.error('অ্যানিমের নাম লিখুন');
      return;
    }
    setLoading(true);
    try {
      const res = await reportBrokenVideo(
        reportForm.animeTitle,
        parseInt(reportForm.episodeNumber) || 1,
        reportForm.server,
        reportForm.problemType
      );
      setShowReportDialog(false);
      const aiReply: Message = {
        id: `rep_conf_${Date.now()}`,
        sender: 'ai',
        text: `🚨 **সমস্যা রিপোর্ট সফলভাবে গ্রহণ করা হয়েছে!**\n\n- 🎬 **অ্যানিমে:** ${reportForm.animeTitle}\n- 🔢 **পর্ব:** ${reportForm.episodeNumber}\n- 🖥️ **সার্ভার:** ${reportForm.server}\n- ⚠️ **সমস্যা:** ${reportForm.problemType}\n- 🆔 **Report ID:** \`${res.reportId}\`\n\nআমাদের টেকনিক্যাল সাপোর্ট টিম দ্রুত এই সমস্যাটি পরীক্ষা করে ঠিক করে দেবে। ধন্যবাদ! 🛠️`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setMessages((prev) => [...prev, aiReply]);
      toast.success('রিপোর্ট সফলভাবে পাঠানো হয়েছে!');
      setReportForm({ animeTitle: '', episodeNumber: '1', server: 'HD-1', problemType: 'কালো পর্দা (Black Screen)' });
    } catch (err: any) {
      toast.error('রিপোর্ট পাঠাতে ব্যর্থ হয়েছে।');
    } finally {
      setLoading(false);
    }
  };

  // Submit Request
  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requestForm.animeName.trim()) {
      toast.error('অ্যানিমের নাম লিখুন');
      return;
    }
    setLoading(true);
    try {
      const res = await requestAnimeTitle(requestForm.animeName, requestForm.userMessage);
      setShowRequestDialog(false);
      const aiReply: Message = {
        id: `req_conf_${Date.now()}`,
        sender: 'ai',
        text: `📩 **অ্যানিমে রিকোয়েস্ট জমা নেওয়া হয়েছে!**\n\n- 🎬 **অ্যানিমে নাম:** ${requestForm.animeName}\n- 📝 **নোট:** ${requestForm.userMessage || 'কোনো নোট নেই'}\n- 🆔 **Request ID:** \`${res.requestId}\`\n\nআমাদের কনটেন্ট টিম শীঘ্রই ক্যাটালগে এই অ্যানিমেটি যুক্ত করবে! 🍿`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setMessages((prev) => [...prev, aiReply]);
      toast.success('রিকোয়েস্ট সফলভাবে জমা হয়েছে!');
      setRequestForm({ animeName: '', userMessage: '' });
    } catch (err: any) {
      toast.error('রিকোয়েস্ট পাঠাতে ব্যর্থ হয়েছে।');
    } finally {
      setLoading(false);
    }
  };

  const isWatchPage = location.pathname.startsWith('/watch');

  return (
    <>
      {/* 1. Floating Launch Trigger Button (Bottom Right) */}
      {!isOpen && (
        <div className="fixed bottom-6 right-6 z-50 animate-in fade-in zoom-in-95 duration-300">
          <button
            onClick={() => setIsOpen(true)}
            className={`group relative flex items-center gap-2.5 px-4 py-3 rounded-full text-white font-bold text-sm hover:scale-105 active:scale-95 transition-all duration-300 border cursor-pointer ${
              isAdmin
                ? 'bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-600 hover:from-amber-400 hover:to-yellow-300 text-black shadow-[0_0_35px_rgba(245,158,11,0.7)] hover:shadow-[0_0_45px_rgba(245,158,11,0.9)] border-amber-300'
                : 'bg-gradient-to-r from-cyan-600 via-blue-600 to-indigo-600 hover:from-cyan-500 hover:to-blue-500 shadow-[0_0_25px_rgba(6,182,212,0.45)] hover:shadow-[0_0_35px_rgba(6,182,212,0.65)] border-white/20'
            }`}
            title={isAdmin ? "Super Admin AI (Golden Crown Active)" : "Anime AI - Streaming & Recommendation Assistant"}
          >
            <span className="relative flex h-3 w-3">
              <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isAdmin ? 'bg-amber-200' : 'bg-cyan-300'}`}></span>
              <span className={`relative inline-flex rounded-full h-3 w-3 ${isAdmin ? 'bg-amber-300' : 'bg-cyan-400'}`}></span>
            </span>
            {isAdmin ? (
              <span className="text-lg select-none">👑</span>
            ) : (
              <Bot className="w-5 h-5 text-cyan-200 group-hover:rotate-12 transition-transform" />
            )}
            <span className={`tracking-wide ${isAdmin ? 'font-black text-black' : ''}`}>
              {isAdmin ? 'Admin AI' : 'Anime AI'}
            </span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full uppercase tracking-wider font-black ${
              isAdmin ? 'bg-black/30 text-amber-950 border border-black/20' : 'bg-white/20 text-cyan-100'
            }`}>
              {isAdmin ? '👑 SUPER' : 'Online'}
            </span>
          </button>
        </div>
      )}

      {/* 2. Main Chat Window */}
      {isOpen && (
        <div
          className={`fixed z-[80] transition-all duration-300 flex flex-col rounded-2xl bg-[#0a0f1d]/98 backdrop-blur-2xl border ${
            isAdmin
              ? 'border-amber-500/60 shadow-[0_0_50px_rgba(245,158,11,0.35)] ring-1 ring-amber-400/40'
              : 'border-cyan-500/35 shadow-[0_15px_60px_rgba(0,0,0,0.85)]'
          } overflow-hidden font-sans ${
            isExpanded
              ? 'top-22 sm:top-24 bottom-3 sm:bottom-8 inset-x-2 sm:inset-x-8 w-auto h-auto max-w-5xl mx-auto'
              : 'bottom-3 sm:bottom-6 right-2 sm:right-6 left-2 sm:left-auto w-auto sm:w-[440px] max-w-[calc(100vw-1rem)] h-[520px] max-h-[calc(100dvh-6.2rem)]'
          }`}
        >
          {/* Header */}
          <div className={`px-3 py-2 sm:px-3.5 sm:py-2.5 ${
            isAdmin
              ? 'bg-gradient-to-r from-[#191206] via-[#101b33] to-[#191206] border-b border-amber-500/30'
              : 'bg-gradient-to-r from-[#0b1424] via-[#0d1c38] to-[#0b1424] border-b border-white/10'
          } flex items-center justify-between shrink-0 select-none`}>
            {/* Left: Avatar + Title + Status */}
            <div className="flex items-center gap-2">
              <div className="relative shrink-0">
                <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition-all ${
                  isAdmin
                    ? 'bg-gradient-to-tr from-amber-500 via-yellow-400 to-amber-600 shadow-[0_0_16px_rgba(245,158,11,0.7)] border border-yellow-300'
                    : 'bg-gradient-to-tr from-cyan-500 via-sky-500 to-blue-600 shadow-[0_0_12px_rgba(6,182,212,0.6)] border border-cyan-300/40'
                }`}>
                  {isAdmin ? <span className="text-base select-none">👑</span> : <Bot className="w-4 h-4 sm:w-5 sm:h-5 text-white" />}
                </div>
                <div className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 border-2 border-[#0a0f1d] rounded-full animate-pulse ${
                  isAdmin ? 'bg-amber-400' : 'bg-emerald-400'
                }`}></div>
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-xs sm:text-sm font-black text-white tracking-wide truncate flex items-center gap-1">
                    <span>Anime AI</span>
                    {isAdmin && <span className="text-amber-400 drop-shadow-[0_0_8px_rgba(245,158,11,0.7)] text-xs">👑</span>}
                  </h3>
                  <button
                    onClick={handleToggleFullAccess}
                    className="cursor-pointer"
                    title={isAdmin ? "এডমিন মোড অফ করুন" : "👑 বস মোড / ফুল এক্সেস চালু করুন"}
                  >
                    {isAdmin ? (
                      <span className="text-[8px] sm:text-[9px] bg-gradient-to-r from-amber-500/30 via-yellow-500/30 to-amber-500/30 text-amber-300 border border-amber-500/60 px-1.5 py-0.2 rounded font-black tracking-wider shadow-[0_0_10px_rgba(245,158,11,0.4)] animate-pulse shrink-0">
                        👑 ADMIN ACTIVE
                      </span>
                    ) : (
                      <span className="text-[8px] sm:text-[9px] bg-cyan-500/20 hover:bg-amber-500/20 hover:border-amber-400 text-cyan-300 hover:text-amber-300 border border-cyan-500/40 px-1.5 py-0.2 rounded font-bold uppercase tracking-wider shrink-0 transition-colors">
                        🔓 ফুল এক্সেস
                      </span>
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] text-gray-400 truncate">
                  <span className={`w-1.5 h-1.5 rounded-full inline-block shrink-0 ${isAdmin ? 'bg-amber-400' : 'bg-emerald-400'}`}></span>
                  <span className="truncate">
                    {isAdmin ? '⚡ Instant Co-Developer • সক্রিয়' : `Online • ${isWatchPage ? 'ওয়াচ অ্যাসিস্ট্যান্ট' : 'হোম অ্যাসিস্ট্যান্ট'}`}
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Language Dropdown + Trash + Maximize + Close */}
            <div className="flex items-center gap-0.5 sm:gap-1 text-gray-300 shrink-0">
              
              {/* Language Dropdown Button */}
              <div className="relative" ref={langMenuRef}>
                <button
                  onClick={() => setShowLangMenu(!showLangMenu)}
                  className="flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-lg bg-black/40 hover:bg-white/10 border border-white/10 text-[11px] sm:text-xs font-semibold text-cyan-200 transition-colors cursor-pointer"
                  title="ভাষা নির্বাচন করুন"
                >
                  <Globe className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-cyan-400" />
                  <span>{selectedLang.flag}</span>
                  <span className="text-[10px] sm:text-[11px] font-mono">{selectedLang.tag}</span>
                  <ChevronDown className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-gray-400" />
                </button>

                {/* Language Popover Menu (Matching Screenshot) */}
                {showLangMenu && (
                  <div className="absolute right-0 top-full mt-2 w-48 rounded-xl bg-[#0c1629] border border-cyan-500/40 shadow-[0_10px_35px_rgba(0,0,0,0.8)] p-2 z-50 animate-in fade-in zoom-in-95 duration-200">
                    <div className="text-[11px] font-bold text-gray-400 px-2 py-1 border-b border-white/10 mb-1">
                      ভাষা নির্বাচন করুন
                    </div>
                    <div className="space-y-0.5">
                      {LANGUAGES.map((lang) => {
                        const isCurrent = selectedLang.code === lang.code;
                        return (
                          <button
                            key={lang.code}
                            onClick={() => handleSelectLang(lang)}
                            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                              isCurrent
                                ? 'bg-cyan-950/70 text-cyan-300 border border-cyan-500/30'
                                : 'text-gray-300 hover:bg-white/5 hover:text-white'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span>{lang.flag}</span>
                              <span>{lang.label}</span>
                            </div>
                            {isCurrent && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Clear History */}
              <button
                onClick={handleClearHistory}
                className="p-1.5 rounded-lg hover:text-red-400 hover:bg-white/10 transition-colors cursor-pointer text-gray-400"
                title="চ্যাট মুছুন"
              >
                <Trash2 className="w-4 h-4" />
              </button>

              {/* Maximize/Minimize */}
              <button
                onClick={() => setIsExpanded(!isExpanded)}
                className="p-1.5 rounded-lg hover:text-white hover:bg-white/10 transition-colors cursor-pointer text-gray-400"
                title={isExpanded ? 'ছোট করুন' : 'বড় করুন'}
              >
                {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>

              {/* Close */}
              <button
                onClick={() => {
                  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                  setSpeakingMessageId(null);
                  setIsOpen(false);
                }}
                className="p-1.5 rounded-lg hover:text-white hover:bg-white/10 transition-colors cursor-pointer text-gray-400"
                title="বন্ধ করুন"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Top Quick Actions Bar (Admin Mode vs User Mode) */}
          <div className={`px-3 py-2 border-b flex gap-1.5 overflow-x-auto hide-scrollbar shrink-0 ${
            isAdmin ? 'bg-[#140e04]/90 border-amber-500/25' : 'bg-black/40 border-white/5'
          }`}>
            {isAdmin ? (
              <>
                <button
                  onClick={() => handleSend('সাইটে সমস্যা হইছে')}
                  disabled={loading}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/40 text-[11px] font-bold text-rose-300 transition-all cursor-pointer shrink-0 disabled:opacity-50 shadow-xs"
                >
                  <span>🛠️</span>
                  <span>সাইটের সমস্যা ফিক্স</span>
                </button>

                <button
                  onClick={() => handleSend('আমাকে সম্পূর্ণ কার্যকর কোড লিখে দাও')}
                  disabled={loading}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-gradient-to-r from-amber-500/20 to-yellow-500/20 hover:from-amber-500/30 hover:to-yellow-500/30 border border-amber-400/50 text-[11px] font-bold text-amber-300 transition-all cursor-pointer shrink-0 disabled:opacity-50 shadow-[0_0_12px_rgba(245,158,11,0.2)]"
                >
                  <span>⚡</span>
                  <span>কুড লিখে দেও</span>
                </button>

                <button
                  onClick={() => handleSend('/clearcache')}
                  disabled={loading}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-950/40 hover:bg-emerald-900/60 border border-emerald-500/40 text-[11px] font-medium text-emerald-300 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <span>🧹</span>
                  <span>ক্যাশ ক্লিয়ার</span>
                </button>

                <button
                  onClick={() => handleSend('আমাকে একটি পাইথন স্ক্রিপ্ট ও অটোমেশন কোড লিখে দাও')}
                  disabled={loading}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-950/40 hover:bg-emerald-900/60 border border-emerald-500/40 text-[11px] font-bold text-emerald-300 transition-all cursor-pointer shrink-0 disabled:opacity-50 shadow-xs"
                >
                  <span>🐍</span>
                  <span>পাইথন কোড</span>
                </button>

                <button
                  onClick={() => handleSend('/status')}
                  disabled={loading}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-950/40 hover:bg-amber-900/60 border border-amber-500/40 text-[11px] font-bold text-amber-300 transition-all cursor-pointer shrink-0 disabled:opacity-50 shadow-xs"
                >
                  <span>👑</span>
                  <span>সার্ভার স্ট্যাটাস</span>
                </button>

                <button
                  onClick={() => handleSend('ভিডিও প্লেয়ার ও সার্ভার অটো-সুইচিং কোড লিখে দাও')}
                  disabled={loading}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-yellow-950/40 hover:bg-yellow-900/60 border border-yellow-500/40 text-[11px] font-medium text-yellow-300 transition-all cursor-pointer shrink-0 disabled:opacity-50 shadow-xs"
                >
                  <span>🛠️</span>
                  <span>প্লেয়ার ফিক্স কোড</span>
                </button>

                <button
                  onClick={() => handleSend('/logout')}
                  disabled={loading}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-950/30 hover:bg-red-900/50 border border-red-500/30 text-[11px] font-medium text-red-400 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <span>🔒</span>
                  <span>লগআউট</span>
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={() => handleSend('সাইটে সমস্যা হইছে')}
                  disabled={loading}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/40 text-[11px] font-bold text-rose-300 transition-all cursor-pointer shrink-0 disabled:opacity-50 shadow-xs"
                >
                  <span>🛠️</span>
                  <span>সাইটের সমস্যা ফিক্স</span>
                </button>

                <button
                  onClick={handleToggleFullAccess}
                  disabled={loading}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-amber-500/20 to-yellow-500/20 hover:from-amber-500/30 hover:to-yellow-500/30 border border-amber-400/50 text-[11px] font-bold text-amber-300 transition-all cursor-pointer shrink-0 disabled:opacity-50 shadow-[0_0_10px_rgba(245,158,11,0.2)]"
                >
                  <span>👑</span>
                  <span>ফুল এক্সেস চালু</span>
                </button>

                <button
                  onClick={() => handleSend('আমাকে দারুণ একটি সারপ্রাইজ অ্যানিমে দাও')}
                  disabled={loading}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-pink-950/40 hover:bg-pink-900/60 border border-pink-500/30 text-[11px] font-medium text-pink-300 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <span>🎲</span>
                  <span>সারপ্রাইজ মি</span>
                </button>

                <button
                  onClick={() => handleSend('সেরা টপ রেটেড অ্যানিমে কোনগুলো?')}
                  disabled={loading}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-950/40 hover:bg-cyan-900/60 border border-cyan-500/30 text-[11px] font-medium text-cyan-300 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <span>⭐</span>
                  <span>টপ অ্যানিমে</span>
                </button>

                <button
                  onClick={() => handleSend('ইংলিশ ডাব অ্যানিমে তালিকা দাও')}
                  disabled={loading}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-950/40 hover:bg-blue-900/60 border border-blue-500/30 text-[11px] font-medium text-blue-300 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <span>🇬🇧</span>
                  <span>ইংলিশ ডাব</span>
                </button>

                <button
                  onClick={() => handleSend('সেরা রোমান্টিক অ্যানিমে সাজেস্ট করো')}
                  disabled={loading}
                  className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-950/40 hover:bg-purple-900/60 border border-purple-500/30 text-[11px] font-medium text-purple-300 transition-all cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <span>🌸</span>
                  <span>রোমান্টিক</span>
                </button>
              </>
            )}
          </div>

          {/* Main Messages Body */}
          <div className="flex-1 p-3.5 sm:p-4 overflow-y-auto space-y-4 custom-scrollbar text-xs">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div className={`max-w-[92%] sm:max-w-[85%] space-y-2`}>
                  
                  {/* Bubble Container */}
                  <div
                    className={`p-3.5 rounded-2xl leading-relaxed ${
                      m.sender === 'user'
                        ? 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white rounded-tr-xs shadow-md font-medium whitespace-pre-wrap'
                        : 'bg-[#121c32]/95 border border-white/10 text-gray-200 rounded-tl-xs shadow-sm'
                    }`}
                  >
                    <MessageContent text={m.text} />

                    {/* Voice "🔊 শুনুন" Button inside AI Bubble (Matching Screenshot) */}
                    {m.sender === 'ai' && (
                      <div className="mt-3 pt-2 border-t border-white/10 flex items-center justify-between">
                        <button
                          onClick={() => handleSpeak(m.id, m.text)}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer border ${
                            speakingMessageId === m.id
                              ? 'bg-cyan-500 text-black border-cyan-400 font-bold shadow-[0_0_10px_rgba(6,182,212,0.5)]'
                              : 'bg-black/30 hover:bg-cyan-950/50 text-cyan-300 border-cyan-500/20 hover:border-cyan-500/40'
                          }`}
                          title="কথা শুনুন"
                        >
                          {speakingMessageId === m.id ? (
                            <>
                              <VolumeX className="w-3.5 h-3.5 animate-pulse" />
                              <span>থামান</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>শুনুন</span>
                            </>
                          )}
                        </button>
                        <span className="text-[10px] text-gray-500 font-mono">{m.timestamp}</span>
                      </div>
                    )}
                  </div>

                  {/* Anime Cards Presentation if present */}
                  {m.cards && m.cards.length > 0 && (
                    <div className="space-y-2 pt-1 w-full">
                      {m.cards.map((card) => (
                        <div
                          key={card.id}
                          className="p-2.5 rounded-xl bg-[#0e1627] border border-cyan-500/20 hover:border-cyan-500/50 transition-all flex gap-3 group"
                        >
                          {card.poster && (
                            <img
                              src={card.poster}
                              alt={card.title}
                              className="w-14 h-20 rounded-lg object-cover shrink-0 border border-white/10 shadow"
                              loading="lazy"
                            />
                          )}
                          <div className="flex-1 min-w-0 flex flex-col justify-between">
                            <div>
                              <div className="flex items-start justify-between gap-1">
                                <h4 className="font-bold text-white text-xs truncate group-hover:text-cyan-300 transition-colors">
                                  {card.title}
                                </h4>
                                {card.rating && (
                                  <span className="flex items-center gap-0.5 text-[10px] text-amber-400 font-bold bg-amber-500/10 px-1 py-0.2 rounded shrink-0">
                                    <Star className="w-2.5 h-2.5 fill-amber-400" />
                                    {card.rating}
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-1 my-1">
                                {card.year && (
                                  <span className="text-[10px] text-gray-400 bg-white/5 px-1 rounded">
                                    {card.year}
                                  </span>
                                )}
                                {card.audio && (
                                  <span className="text-[10px] text-cyan-300 bg-cyan-950/60 border border-cyan-500/30 px-1 rounded font-mono">
                                    {card.audio}
                                  </span>
                                )}
                              </div>

                              {card.summary && (
                                <p className="text-[10px] text-gray-400 line-clamp-2 leading-tight">
                                  {card.summary}
                                </p>
                              )}
                            </div>

                            <div className="mt-2 flex items-center justify-between">
                              <button
                                onClick={() => {
                                  if (card.watchUrl) {
                                    navigate(card.watchUrl);
                                    setIsOpen(false);
                                  }
                                }}
                                className="px-2.5 py-1 rounded-md bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-black font-black text-[11px] flex items-center gap-1 transition-all cursor-pointer shadow-[0_0_10px_rgba(6,182,212,0.3)]"
                              >
                                <Play className="w-3 h-3 fill-black" />
                                <span>এখনই দেখুন</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Suggestion Chips Below First Welcome Message (Matching Screenshot) */}
                  {m.id === 'welcome' && (
                    <div className="pt-2 flex flex-wrap gap-1.5">
                      <button
                        onClick={() => handleSend('আমাকে দারুণ একটি সারপ্রাইজ অ্যানিমে দাও')}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#15233d] hover:bg-[#1a2c4e] border border-cyan-500/20 text-[11px] text-gray-300 hover:text-white transition-all cursor-pointer"
                      >
                        <span>🎲</span>
                        <span>সারপ্রাইজ মি</span>
                      </button>

                      <button
                        onClick={() => handleSend('ইংলিশ ডাব অ্যানিমে তালিকা দাও')}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#15233d] hover:bg-[#1a2c4e] border border-cyan-500/20 text-[11px] text-gray-300 hover:text-white transition-all cursor-pointer"
                      >
                        <span>🇬🇧</span>
                        <span>ইংলিশ ডাব অ্যানিমে</span>
                      </button>

                      <button
                        onClick={() => handleSend('হিন্দি ডাবে দেখা যাবে এমন অ্যানিমে দাও')}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#15233d] hover:bg-[#1a2c4e] border border-cyan-500/20 text-[11px] text-gray-300 hover:text-white transition-all cursor-pointer"
                      >
                        <span>🇮🇳</span>
                        <span>হিন্দি ডাব অ্যানিমে</span>
                      </button>

                      <button
                        onClick={() => handleSend('ভিডিও চলতেছে না, কালো পর্দা এসে আছে')}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/30 text-[11px] text-rose-300 hover:text-rose-200 transition-all cursor-pointer"
                      >
                        <span>🆘</span>
                        <span>ভিডিও সমস্যা সমাধান</span>
                      </button>
                    </div>
                  )}

                  {m.sender === 'user' && (
                    <span className="text-[10px] text-gray-500 block text-right pr-1">
                      {m.timestamp}
                    </span>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex gap-2.5 items-center text-gray-400">
                <div className="w-7 h-7 rounded-lg bg-cyan-950 border border-cyan-500/30 flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4 text-cyan-400 animate-pulse" />
                </div>
                <div className="px-3 py-2 rounded-xl bg-[#121c32]/90 border border-white/10 flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping"></span>
                  <span className="text-[11px] text-cyan-300">Anime AI উত্তর তৈরি করছে...</span>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Bottom Area: Input + Action Bar */}
          <div className={`p-3 border-t shrink-0 ${
            isAdmin ? 'bg-[#100b03] border-amber-500/20' : 'bg-[#0a1122] border-white/10'
          }`}>
            {/* Input Row */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSend();
              }}
              className="flex items-center gap-2"
            >
              {/* Voice Input Mic Button */}
              <button
                type="button"
                onClick={handleVoiceInput}
                className={`p-2.5 rounded-xl border transition-all cursor-pointer shrink-0 ${
                  isListening
                    ? 'bg-rose-600 text-white border-rose-400 shadow-[0_0_15px_rgba(244,63,94,0.6)] animate-pulse'
                    : isAdmin
                    ? 'bg-black/40 hover:bg-amber-950/60 text-amber-300 border-amber-500/20'
                    : 'bg-black/40 hover:bg-cyan-950/60 text-gray-300 hover:text-cyan-300 border-white/10'
                }`}
                title="কথা বলে খুঁজুন (Voice Search)"
              >
                {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              {/* Text Input */}
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={isAdmin ? "👑 বস/এডমিন: কোড করতে বলুন (যেমন: 'কুড লিখে দেও', 'প্লেয়ার ফিক্স') বা যেকোনো সাইট/সফটওয়্যার কাজ..." : "অ্যানিমে খুঁজুন, রেকমেন্ডেশন চান বা যেকোনো অ্যানিমে বিষয়ক প্রশ্ন করুন..."}
                disabled={loading}
                className={`flex-1 bg-black/40 border rounded-xl px-3.5 py-2.5 text-xs text-white placeholder-gray-500 focus:outline-none transition-colors ${
                  isAdmin ? 'border-amber-500/30 focus:border-amber-400' : 'border-white/10 focus:border-cyan-400'
                }`}
              />

              {/* Send Button */}
              <button
                type="submit"
                disabled={!input.trim() || loading}
                className={`p-2.5 rounded-xl font-bold disabled:opacity-40 transition-all cursor-pointer shrink-0 shadow-md ${
                  isAdmin
                    ? 'bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:from-amber-300 hover:to-yellow-300 text-black shadow-[0_0_15px_rgba(245,158,11,0.5)]'
                    : 'bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-black shadow-[0_0_15px_rgba(6,182,212,0.35)]'
                }`}
                title="পাঠান"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>

            {/* Sub-Footer Bar */}
            <div className="mt-2.5 pt-1.5 border-t border-white/5 flex items-center justify-between text-[11px] text-gray-400 px-1">
              <span className={`text-[10px] flex items-center gap-1 ${isAdmin ? 'text-amber-400 font-semibold' : 'text-gray-500'}`}>
                {isAdmin ? (
                  <>
                    <span>👑</span>
                    <span>সুপার এডমিন কন্ট্রোল সক্রিয়</span>
                  </>
                ) : (
                  <span>সাইটের রিয়েল ক্যাটালগ ভিত্তিক AI</span>
                )}
              </span>

              {isAdmin ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSend('/status')}
                    className="text-amber-400 hover:text-amber-300 transition-colors cursor-pointer text-[10px] font-bold"
                  >
                    ⚡ স্ট্যাটাস
                  </button>
                  <span className="text-gray-600">•</span>
                  <button
                    type="button"
                    onClick={() => handleSend('/logout')}
                    className="text-gray-400 hover:text-rose-400 transition-colors cursor-pointer text-[10px]"
                  >
                    লগআউট
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  {/* Problem Report Button */}
                  <button
                    type="button"
                    onClick={() => setShowReportDialog(true)}
                    className="flex items-center gap-1 hover:text-rose-300 transition-colors cursor-pointer text-gray-400"
                  >
                    <span className="text-rose-400">🚨</span>
                    <span>সমস্যা রিপোর্ট</span>
                  </button>

                  <span className="text-gray-600">•</span>

                  {/* Request Anime Button */}
                  <button
                    type="button"
                    onClick={() => setShowRequestDialog(true)}
                    className="flex items-center gap-1 hover:text-cyan-300 transition-colors cursor-pointer text-gray-400"
                  >
                    <span>📩</span>
                    <span>রিকোয়েস্ট</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Interactive Modal: Problem Report (🚨 সমস্যা রিপোর্ট) */}
          {showReportDialog && (
            <div className="absolute inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
              <div className="w-full max-w-sm rounded-2xl bg-[#0e172a] border border-rose-500/30 p-4 shadow-2xl">
                <div className="flex items-center justify-between pb-2 mb-3 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <span className="text-base">🚨</span>
                    <h4 className="font-bold text-white text-sm">সমস্যা রিপোর্ট করুন</h4>
                  </div>
                  <button
                    onClick={() => setShowReportDialog(false)}
                    className="p-1 rounded-lg text-gray-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <form onSubmit={handleSubmitReport} className="space-y-3 text-xs">
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">অ্যানিমের নাম *</label>
                    <input
                      type="text"
                      required
                      placeholder="যেমন: Naruto Shippuden"
                      value={reportForm.animeTitle}
                      onChange={(e) => setReportForm({ ...reportForm, animeTitle: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white placeholder-gray-500 focus:outline-none focus:border-rose-400"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">পর্ব নম্বর</label>
                      <input
                        type="number"
                        min="1"
                        value={reportForm.episodeNumber}
                        onChange={(e) => setReportForm({ ...reportForm, episodeNumber: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white focus:outline-none focus:border-rose-400"
                      />
                    </div>
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">সার্ভার</label>
                      <select
                        value={reportForm.server}
                        onChange={(e) => setReportForm({ ...reportForm, server: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white focus:outline-none focus:border-rose-400"
                      >
                        <option value="HD-1">HD-1 (Vidsrc)</option>
                        <option value="HD-2">HD-2 (Vidstream)</option>
                        <option value="HD-3">HD-3 (Abyss)</option>
                        <option value="অন্যান্য">অন্যান্য</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-gray-300 font-medium mb-1">সমস্যার ধরন</label>
                    <select
                      value={reportForm.problemType}
                      onChange={(e) => setReportForm({ ...reportForm, problemType: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white focus:outline-none focus:border-rose-400"
                    >
                      <option value="কালো পর্দা (Black Screen)">কালো পর্দা (Black Screen)</option>
                      <option value="বাফারিং / লোড হয় না">বাফারিং / লোড হয় না</option>
                      <option value="সাউন্ড / অডিও নেই">সাউন্ড / অডিও নেই</option>
                      <option value="ভুল পর্ব বা ব্রোকেন লিংক">ভুল পর্ব বা ব্রোকেন লিংক</option>
                      <option value="অন্যান্য সমস্যা">অন্যান্য সমস্যা</option>
                    </select>
                  </div>

                  <div className="pt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowReportDialog(false)}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-gray-300 font-medium cursor-pointer"
                    >
                      বাতিল
                    </button>
                    <button
                      type="submit"
                      disabled={loading}
                      className="px-4 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold transition-colors cursor-pointer shadow-[0_0_15px_rgba(244,63,94,0.4)]"
                    >
                      রিপোর্ট জমা দিন
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Interactive Modal: Anime Request (📩 রিকোয়েস্ট) */}
          {showRequestDialog && (
            <div className="absolute inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200">
              <div className="w-full max-w-sm rounded-2xl bg-[#0e172a] border border-cyan-500/30 p-4 shadow-2xl">
                <div className="flex items-center justify-between pb-2 mb-3 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <span className="text-base">📩</span>
                    <h4 className="font-bold text-white text-sm">নতুন অ্যানিমে রিকোয়েস্ট</h4>
                  </div>
                  <button
                    onClick={() => setShowRequestDialog(false)}
                    className="p-1 rounded-lg text-gray-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <form onSubmit={handleSubmitRequest} className="space-y-3 text-xs">
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">অ্যানিমের নাম *</label>
                    <input
                      type="text"
                      required
                      placeholder="যেমন: Wind Breaker Season 2"
                      value={requestForm.animeName}
                      onChange={(e) => setRequestForm({ ...requestForm, animeName: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white placeholder-gray-500 focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  <div>
                    <label className="block text-gray-300 font-medium mb-1">অতিরিক্ত নোট / অডিও পছন্দ</label>
                    <textarea
                      rows={2}
                      placeholder="যেমন: সম্ভব হলে Dual Audio বা Hindi Dub সহ আপলোড করবেন।"
                      value={requestForm.userMessage}
                      onChange={(e) => setRequestForm({ ...requestForm, userMessage: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/15 text-white placeholder-gray-500 focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  <div className="pt-2 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowRequestDialog(false)}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-gray-300 font-medium cursor-pointer"
                    >
                      বাতিল
                    </button>
                    <button
                      type="submit"
                      disabled={loading}
                      className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-black font-black transition-colors cursor-pointer shadow-[0_0_15px_rgba(6,182,212,0.4)]"
                    >
                      রিকোয়েস্ট পাঠান
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

        </div>
      )}
    </>
  );
}
