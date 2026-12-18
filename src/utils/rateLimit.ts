import { useCallback, useEffect, useState } from 'react';

export const DEFAULT_AI_COOLDOWN_MS = 3_000;

export function getCooldownRemainingMs(
  lastCompletedAtMs: number | null | undefined,
  cooldownMs: number = DEFAULT_AI_COOLDOWN_MS,
  nowMs: number = Date.now()
): number {
  if (!lastCompletedAtMs || !Number.isFinite(lastCompletedAtMs) || cooldownMs <= 0) {
    return 0;
  }
  const elapsed = nowMs - lastCompletedAtMs;
  if (elapsed >= cooldownMs) return 0;
  if (elapsed < 0) return cooldownMs;
  return cooldownMs - elapsed;
}

export function canTriggerGuardedAction(params: {
  inFlight: boolean;
  lastCompletedAtMs: number | null | undefined;
  cooldownMs?: number;
  nowMs?: number;
}): { allowed: boolean; remainingMs: number; remainingSeconds: number } {
  if (params.inFlight) {
    return { allowed: false, remainingMs: 0, remainingSeconds: 0 };
  }
  const remainingMs = getCooldownRemainingMs(
    params.lastCompletedAtMs,
    params.cooldownMs ?? DEFAULT_AI_COOLDOWN_MS,
    params.nowMs
  );
  return {
    allowed: remainingMs <= 0,
    remainingMs,
    remainingSeconds: remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0,
  };
}

export function useAiCooldown(cooldownMs: number = DEFAULT_AI_COOLDOWN_MS) {
  const [lastCompletedAtMs, setLastCompletedAtMs] = useState<number | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  const startCooldown = useCallback(() => {
    const now = Date.now();
    setLastCompletedAtMs(now);
    setRemainingSeconds(Math.ceil(cooldownMs / 1000));
  }, [cooldownMs]);

  useEffect(() => {
    if (!lastCompletedAtMs) {
      setRemainingSeconds(0);
      return;
    }

    const tick = () => {
      const rem = getCooldownRemainingMs(lastCompletedAtMs, cooldownMs, Date.now());
      if (rem <= 0) {
        setRemainingSeconds(0);
        setLastCompletedAtMs(null);
      } else {
        setRemainingSeconds(Math.ceil(rem / 1000));
      }
    };

    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [lastCompletedAtMs, cooldownMs]);

  return {
    isCoolingDown: remainingSeconds > 0,
    cooldownSeconds: remainingSeconds,
    startCooldown,
  };
}
