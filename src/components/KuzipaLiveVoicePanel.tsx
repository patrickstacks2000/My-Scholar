import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Send,
  Volume2,
  X,
} from 'lucide-react';
import { checkKuzipaStatus, getSupabaseAccessToken } from '../lib/supabase';
import { usePermissionRequest } from '../hooks/usePermissionRequest';
import { PermissionExplanationModal } from './PermissionExplanationModal';
import {
  getPermissionBlockedMessage,
  readMicrophonePermissionStatus,
  requestMicrophoneAccess,
} from '../utils/permissions';
import { mergeLiveTranscriptText, type KuzipaMode } from '../utils/kuzipa';
import {
  decodeBase64Pcm16ToFloat32,
  downsampleTo16kHz,
  encodePcm16ToBase64,
  LIVE_OUTPUT_SAMPLE_RATE,
} from '../utils/liveAudio';

interface KuzipaLiveVoicePanelProps {
  studentName: string;
  initialMode?: KuzipaMode;
  aiConfigured: boolean | null;
}

type VoiceSessionStatus = 'idle' | 'connecting' | 'connected' | 'error' | 'closed';

interface VoiceTranscriptTurn {
  id: string;
  role: 'user' | 'model';
  text: string;
  finalized: boolean;
}

interface LiveServerWsFrame {
  type?:
    | 'ready'
    | 'audio'
    | 'inputTranscript'
    | 'outputTranscript'
    | 'outputText'
    | 'interrupted'
    | 'turnComplete'
    | 'error'
    | 'closed';
  audio?: string;
  text?: string;
  message?: string;
  model?: string;
}

