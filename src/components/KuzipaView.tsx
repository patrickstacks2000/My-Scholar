import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Plus,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { askKuzipa, checkKuzipaStatus, fetchAllAccessibleResources } from '../lib/supabase';
import {
  createNewThread,
  deleteStoredThread,
  formatRecentHistoryForAi,
  getStoredMessages,
  getStoredThreads,
  saveStoredMessages,
  updateThreadTitle,
  type KuzipaStoredMessage,
  type KuzipaThread,
} from '../utils/kuzipaThreads';
import {
  formatCategoryLabel,
  formatDurationSeconds,
  type Profile,
  type Resource,
} from '../utils/academic';
import {
  classifyAssignmentFile,
  extractSpeechRecognitionTranscript,
  formatFileSize,
  KUZIPA_ACCEPTED_EXTENSIONS,
  parseInlineMarkdownTokens,
  parseMarkdownBlocks,
  rankMatchingResources,
  type KuzipaAttachmentPayload,
  type KuzipaMode,
  type MarkdownInlineToken,
  type MatchedResourceResult,
} from '../utils/kuzipa';
import { stripMarkdownForSpeech } from '../utils/kuzipaVoice';
import { computeSubscriptionState } from '../utils/subscription';
import { extractPdfText } from '../utils/pdfExtractor';
import type { GroundingSource } from '../utils/grounding';
import { KuzipaLiveVoicePanel } from './KuzipaLiveVoicePanel';

function renderInlineMarkdown(text: string): React.ReactNode {
  const tokens: MarkdownInlineToken[] = parseInlineMarkdownTokens(text);
  if (tokens.length === 0) return text;

  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-slate-950">
            {token.text}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic text-slate-800">
            {token.text}
          </em>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="rounded bg-slate-200/75 px-1.5 py-0.5 text-[12px] font-mono text-slate-900 break-words"
          >
            {token.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={idx}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#1E3A5F] underline underline-offset-2 hover:text-[#162C49] break-all"
          >
            {token.text}
          </a>
        );
      case 'text':
      default:
        return <React.Fragment key={idx}>{token.text}</React.Fragment>;
    }
  });
}

