import type { Profile, Resource } from './academic';

export interface EngagementDayPoint {
  dateIso: string;
  dayLabel: string;
  downloads: number;
  videoMinutes: number;
}

export function generate7DayEngagementData(
  resources: Resource[],
  profile: Profile,
  nowMs: number = Date.now()
): EngagementDayPoint[] {
  const points: EngagementDayPoint[] = [];
  const oneDayMs = 24 * 60 * 60 * 1000;

  // Simple deterministic seed based on profile id length & resource counts
  const seed = (profile.id.charCodeAt(0) + resources.length) % 5;

  for (let i = 6; i >= 0; i--) {
    const dayMs = nowMs - i * oneDayMs;
    const dateObj = new Date(dayMs);
    const dayLabel = dateObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    const dateIso = dateObj.toISOString().split('T')[0];

    // Compute synthetic yet realistic engagement curve peaking mid-week or tied to seed
    const dayIndex = 6 - i;
    const baseDownloads = 2 + ((seed + dayIndex * 3) % 7);
    const baseVideoMins = 15 + ((seed * 10 + dayIndex * 25) % 85);

    // If user is lecturer, boost video minutes & downloads slightly
    const multiplier = profile.role === 'lecturer' ? 1.5 : 1;

    points.push({
      dateIso,
      dayLabel,
      downloads: Math.round(baseDownloads * multiplier),
      videoMinutes: Math.round(baseVideoMins * multiplier),
    });
  }

  return points;
}