export function KuzipaLiveVoicePanel({
  studentName,
  initialMode = 'study_router',
  aiConfigured,
}: KuzipaLiveVoicePanelProps) {
  const [voiceMode, setVoiceMode] = useState<KuzipaMode>(initialMode);
  const [status, setStatus] = useState<VoiceSessionStatus>('idle');
  const [micActive, setMicActive] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isModelSpeaking, setIsModelSpeaking] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const [turns, setTurns] = useState<VoiceTranscriptTurn[]>([]);
  const [textTurnInput, setTextTurnInput] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const muteGainRef = useRef<GainNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const isMutedRef = useRef<boolean>(false);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const pendingMicStreamRef = useRef<MediaStream | null>(null);

  // Microphone permission is requested contextually — only from the Start/mic gesture.
  const micPermission = usePermissionRequest({
    readStatus: readMicrophonePermissionStatus,
    request: async () => {
      const result = await requestMicrophoneAccess();
      pendingMicStreamRef.current = result.stream;
      return result.status;
    },
    explainer: {
      title: 'Allow microphone for Live Voice?',
      description:
        'Kuzipa listens while you speak so you can practise aloud. Audio streams only during the live session and is never saved.',
      bullets: [
        'The system prompt appears only after you tap Start Live Voice.',
        'Declining keeps text-to-voice mode working.',
      ],
      confirmLabel: 'Allow Microphone',
      cancelLabel: 'Use text instead',
    },
  });

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, status]);

  const stopQueuedPlayback = () => {
    for (const source of activeSourcesRef.current) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    setIsModelSpeaking(false);
  };

  const cleanupResources = () => {
    stopQueuedPlayback();

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }

    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }

    if (muteGainRef.current) {
      try {
        muteGainRef.current.disconnect();
      } catch {
        // ignore
      }
      muteGainRef.current = null;
    }

    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current = null;
    }

    if (inputAudioCtxRef.current) {
      try {
        inputAudioCtxRef.current.close();
      } catch {
        // ignore
      }
      inputAudioCtxRef.current = null;
    }

    if (outputAudioCtxRef.current) {
      try {
        outputAudioCtxRef.current.close();
      } catch {
        // ignore
      }
      outputAudioCtxRef.current = null;
    }

    if (wsRef.current) {
      try {
        if (
          wsRef.current.readyState === WebSocket.OPEN ||
          wsRef.current.readyState === WebSocket.CONNECTING
        ) {
          wsRef.current.close();
        }
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    setMicActive(false);
    setIsModelSpeaking(false);
  };

  useEffect(() => {
    return () => {
      cleanupResources();
    };
  }, []);

  const appendTranscriptChunk = (role: 'user' | 'model', chunk: string) => {
    const clean = chunk;
    if (!clean.trim()) return;

    setTurns((prev) => {
      const next = [...prev];
      const last = next[next.length - 1];
      if (last && last.role === role && !last.finalized) {
        const merged = mergeLiveTranscriptText(last.text, clean);
        if (merged === last.text) {
          return prev;
        }
        next[next.length - 1] = {
          ...last,
          text: merged,
        };
        return next;
      }

      next.push({
        id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role,
        text: clean.trim(),
        finalized: false,
      });
      return next;
    });
  };

  const finalizeActiveTurns = () => {
    setTurns((prev) =>
      prev.map((turn) => (turn.finalized ? turn : { ...turn, finalized: true }))
    );
  };

  const schedulePcmAudioPlayback = (base64Audio: string) => {
    const ctx = outputAudioCtxRef.current;
    if (!ctx || ctx.state === 'closed') return;

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // ignore autoplay resume failure
      });
    }

    let float32: Float32Array;
    try {
      float32 = decodeBase64Pcm16ToFloat32(base64Audio);
    } catch {
      return;
    }
    if (float32.length === 0) return;

    const buffer = ctx.createBuffer(1, float32.length, LIVE_OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(float32);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startTime = Math.max(ctx.currentTime, nextStartTimeRef.current);
    source.start(startTime);
    nextStartTimeRef.current = startTime + buffer.duration;

    activeSourcesRef.current.add(source);
    setIsModelSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setIsModelSpeaking(false);
      }
    };
  };

  const handleStartSession = async () => {
    if (status === 'connecting' || status === 'connected') return;

    setErrorMessage(null);
    setMicNotice(null);

    // Explain, then prompt — the browser/device dialog never appears on page load.
    const micStatus = await micPermission.requestPermission();

    cleanupResources();
    setIsMuted(false);
    isMutedRef.current = false;
    setStatus('connecting');

    try {
      let configured = aiConfigured;
      if (configured === null || configured === false) {
        try {
          const check = await checkKuzipaStatus();
          configured =
            typeof check.liveVoiceConfigured === 'boolean'
              ? check.liveVoiceConfigured
              : check.configured;
        } catch {
          configured = true;
        }
      }
      if (configured === false) {
        throw new Error(
          'Live Voice is currently unavailable because server voice keys are not configured.'
        );
      }

      const token = await getSupabaseAccessToken();
      if (!token) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

      if (AudioCtxCtor) {
        const outCtx = new AudioCtxCtor({ sampleRate: LIVE_OUTPUT_SAMPLE_RATE });
        outputAudioCtxRef.current = outCtx;
        nextStartTimeRef.current = 0;
        if (outCtx.state === 'suspended') {
          await outCtx.resume().catch(() => undefined);
        }
      }

      // Capture only when the user allowed the microphone; otherwise stay in text-to-voice.
      let capturedStream: MediaStream | null = null;
      if (micStatus === 'granted') {
        capturedStream = pendingMicStreamRef.current;
        pendingMicStreamRef.current = null;
        if (!capturedStream) {
          const access = await requestMicrophoneAccess();
          if (access.status === 'granted') {
            capturedStream = access.stream;
          } else {
            setMicNotice(
              `${access.error ?? 'Microphone access unavailable.'} Connected in text-to-voice mode — type a message below to talk with Kuzipa.`
            );
          }
        }
      } else if (micStatus === 'denied') {
        setMicNotice(
          `${getPermissionBlockedMessage('microphone')} Connected in text-to-voice mode — type a message below.`
        );
      } else if (micStatus === 'unsupported') {
        setMicNotice(
          'Browser microphone capture is unavailable. Connected in text-to-voice mode — type a message below.'
        );
      } else {
        setMicNotice(
          'Microphone was not enabled. Connected in text-to-voice mode — type a message below to talk with Kuzipa.'
        );
      }

      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProtocol}//${window.location.host}/api/kuzipa/live?token=${encodeURIComponent(
        token
      )}&mode=${encodeURIComponent(voiceMode)}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (capturedStream && AudioCtxCtor) {
          try {
            const inCtx = new AudioCtxCtor({ sampleRate: 16000 });
            inputAudioCtxRef.current = inCtx;
            mediaStreamRef.current = capturedStream;

            const srcNode = inCtx.createMediaStreamSource(capturedStream);
            const processor = inCtx.createScriptProcessor(4096, 1, 1);
            const silentGain = inCtx.createGain();
            silentGain.gain.value = 0;

            processor.onaudioprocess = (audioEvent) => {
              if (
                isMutedRef.current ||
                !wsRef.current ||
                wsRef.current.readyState !== WebSocket.OPEN
              ) {
                return;
              }
              const channelData = audioEvent.inputBuffer.getChannelData(0);
              const resampled = downsampleTo16kHz(channelData, inCtx.sampleRate);
              const base64Audio = encodePcm16ToBase64(resampled);
              wsRef.current.send(JSON.stringify({ type: 'audio', audio: base64Audio }));
            };

            srcNode.connect(processor);
            processor.connect(silentGain);
            silentGain.connect(inCtx.destination);

            sourceNodeRef.current = srcNode;
            processorRef.current = processor;
            muteGainRef.current = silentGain;
            setMicActive(true);
          } catch {
            setMicNotice(
              'Audio processor could not start. You can still type turns below to hear Kuzipa respond.'
            );
          }
        }
      };

      ws.onmessage = (event) => {
        let frame: LiveServerWsFrame;
        try {
          frame = JSON.parse(String(event.data)) as LiveServerWsFrame;
        } catch {
          return;
        }

        switch (frame.type) {
          case 'ready':
            setStatus('connected');
            break;
          case 'audio':
            if (frame.audio) {
              schedulePcmAudioPlayback(frame.audio);
            }
            break;
          case 'inputTranscript':
            if (frame.text) {
              appendTranscriptChunk('user', frame.text);
            }
            break;
          case 'outputTranscript':
          case 'outputText':
            if (frame.text) {
              appendTranscriptChunk('model', frame.text);
            }
            break;
          case 'interrupted':
            stopQueuedPlayback();
            finalizeActiveTurns();
            break;
          case 'turnComplete':
            finalizeActiveTurns();
            break;
          case 'error':
            setErrorMessage(
              frame.message || 'Live Voice encountered an error. Please reconnect.'
            );
            setStatus('error');
            cleanupResources();
            break;
          case 'closed':
            finalizeActiveTurns();
            setStatus((current) => (current === 'error' ? 'error' : 'closed'));
            cleanupResources();
            break;
          default:
            break;
        }
      };

      ws.onerror = () => {
        setErrorMessage(
          'Unable to maintain the Live Voice WebSocket connection. Please try again.'
        );
        setStatus('error');
        cleanupResources();
      };

      ws.onclose = (closeEvent) => {
        finalizeActiveTurns();
        setStatus((current) => {
          if (current === 'error' || current === 'idle') return current;
          if (closeEvent.code === 4001 || closeEvent.code === 4002) return 'error';
          return 'closed';
        });
        cleanupResources();
      };
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to start Live Voice session.'
      );
      setStatus('error');
      cleanupResources();
    }
  };

  const handleEndSession = () => {
    finalizeActiveTurns();
    cleanupResources();
    setStatus('closed');
  };

  const handleSendTextTurn = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = textTurnInput.trim();
    if (!trimmed || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;

    wsRef.current.send(JSON.stringify({ type: 'text', text: trimmed }));
    setTurns((prev) => [
      ...prev.map((t) => (t.finalized ? t : { ...t, finalized: true })),
      {
        id: `user-text-${Date.now()}`,
        role: 'user',
        text: trimmed,
        finalized: true,
      },
    ]);
    setTextTurnInput('');
  };

  const isSessionLive = status === 'connected';
  const isConnecting = status === 'connecting';

  const statusLabel =
    status === 'connecting'
      ? 'Connecting to Kuzipa Live…'
      : status === 'connected'
        ? isModelSpeaking
          ? 'Live · Kuzipa speaking'
          : isMuted
            ? 'Live · Microphone muted'
            : micActive
              ? 'Live · Listening'
              : 'Live · Text-to-voice connected'
        : status === 'error'
          ? 'Connection error'
          : status === 'closed'
            ? 'Session ended'
            : 'Ready to start';

  return (
    <section
      data-testid="kuzipa-live-voice-panel"
      className="bg-white border-t lg:border border-slate-200 lg:rounded-xl flex-1 min-h-0 flex flex-col overflow-hidden lg:min-h-[520px] lg:max-h-[68vh]"
    >
      {/* Top Control Header */}
      <div className="shrink-0 px-3 py-3 sm:p-6 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 min-w-0">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Radio
              className={`h-4 w-4 shrink-0 ${
                isSessionLive ? 'text-emerald-600 animate-pulse' : 'text-[#1E3A5F]'
              }`}
              aria-hidden="true"
            />
            <h2 className="font-display text-lg font-semibold text-slate-900 leading-snug">
              Real-Time Voice Tutor
            </h2>
            <span className="text-xs text-slate-500 leading-normal">· {statusLabel}</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 leading-normal break-words">
            Have a natural two-way spoken study conversation with Kuzipa using low-latency audio streaming and live transcripts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <label className="sr-only" htmlFor="live-voice-mode-select">
            Live voice tutoring focus
          </label>
          <select
            id="live-voice-mode-select"
            value={voiceMode}
            disabled={isSessionLive || isConnecting}
            onChange={(e) => setVoiceMode(e.target.value as KuzipaMode)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none disabled:opacity-60"
          >
            <option value="study_router">Study &amp; Exam Tutor</option>
            <option value="assignment_assistant">Assignment Guidance Only</option>
          </select>

          {isSessionLive && micActive && (
            <button
              type="button"
              onClick={() => setIsMuted((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                isMuted
                  ? 'border-amber-300 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isMuted ? (
                <>
                  <MicOff className="h-4 w-4" aria-hidden="true" />
                  <span>Unmute Mic</span>
                </>
              ) : (
                <>
                  <Mic className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>Mute Mic</span>
                </>
              )}
            </button>
          )}

          {isSessionLive || isConnecting ? (
            <button
              key="end-voice-btn"
              type="button"
              onClick={handleEndSession}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-red-700 transition-colors whitespace-nowrap"
            >
              <PhoneOff className="h-4 w-4" aria-hidden="true" />
              <span>End Voice Session</span>
            </button>
          ) : (
            <button
              key="start-voice-btn"
              type="button"
              onClick={handleStartSession}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>Start Live Voice</span>
            </button>
          )}
        </div>
      </div>

      {/* Notices & Errors */}
      {(errorMessage || micNotice || (micPermission.status === 'denied' && !micNotice)) && (
        <div className="px-5 pt-4 space-y-2">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs sm:text-sm text-red-800"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                aria-label="Dismiss error"
                className="p-1 text-red-700 hover:bg-red-100 rounded"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {micNotice && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"
            >
              <span>{micNotice}</span>
              <button
                type="button"
                onClick={() => setMicNotice(null)}
                aria-label="Dismiss microphone notice"
                className="p-1 text-amber-800 hover:bg-amber-100 rounded"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {micPermission.status === 'denied' && !micNotice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"
            >
              <MicOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {getPermissionBlockedMessage('microphone')} Live Voice still works in text-to-voice
                mode.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Transcript Stream */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-3 sm:p-6 space-y-3 sm:space-y-4">
        {turns.length === 0 ? (
          <div className="py-10 max-w-lg mx-auto text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-[#1E3A5F]">
              {isConnecting ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : isSessionLive ? (
                <Volume2 className="h-5 w-5 text-emerald-700 animate-pulse" aria-hidden="true" />
              ) : (
                <Mic className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <h3 className="font-display text-base font-semibold text-slate-900">
              {isConnecting
                ? 'Opening live voice channel…'
                : isSessionLive
                  ? 'Speak now or type a message below'
                  : 'Press "Start Live Voice" to speak with Kuzipa'}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600">
              {isSessionLive
                ? 'Kuzipa hears you in real time, responds with natural audio, and transcribes both sides of your revision session here.'
                : 'Practice explaining concepts aloud, drill past-paper topics verbally, or interrupt anytime to ask follow-up questions.'}
            </p>
          </div>
        ) : (
          turns.map((turn) => (
            <div
              key={turn.id}
              className={`w-full min-w-0 flex flex-col ${
                turn.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[85%] min-w-0 rounded-xl px-3.5 py-2.5 sm:px-4 sm:py-3 text-sm leading-normal break-words [overflow-wrap:anywhere] ${
                  turn.role === 'user'
                    ? 'bg-[#1E3A5F] text-white'
                    : 'bg-slate-50 border border-slate-200 text-slate-900'
                }`}
              >
                <p className="text-[11px] font-medium opacity-75 mb-1 leading-normal">
                  {turn.role === 'user' ? `${studentName} · Voice` : 'Kuzipa · Live Voice'}
                </p>
                <p className="whitespace-pre-wrap break-words leading-normal">{turn.text}</p>
              </div>
            </div>
          ))
        )}
        <div ref={transcriptEndRef} />
      </div>

      {/* Text Fallback / Companion Input while Live */}
      <form
        onSubmit={handleSendTextTurn}
        className="shrink-0 border-t border-slate-200 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:p-5 bg-white sm:bg-slate-50/50 lg:rounded-b-xl flex items-center gap-2 min-w-0"
      >
        <label htmlFor="live-voice-text-input" className="sr-only">
          Send a text message during Live Voice session
        </label>
        <input
          id="live-voice-text-input"
          type="text"
          disabled={!isSessionLive}
          value={textTurnInput}
          onChange={(e) => setTextTurnInput(e.target.value)}
          placeholder={
            isSessionLive
              ? 'Type a formula or prompt…'
              : 'Start Live Voice above…'
          }
          className="flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-[16px] sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20 disabled:bg-slate-100 disabled:text-slate-500"
        />
        <button
          type="submit"
          disabled={!isSessionLive || !textTurnInput.trim()}
          aria-label="Send turn"
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] h-10 w-10 sm:w-auto sm:px-4 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
        >
          <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Send Turn</span>
        </button>
      </form>

      <PermissionExplanationModal
        open={micPermission.explanationOpen}
        explainer={micPermission.explainer}
        pending={micPermission.pending}
        onConfirm={() => void micPermission.confirmExplanation()}
        onCancel={micPermission.cancelExplanation}
      />
    </section>
  );
}