function FormattedKuzipaMessage({ text }: { text: string }) {
  const blocks = parseMarkdownBlocks(text);
  if (blocks.length === 0) {
    return <p className="text-sm leading-relaxed break-words">{text}</p>;
  }

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-900 break-words min-w-0">
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading': {
            const headingClasses =
              block.level === 1
                ? 'font-display text-base font-semibold text-slate-950 pt-1 first:pt-0 leading-snug'
                : block.level === 2
                  ? 'font-display text-[15px] font-semibold text-slate-950 pt-1 first:pt-0 leading-snug'
                  : 'text-sm font-semibold text-slate-900 pt-0.5 first:pt-0 leading-snug';
            return (
              <h3 key={index} className={headingClasses}>
                {renderInlineMarkdown(block.text)}
              </h3>
            );
          }
          case 'unordered_list':
            return (
              <ul key={index} className="list-disc pl-5 space-y-1.5 leading-relaxed">
                {block.items.map((item, itemIdx) => (
                  <li key={itemIdx} className="pl-0.5 break-words">
                    {renderInlineMarkdown(item)}
                  </li>
                ))}
              </ul>
            );
          case 'ordered_list':
            return (
              <ol key={index} className="list-decimal pl-5 space-y-1.5 leading-relaxed">
                {block.items.map((item, itemIdx) => (
                  <li key={itemIdx} className="pl-0.5 break-words">
                    {renderInlineMarkdown(item)}
                  </li>
                ))}
              </ol>
            );
          case 'code_block':
            return (
              <pre
                key={index}
                className="rounded-lg bg-slate-900 text-slate-100 px-3.5 py-2.5 text-xs font-mono overflow-x-auto leading-relaxed"
              >
                <code>{block.code}</code>
              </pre>
            );
          case 'blockquote':
            return (
              <blockquote
                key={index}
                className="border-l-2 border-[#1E3A5F]/40 pl-3 text-slate-700 italic leading-relaxed"
              >
                {renderInlineMarkdown(block.text)}
              </blockquote>
            );
          case 'hr':
            return <hr key={index} className="border-slate-200 my-1" />;
          case 'paragraph':
          default:
            return (
              <p key={index} className="leading-relaxed break-words">
                {renderInlineMarkdown(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
}

interface KuzipaViewProps {
  profile: Profile;
}

interface PendingAttachment extends KuzipaAttachmentPayload {
  previewUrl?: string;
}

type KuzipaActiveTab = KuzipaMode | 'live_voice';

interface ChatMessage {
  id: string;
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
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function fileToBase64(file: File): Promise<{ dataUrl: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      if (commaIndex === -1) {
        reject(new Error('Could not read image file.'));
        return;
      }
      resolve({
        dataUrl: result,
        base64: result.slice(commaIndex + 1),
      });
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function KuzipaView({ profile }: KuzipaViewProps) {
  const [mode, setMode] = useState<KuzipaMode>('study_router');
  const [activeTab, setActiveTab] = useState<KuzipaActiveTab>('study_router');
  const [useGoogleSearch, setUseGoogleSearch] = useState(false);
  const [resources, setResources] = useState<Resource[]>([]);
  const [loadingResources, setLoadingResources] = useState(true);
  const [resourceError, setResourceError] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [threads, setThreads] = useState<KuzipaThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>('');
  const [sidebarOpen, setSidebarOpen] = useState(true);

  useEffect(() => {
    const loaded = getStoredThreads(profile.id);
    if (loaded.length > 0) {
      setThreads(loaded);
      setActiveThreadId(loaded[0].id);
    } else {
      const newT = createNewThread(profile.id, 'Study Session 1');
      setThreads([newT]);
      setActiveThreadId(newT.id);
    }
  }, [profile.id]);

  useEffect(() => {
    if (!activeThreadId) return;
    const storedMsgs = getStoredMessages(profile.id, activeThreadId);
    setMessages(
      storedMsgs.map((m) => ({
        id: m.id,
        role: m.role,
        mode: m.mode,
        text: m.text,
        providerLabel: m.providerLabel,
        matchedResources: m.matchedResources,
        groundingSources: m.groundingSources,
        webSearchQueries: m.webSearchQueries,
        attachmentSummary: m.attachmentSummary,
      }))
    );
  }, [activeThreadId, profile.id]);

  const persistCurrentMessages = (newMessages: ChatMessage[]) => {
    if (!activeThreadId) return;
    const stored: KuzipaStoredMessage[] = newMessages.map((m) => ({
      id: m.id,
      threadId: activeThreadId,
      role: m.role,
      mode: m.mode,
      text: m.text,
      providerLabel: m.providerLabel,
      matchedResources: m.matchedResources,
      groundingSources: m.groundingSources,
      webSearchQueries: m.webSearchQueries,
      attachmentSummary: m.attachmentSummary,
      createdAt: new Date().toISOString(),
    }));
    saveStoredMessages(profile.id, activeThreadId, stored);
  };

  const handleNewChat = () => {
    const newT = createNewThread(profile.id, 'New Study Chat');
    const updated = getStoredThreads(profile.id);
    setThreads(updated);
    setActiveThreadId(newT.id);
    setMessages([]);
    setChatError(null);
  };

  const handleDeleteThread = (e: React.MouseEvent, threadId: string) => {
    e.stopPropagation();
    const res = deleteStoredThread(profile.id, threadId);
    setThreads(res.threads);
    if (activeThreadId === threadId) {
      if (res.threads.length > 0) {
        setActiveThreadId(res.threads[0].id);
      } else {
        const fresh = createNewThread(profile.id, 'New Study Chat');
        setThreads([fresh]);
        setActiveThreadId(fresh.id);
        setMessages([]);
      }
    }
  };

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [liveVoiceConfigured, setLiveVoiceConfigured] = useState<boolean | null>(null);
  const [lastProviderLabel, setLastProviderLabel] = useState<string | null>(null);

  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [processingAttachment, setProcessingAttachment] = useState(false);
  const [attachmentNote, setAttachmentNote] = useState<string | null>(null);
  const [previewCitation, setPreviewCitation] = useState<MatchedResourceResult | null>(null);

  // Spoken Voice Kuzipa state
  const [isListening, setIsListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const sendingRef = useRef<boolean>(false);

  const subState = computeSubscriptionState(profile);
  const speechRecognitionSupported = Boolean(getSpeechRecognitionCtor());
  const speechSynthesisSupported =
    typeof window !== 'undefined' && 'speechSynthesis' in window;

  const stopSpeaking = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingMessageId(null);
  };

  const speakMessage = (messageId: string, rawText: string) => {
    if (!speechSynthesisSupported) {
      setVoiceNotice('Text-to-speech playback is not supported in this browser.');
      return;
    }

    const cleanText = stripMarkdownForSpeech(rawText);
    if (!cleanText) return;

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = 'en-GB';
    utterance.rate = 1.0;
    utterance.onend = () => {
      setSpeakingMessageId((current) => (current === messageId ? null : current));
    };
    utterance.onerror = () => {
      setSpeakingMessageId((current) => (current === messageId ? null : current));
    };
    setSpeakingMessageId(messageId);
    window.speechSynthesis.speak(utterance);
  };

  const handleToggleMicrophone = () => {
    setVoiceNotice(null);
    const RecognitionCtor = getSpeechRecognitionCtor();
    if (!RecognitionCtor) {
      setVoiceNotice(
        'Voice input is not supported in this browser (try Chrome or Edge), or microphone permission is unavailable. You can type your question below.'
      );
      return;
    }

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    try {
      const recognition = new RecognitionCtor();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'en-ZM';

      const basePrefix = input.trim() ? `${input.trim()} ` : '';

      recognition.onresult = (event) => {
        const transcript = extractSpeechRecognitionTranscript(event.results);
        if (!transcript) return;
        setInput(`${basePrefix}${transcript}`.replace(/\s+/g, ' ').trim());
      };

      recognition.onerror = (event) => {
        setIsListening(false);
        const code = event.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setVoiceNotice('Microphone access was denied. Enable mic permission or type your prompt.');
        } else if (code !== 'aborted') {
          setVoiceNotice(`Voice capture stopped (${code}). Please try again or type your prompt.`);
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
    } catch {
      setIsListening(false);
      setVoiceNotice('Could not start voice dictation in this browser. Type your question instead.');
    }
  };

  const loadResources = async () => {
    setLoadingResources(true);
    setResourceError(null);
    try {
      const rows = await fetchAllAccessibleResources();
      setResources(rows);
    } catch (err) {
      setResourceError(
        err instanceof Error ? err.message : 'Unable to sync optional study resources.'
      );
    } finally {
      setLoadingResources(false);
    }
  };

  useEffect(() => {
    let active = true;
    checkKuzipaStatus()
      .then((res) => {
        if (!active) return;
        setAiConfigured(res.configured);
        setLiveVoiceConfigured(
          typeof res.liveVoiceConfigured === 'boolean' ? res.liveVoiceConfigured : res.configured
        );
      })
      .catch(() => {
        if (!active) return;
        setAiConfigured(true);
        setLiveVoiceConfigured(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    loadResources();
  }, [profile.program_id, profile.subscription_tier]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, chatError]);

  useEffect(() => {
    if (!previewCitation) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewCitation(null);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [previewCitation]);

  const handleModeSwitch = (nextTab: KuzipaActiveTab) => {
    setActiveTab(nextTab);
    setChatError(null);
    if (nextTab === 'study_router' || nextTab === 'assignment_assistant') {
      setMode(nextTab);
      if (nextTab === 'study_router') {
        setPendingAttachment(null);
        setAttachmentNote(null);
      }
    }
  };

  const handleAttachFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setChatError(null);
    setAttachmentNote(null);

    const check = classifyAssignmentFile(file);
    if (!check.ok) {
      setChatError(check.error);
      return;
    }

    setProcessingAttachment(true);
    try {
      if (check.kind === 'image') {
        const { dataUrl, base64 } = await fileToBase64(file);
        setPendingAttachment({
          name: file.name,
          sizeBytes: file.size,
          mimeType: check.mimeType,
          kind: 'image',
          base64Data: base64,
          previewUrl: dataUrl,
        });
      } else if (check.kind === 'pdf') {
        const result = await extractPdfText(file);
        setPendingAttachment({
          name: file.name,
          sizeBytes: file.size,
          mimeType: check.mimeType,
          kind: 'pdf',
          extractedText: result.text,
          isLikelyScannedPdf: result.isLikelyScanned,
        });
        if (result.isLikelyScanned) {
          setAttachmentNote(
            `Scanned PDF detected (${result.pageCount} page${result.pageCount === 1 ? '' : 's'}). Very little selectable text was found—for best results, paste the prompt text or upload a photo/screenshot of the page.`
          );
        } else {
          setAttachmentNote(
            `Extracted text from ${result.pageCount} PDF page${result.pageCount === 1 ? '' : 's'} for Kuzipa guidance.`
          );
        }
      } else {
        const textContent = await file.text();
        setPendingAttachment({
          name: file.name,
          sizeBytes: file.size,
          mimeType: check.mimeType,
          kind: 'text',
          extractedText: textContent,
        });
      }
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Unable to process the selected attachment.'
      );
    } finally {
      setProcessingAttachment(false);
    }
  };

  const handleSend = async (overridePrompt?: string) => {
    const trimmed = (overridePrompt ?? input).trim();
    if (!trimmed && !(mode === 'assignment_assistant' && pendingAttachment)) {
      return;
    }
    if (sendingRef.current || sending || processingAttachment) return;

    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
    }

    const currentMode = mode;
    const activeAttachment = currentMode === 'assignment_assistant' ? pendingAttachment : null;

    const matched =
      currentMode === 'study_router' && resources.length > 0
        ? rankMatchingResources(resources, trimmed, 3)
        : [];

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      mode: currentMode,
      text:
        trimmed ||
        (activeAttachment
          ? `Please help me understand how to approach "${activeAttachment.name}".`
          : ''),
      attachmentSummary: activeAttachment
        ? {
            name: activeAttachment.name,
            sizeBytes: activeAttachment.sizeBytes,
            kind: activeAttachment.kind,
            previewUrl: activeAttachment.previewUrl,
          }
        : undefined,
    };

    const recentHistory = formatRecentHistoryForAi(messages, currentMode, 8);

    sendingRef.current = true;
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    persistCurrentMessages(nextMessages);

    // Auto-title thread if it's the first turn or default title
    const currentThread = threads.find((t) => t.id === activeThreadId);
    if (
      currentThread &&
      (currentThread.title === 'New Study Chat' ||
        currentThread.title === 'Study Session 1' ||
        currentThread.title.startsWith('Thread'))
    ) {
      const newTitle = trimmed.slice(0, 45) || 'Study Session';
      const updatedThreads = updateThreadTitle(profile.id, activeThreadId, newTitle);
      setThreads(updatedThreads);
    }

    if (!overridePrompt) setInput('');
    setPendingAttachment(null);
    setAttachmentNote(null);
    setChatError(null);
    setLastFailedPrompt(null);
    setSending(true);

    try {
      let configured = aiConfigured;
      if (configured === null || configured === false) {
        try {
          const status = await checkKuzipaStatus();
          configured = status.configured;
          setAiConfigured(configured);
        } catch {
          configured = true;
        }
      }

      if (configured === false) {
        throw new Error(
          'Kuzipa AI is not configured on the server yet. Add GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in server Secrets.'
        );
      }

      const { reply, providerLabel, groundingSources, webSearchQueries } = await askKuzipa({
        mode: currentMode,
        message: trimmed,
        history: recentHistory,
        matchedResources: matched.map((m) => ({
          id: m.resource.id,
          title: m.resource.title,
          course_code: m.resource.course_code,
          academic_year: m.resource.academic_year,
          category: m.resource.category,
          excerpt: m.excerpt,
          extracted_text: m.resource.extracted_text ?? null,
        })),
        attachment: activeAttachment
          ? {
              name: activeAttachment.name,
              mimeType: activeAttachment.mimeType,
              kind: activeAttachment.kind,
              extractedText: activeAttachment.extractedText,
              isLikelyScannedPdf: activeAttachment.isLikelyScannedPdf,
              base64Data: activeAttachment.base64Data,
            }
          : null,
        useGoogleSearch,
      });

      if (providerLabel) {
        setLastProviderLabel(providerLabel);
      }

      const assistantMsg: ChatMessage = {
        id: `kuzipa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'model',
        mode: currentMode,
        text: reply,
        providerLabel,
        matchedResources: currentMode === 'study_router' ? matched : undefined,
        groundingSources,
        webSearchQueries,
      };
      const finalMessages = [...nextMessages, assistantMsg];
      setMessages(finalMessages);
      persistCurrentMessages(finalMessages);

      if (autoSpeakReplies && speechSynthesisSupported) {
        speakMessage(assistantMsg.id, reply);
      }
    } catch (err) {
      setLastFailedPrompt(userMsg.text);
      setChatError(
        err instanceof Error ? err.message : 'Kuzipa could not respond right now.'
      );
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  };

  const firstCourseCode = resources.find((r) => r.course_code)?.course_code;
  const starterPrompts =
    mode === 'study_router'
      ? [
          'Explain the difference between nominal GDP and real GDP with a simple example.',
          firstCourseCode
            ? `Quiz me on key exam topics for ${firstCourseCode} or build a study plan.`
            : 'Build me a focused 7-day study and exam revision plan.',
          'Walk me through solving a quadratic equation step-by-step.',
        ]
      : [
          'Break down my assignment question and suggest a clear essay outline.',
          'Explain the core method for this problem using a similar practice example.',
          'Check my understanding of the main theory required for this task.',
        ];

  return (
    <div className="space-y-5 min-w-0">
      {/* Header & Mode Switcher */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 min-w-0">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 leading-tight">
                Kuzipa
              </h1>
              <span className="text-xs font-medium text-slate-500 leading-normal">
                General AI &amp; Study Assistant
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 leading-normal">
              <span
                className={
                  subState.isAccessExpired
                    ? 'font-medium text-red-700'
                    : subState.isTrialActive
                    ? 'font-medium text-amber-800'
                    : 'font-medium text-slate-800'
                }
              >
                {subState.topBarBadgeLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {loadingResources
                  ? 'Syncing optional study notes…'
                  : resources.length > 0
                    ? `${resources.length} study ${resources.length === 1 ? 'note' : 'notes'} ready (optional context)`
                    : 'General AI & Study Mode ready'}
              </span>
              {lastProviderLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-500 truncate max-w-full">
                    Last reply: {lastProviderLabel}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {activeTab !== 'live_voice' && (
              <>
                <button
                  type="button"
                  aria-pressed={useGoogleSearch}
                  onClick={() => setUseGoogleSearch((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    useGoogleSearch
                      ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Web Search</span>
                </button>

                <button
                  type="button"
                  aria-pressed={autoSpeakReplies}
                  onClick={() => {
                    const next = !autoSpeakReplies;
                    setAutoSpeakReplies(next);
                    if (!next) stopSpeaking();
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    autoSpeakReplies
                      ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {autoSpeakReplies ? (
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Auto-Speak</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={loadResources}
              disabled={loadingResources}
              aria-label="Refresh optional study notes"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingResources ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Sync Notes</span>
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Kuzipa study mode"
          className="grid grid-cols-1 md:grid-cols-3 gap-1.5 p-1.5 bg-slate-100 rounded-lg w-full"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'study_router'}
            onClick={() => handleModeSwitch('study_router')}
            className={`min-w-0 px-3 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors leading-snug text-center break-words focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
              activeTab === 'study_router'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Ask Kuzipa &amp; Study Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'assignment_assistant'}
            onClick={() => handleModeSwitch('assignment_assistant')}
            className={`min-w-0 px-3 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors leading-snug text-center break-words focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
              activeTab === 'assignment_assistant'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Assignment Assistant (Guidance Only)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'live_voice'}
            onClick={() => handleModeSwitch('live_voice')}
            className={`min-w-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors leading-snug text-center break-words focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
              activeTab === 'live_voice'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Radio className="h-3.5 w-3.5 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
            <span>Live Voice (Real-Time)</span>
          </button>
        </div>

        {activeTab === 'assignment_assistant' && (
          <div
            role="note"
            className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
          >
            <ShieldAlert
              className="h-4 w-4 shrink-0 mt-0.5 text-amber-700"
              aria-hidden="true"
            />
            <span>
              <strong className="font-semibold">
                Academic Guidance Only — Not for Direct Submission.
              </strong>{' '}
              Kuzipa helps you understand concepts, structure your work, and practice similar
              problems.
            </span>
          </div>
        )}

        {voiceNotice && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"
          >
            <span>{voiceNotice}</span>
            <button
              type="button"
              onClick={() => setVoiceNotice(null)}
              className="p-1 text-amber-800 hover:bg-amber-100 rounded"
              aria-label="Dismiss voice notice"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {aiConfigured === false && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950 leading-normal"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
            <span className="min-w-0 break-words">
              Kuzipa AI requires at least one configured server provider key (Gemini, Groq, or OpenAI) before answers can be generated.
            </span>
          </div>
        )}

        {resourceError && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
              <span className="break-words">
                Optional study-note sync skipped ({resourceError}). General AI chat still works normally.
              </span>
            </div>
            <button
              type="button"
              onClick={loadResources}
              className="font-medium text-[#1E3A5F] underline hover:no-underline whitespace-nowrap shrink-0"
            >
              Retry Sync
            </button>
          </div>
        )}
      </section>

      {/* Conversation Container or Live Voice Panel */}
      {activeTab === 'live_voice' ? (
        <KuzipaLiveVoicePanel
          studentName={profile.full_name || profile.username}
          initialMode={mode}
          aiConfigured={liveVoiceConfigured ?? aiConfigured}
        />
      ) : (
      <div className="bg-white border border-slate-200 rounded-xl flex flex-col md:flex-row min-h-[540px] max-h-[70vh] min-w-0 overflow-hidden shadow-xs">
        {/* Collapsible Recent Chats Sidebar */}
        <aside
          aria-label="Recent chats"
          className={`border-r border-slate-200 bg-slate-50/70 flex flex-col transition-all duration-200 shrink-0 ${
            sidebarOpen ? 'w-full md:w-72' : 'w-0 md:w-14 overflow-hidden'
          }`}
        >
          <div className="p-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-white">
            {sidebarOpen ? (
              <>
                <div className="flex items-center gap-2 min-w-0">
                  <MessageSquare className="h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
                  <span className="text-xs font-semibold text-slate-900 truncate">Recent Chats</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleNewChat}
                    title="New Chat"
                    className="inline-flex items-center gap-1 rounded-md bg-[#1E3A5F] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#162C49] transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(false)}
                    title="Collapse Sidebar"
                    className="p-1 text-slate-500 hover:bg-slate-100 rounded"
                  >
                    <PanelLeftClose className="h-4 w-4" />
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                title="Expand Sidebar"
                className="p-1 text-slate-500 hover:bg-slate-100 rounded mx-auto"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}
          </div>

          {sidebarOpen && (
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {threads.map((t) => {
                const isActive = t.id === activeThreadId;
                return (
                  <div
                    key={t.id}
                    onClick={() => {
                      setActiveThreadId(t.id);
                      setChatError(null);
                    }}
                    className={`group relative flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-xs font-medium cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[#1E3A5F] text-white shadow-xs'
                        : 'text-slate-700 hover:bg-slate-200/60'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <MessageSquare className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-white' : 'text-slate-500'}`} />
                      <span className="truncate">{t.title}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => handleDeleteThread(e, t.id)}
                      title="Delete chat"
                      className={`p-1 rounded opacity-0 group-hover:opacity-100 transition-opacity ${
                        isActive ? 'text-white hover:bg-white/20' : 'text-slate-400 hover:text-red-600 hover:bg-slate-200'
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        {/* Main Chat Area */}
        <div className="flex-1 flex flex-col min-w-0 bg-white">
          {!sidebarOpen && (
            <div className="px-4 py-2 border-b border-slate-200 bg-slate-50/50 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900"
              >
                <PanelLeftOpen className="h-4 w-4 text-[#1E3A5F]" />
                <span>Open Recent Chats ({threads.length})</span>
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleNewChat}
                className="text-xs font-medium text-[#1E3A5F] hover:underline"
              >
                + New Chat
              </button>
            </div>
          )}

        {/* Message Feed */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 min-w-0">
          {messages.length === 0 ? (
            <div className="py-6 sm:py-8 max-w-2xl mx-auto text-center space-y-5">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-[#1E3A5F]">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="space-y-2">
                <h2 className="font-display text-lg font-semibold text-slate-900 leading-snug">
                  {mode === 'study_router'
                    ? 'Ask Kuzipa anything — general questions, concepts, or past papers'
                    : 'Get structured guidance on your assignment or problem set'}
                </h2>
                <p className="text-sm text-slate-600 leading-normal">
                  {mode === 'study_router'
                    ? 'Ask everyday questions, coding or math problems, or exam topics. When matching university notes or past papers exist, Kuzipa weaves them in automatically.'
                    : 'Type or dictate your assignment prompt or attach a PDF, text note, or photo/diagram below for a step-by-step concept breakdown.'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left pt-1">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => handleSend(prompt)}
                    className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs leading-normal text-slate-700 hover:bg-white hover:border-[#1E3A5F] hover:text-slate-900 transition-colors text-left break-words"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isSpeakingThis = speakingMessageId === msg.id;
              return (
                <div
                  key={msg.id}
                  className={`w-full min-w-0 flex flex-col ${
                    msg.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`w-full sm:w-auto max-w-full sm:max-w-3xl min-w-0 rounded-xl px-4 py-3.5 text-sm leading-normal break-words [overflow-wrap:anywhere] ${
                      msg.role === 'user'
                        ? 'bg-[#1E3A5F] text-white'
                        : 'bg-slate-50 border border-slate-200 text-slate-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-2 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <p className="text-[11px] font-medium opacity-80 leading-normal">
                          {msg.role === 'user'
                            ? profile.full_name || profile.username
                            : msg.mode === 'study_router'
                            ? 'Kuzipa'
                            : 'Kuzipa · Assignment Guidance'}
                        </p>
                        {msg.role === 'model' && msg.providerLabel && (
                          <span className="inline-flex items-center rounded bg-slate-200/75 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 leading-tight">
                            {msg.providerLabel}
                          </span>
                        )}
                      </div>

                      {msg.role === 'model' && (
                        <button
                          type="button"
                          onClick={() =>
                            isSpeakingThis
                              ? stopSpeaking()
                              : speakMessage(msg.id, msg.text)
                          }
                          aria-label={
                            isSpeakingThis ? 'Stop reading aloud' : 'Listen to Kuzipa reply'
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                        >
                          {isSpeakingThis ? (
                            <>
                              <Square className="h-3 w-3 text-red-600" aria-hidden="true" />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="h-3 w-3 text-[#1E3A5F]" aria-hidden="true" />
                              <span>Listen</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {msg.attachmentSummary && (
                      <div className="mb-2.5 flex items-center gap-2.5 rounded-lg bg-white/10 border border-white/15 px-3 py-2 text-xs min-w-0">
                        {msg.attachmentSummary.previewUrl ? (
                          <img
                            src={msg.attachmentSummary.previewUrl}
                            alt={msg.attachmentSummary.name}
                            className="h-10 w-10 rounded object-cover shrink-0 bg-slate-900"
                          />
                        ) : (
                          <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <p className="font-medium truncate">{msg.attachmentSummary.name}</p>
                          <p className="font-mono text-[11px] opacity-80 tabular-nums">
                            {formatFileSize(msg.attachmentSummary.sizeBytes)}
                          </p>
                        </div>
                      </div>
                    )}

                    {msg.role === 'model' ? (
                      <FormattedKuzipaMessage text={msg.text} />
                    ) : (
                      <div className="whitespace-pre-wrap break-words leading-relaxed">{msg.text}</div>
                    )}
                  </div>

                  {/* Google Search Grounding Sources */}
                  {msg.role === 'model' &&
                    msg.groundingSources &&
                    msg.groundingSources.length > 0 && (
                      <div className="mt-2.5 max-w-3xl w-full space-y-2">
                        <div className="flex flex-wrap items-center gap-x-2 text-xs font-medium text-slate-500">
                          <span className="inline-flex items-center gap-1 text-slate-700">
                            <Globe className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
                            Web Sources ({msg.groundingSources.length})
                          </span>
                          {msg.webSearchQueries && msg.webSearchQueries.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate max-w-md font-normal">
                                {msg.webSearchQueries.join(' · ')}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {msg.groundingSources.map((src) => {
                            let host = src.url;
                            try {
                              host = new URL(src.url).hostname.replace(/^www\./, '');
                            } catch {
                              host = src.url;
                            }
                            return (
                              <a
                                key={src.url}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-start justify-between gap-2.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 hover:border-[#1E3A5F] hover:bg-slate-50/70 transition-colors"
                              >
                                <div className="min-w-0">
                                  <span className="block text-xs font-semibold text-slate-900 line-clamp-1">
                                    {src.title}
                                  </span>
                                  <span className="block text-[11px] font-mono text-slate-500 truncate">
                                    {host}
                                  </span>
                                </div>
                                <ExternalLink
                                  className="h-3.5 w-3.5 text-[#1E3A5F] shrink-0 mt-0.5"
                                  aria-hidden="true"
                                />
                              </a>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  {/* Citation Cards for Study Router */}
                  {msg.role === 'model' &&
                    msg.mode === 'study_router' &&
                    msg.matchedResources &&
                    msg.matchedResources.length > 0 && (
                      <div className="mt-2.5 max-w-3xl w-full space-y-2">
                        <p className="text-xs font-medium text-slate-500">
                          Matched Past Papers &amp; Resources ({msg.matchedResources.length})
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {msg.matchedResources.map((match) => (
                            <button
                              key={match.resource.id}
                              type="button"
                              onClick={() => setPreviewCitation(match)}
                              className="flex flex-col items-start gap-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-left hover:border-[#1E3A5F] hover:bg-slate-50/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                            >
                              <span className="text-xs font-semibold text-slate-900 line-clamp-1">
                                {match.resource.title}
                              </span>
                              <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-slate-500">
                                <span className="font-mono text-slate-700">
                                  {match.resource.course_code || 'COURSE'}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  {match.resource.academic_year ?? '—'}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {formatCategoryLabel(match.resource.category) || 'Resource'}
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                </div>
              );
            })
          )}

          {sending && (
            <div className="flex items-start">
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 inline-flex items-center gap-2.5">
                <Loader2 className="h-4 w-4 animate-spin text-[#1E3A5F]" aria-hidden="true" />
                <span>Kuzipa is reviewing your question…</span>
              </div>
            </div>
          )}

          {chatError && (
            <div
              role="alert"
              data-testid="kuzipa-chat-error"
              className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                <span>{chatError}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                {lastFailedPrompt && (
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => handleSend(lastFailedPrompt)}
                    className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setChatError(null)}
                  className="rounded-md px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <div ref={threadEndRef} />
        </div>

        {/* Composer */}
        <div className="border-t border-slate-200 p-4 sm:p-5 bg-slate-50/50 rounded-b-xl space-y-3">
          {mode === 'assignment_assistant' && pendingAttachment && (
            <div className="flex flex-col gap-1.5">
              <div className="inline-flex items-center gap-3 self-start rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 max-w-full">
                {pendingAttachment.previewUrl ? (
                  <img
                    src={pendingAttachment.previewUrl}
                    alt={pendingAttachment.name}
                    className="h-9 w-9 rounded object-cover shrink-0 bg-slate-100"
                  />
                ) : (
                  <FileText className="h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <p className="font-medium truncate max-w-[220px] sm:max-w-xs">
                    {pendingAttachment.name}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {formatFileSize(pendingAttachment.sizeBytes)}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Remove attachment"
                  onClick={() => {
                    setPendingAttachment(null);
                    setAttachmentNote(null);
                  }}
                  className="p-1 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {attachmentNote && (
                <p className="text-xs text-slate-600">{attachmentNote}</p>
              )}
            </div>
          )}

          {processingAttachment && (
            <div className="inline-flex items-center gap-2 text-xs text-[#1E3A5F]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Reading uploaded assignment file…</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5">
            {mode === 'assignment_assistant' && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={KUZIPA_ACCEPTED_EXTENSIONS.join(',')}
                  onChange={handleAttachFile}
                  className="hidden"
                  aria-label="Upload assignment file or photo"
                />
                <button
                  type="button"
                  disabled={processingAttachment || sending}
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Attach assignment file or photo"
                  className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                >
                  <Paperclip className="h-4 w-4" aria-hidden="true" />
                  <span>Attach File</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={handleToggleMicrophone}
              disabled={sending}
              title={
                speechRecognitionSupported
                  ? 'Speak your question to Kuzipa'
                  : 'Browser voice input unsupported — click for details'
              }
              className={`inline-flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                isListening
                  ? 'border-red-500 bg-red-50 text-red-700'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              {isListening ? (
                <>
                  <MicOff className="h-4 w-4 animate-pulse" aria-hidden="true" />
                  <span>Stop Listening</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4" aria-hidden="true" />
                  <span>Speak to Kuzipa</span>
                </>
              )}
            </button>

            <div className="flex-1">
              <label htmlFor="kuzipa-prompt-input" className="sr-only">
                Ask Kuzipa a study question
              </label>
              <textarea
                id="kuzipa-prompt-input"
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  mode === 'study_router'
                    ? 'Ask Kuzipa anything — general topics, concepts, math, coding, or past papers…'
                    : 'Paste or dictate your assignment question or describe what you attached…'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 resize-none"
              />
            </div>

            <button
              type="button"
              disabled={
                sending ||
                processingAttachment ||
                (!input.trim() && !(mode === 'assignment_assistant' && pendingAttachment))
              }
              onClick={() => handleSend()}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] focus-visible:ring-offset-2"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Ask Kuzipa</span>
            </button>
          </div>
        </div>
      </div>
      </div>
      )}

      {/* Matched Resource Citation Preview Modal */}
      {previewCitation && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="citation-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/60"
        >
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <h2
                  id="citation-modal-title"
                  className="font-display text-lg font-semibold text-slate-900"
                >
                  {previewCitation.resource.title}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                  <span className="font-mono text-slate-700">
                    {previewCitation.resource.course_code || 'COURSE'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {formatCategoryLabel(previewCitation.resource.category) || 'Resource'}
                  </span>
                  {previewCitation.resource.academic_year && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {previewCitation.resource.academic_year}
                      </span>
                    </>
                  )}
                  {previewCitation.resource.duration_seconds ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatDurationSeconds(previewCitation.resource.duration_seconds)}
                      </span>
                    </>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                aria-label="Close resource preview"
                onClick={() => setPreviewCitation(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {previewCitation.resource.extracted_text || previewCitation.excerpt ? (
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-1.5">
                    Indexed Study Excerpt
                  </p>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-sm text-slate-700 max-h-56 overflow-y-auto whitespace-pre-wrap leading-relaxed">
                    {previewCitation.resource.extracted_text || previewCitation.excerpt}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-sm text-slate-600">
                  <BookOpen className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <span>Open this study resource to inspect the full material.</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPreviewCitation(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                {previewCitation.resource.media_url && (
                  <a
                    href={previewCitation.resource.media_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
                  >
                    <span>Open Resource</span>
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
