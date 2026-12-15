// @ts-nocheck
export interface AnimeAiCard {
  id: string;
  title: string;
  year?: string;
  rating?: string;
  genres?: string[];
  audio?: string;
  summary?: string;
  poster?: string;
  watchUrl?: string;
}

export interface AnimeAiResponse {
  success: boolean;
  text: string;
  cards?: AnimeAiCard[];
  actionExecuted?: string;
  adminAuth?: {
    isAdmin: boolean;
    email: string;
  };
  error?: string;
}

export async function sendAnimeAiChat(
  message: string,
  conversationHistory: any[] = [],
  context: any = {},
  language: string = 'bn'
): Promise<AnimeAiResponse> {
  const res = await fetch('/api/anime-ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, conversationHistory, context, language })
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error(errData.error || `Request failed with HTTP ${res.status}`);
  }

  return res.json();
}

export async function requestAnimeTitle(animeName: string, userMessage: string = ''): Promise<any> {
  const res = await fetch('/api/anime-ai/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ animeName, userMessage })
  });
  return res.json();
}

export async function reportBrokenVideo(
  animeTitle: string,
  episodeNumber?: number,
  server?: string,
  problemType?: string
): Promise<any> {
  const res = await fetch('/api/anime-ai/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ animeTitle, episodeNumber, server, problemType })
  });
  return res.json();
}
