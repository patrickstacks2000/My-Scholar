import type { KuzipaMode } from './kuzipa';
import type { MatchedResourceResult } from './kuzipa';
import type { GroundingSource } from './grounding';

export interface KuzipaThread {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface KuzipaStoredMessage {
  id: string;
  threadId: string;
  role: 'user' | 'model';
  mode: KuzipaMode;
  text: string;
  providerLabel?: string;
  matchedResources?: MatchedResourceResult[];
  groundingSources?: GroundingSource[];
  webSearchQueries?: string[];
  attachmentSummary?: {
    name: string;
    sizeBytes: number;
    kind: 'image' | 'pdf' | 'text';
    previewUrl?: string;
  };
  createdAt: string;
}

const THREADS_STORAGE_PREFIX = 'myscholar_kuzipa_threads_';
const MESSAGES_STORAGE_PREFIX = 'myscholar_kuzipa_messages_';

const memoryStore = new Map<string, string>();

export function getStoredThreads(userId: string): KuzipaThread[] {
  const key = `${THREADS_STORAGE_PREFIX}${userId}`;
  try {
    const raw =
      typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(key)
        : memoryStore.get(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as KuzipaThread[];
  } catch {
    return [];
  }
}

export function saveStoredThreads(userId: string, threads: KuzipaThread[]): void {
  const key = `${THREADS_STORAGE_PREFIX}${userId}`;
  const serialized = JSON.stringify(threads);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, serialized);
    }
  } catch {
    // ignore
  }
  memoryStore.set(key, serialized);
}

export function getStoredMessages(userId: string, threadId: string): KuzipaStoredMessage[] {
  const key = `${MESSAGES_STORAGE_PREFIX}${userId}_${threadId}`;
  try {
    const raw =
      typeof window !== 'undefined' && window.localStorage
        ? window.localStorage.getItem(key)
        : memoryStore.get(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as KuzipaStoredMessage[];
  } catch {
    return [];
  }
}

export function saveStoredMessages(
  userId: string,
  threadId: string,
  messages: KuzipaStoredMessage[]
): void {
  const key = `${MESSAGES_STORAGE_PREFIX}${userId}_${threadId}`;
  const serialized = JSON.stringify(messages);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, serialized);
    }
  } catch {
    // ignore
  }
  memoryStore.set(key, serialized);
}

export function deleteStoredThread(userId: string, threadId: string): { threads: KuzipaThread[] } {
  const msgKey = `${MESSAGES_STORAGE_PREFIX}${userId}_${threadId}`;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(msgKey);
    }
  } catch {
    // ignore
  }
  memoryStore.delete(msgKey);

  const threads = getStoredThreads(userId).filter((t) => t.id !== threadId);
  saveStoredThreads(userId, threads);
  return { threads };
}

export function createNewThread(
  userId: string,
  initialTitle: string = 'New Study Chat'
): KuzipaThread {
  const now = new Date().toISOString();
  const thread: KuzipaThread = {
    id: `thread-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    userId,
    title: initialTitle.trim() || 'New Study Chat',
    createdAt: now,
    updatedAt: now,
  };
  const threads = [thread, ...getStoredThreads(userId)];
  saveStoredThreads(userId, threads);
  return thread;
}

export function updateThreadTitle(userId: string, threadId: string, title: string): KuzipaThread[] {
  const threads = getStoredThreads(userId).map((t) => {
    if (t.id === threadId) {
      return {
        ...t,
        title: title.trim().slice(0, 60) || t.title,
        updatedAt: new Date().toISOString(),
      };
    }
    return t;
  });
  saveStoredThreads(userId, threads);
  return threads;
}

export function formatRecentHistoryForAi(
  messages: Array<{ role: 'user' | 'model'; text: string; mode: KuzipaMode }>,
  currentMode: KuzipaMode,
  maxTurns: number = 8
): Array<{ role: 'user' | 'model'; text: string }> {
  return messages
    .filter((m) => m.mode === currentMode)
    .slice(-maxTurns)
    .map((m) => ({ role: m.role, text: m.text }));
}

export function exportStoredThreadsForUser(userId: string): Array<{
  thread: KuzipaThread;
  messages: KuzipaStoredMessage[];
}> {
  const threads = getStoredThreads(userId);
  return threads.map((thread) => ({
    thread,
    messages: getStoredMessages(userId, thread.id),
  }));
}

export function clearStoredThreadsForUser(userId: string): void {
  const threads = getStoredThreads(userId);
  for (const thread of threads) {
    const msgKey = `${MESSAGES_STORAGE_PREFIX}${userId}_${thread.id}`;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(msgKey);
      }
    } catch {
      // ignore
    }
    memoryStore.delete(msgKey);
  }
  const threadsKey = `${THREADS_STORAGE_PREFIX}${userId}`;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(threadsKey);
    }
  } catch {
    // ignore
  }
  memoryStore.delete(threadsKey);
}

