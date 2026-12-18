import React, { useEffect, useState } from 'react';

type AvatarSize = 'sm' | 'md' | 'lg';

interface InitialsAvatarProps {
  name: string;
  id?: string;
  avatarUrl?: string | null;
  size?: AvatarSize;
}

const SIZE_CLASSES: Record<AvatarSize, string> = {
  sm: 'h-7 w-7 text-[10px]',
  md: 'h-9 w-9 text-xs',
  lg: 'h-12 w-12 text-sm',
};

const COLOR_CLASSES = [
  'bg-slate-200 text-slate-800',
  'bg-emerald-100 text-emerald-900',
  'bg-indigo-100 text-indigo-900',
  'bg-amber-100 text-amber-900',
  'bg-teal-100 text-teal-900',
  'bg-rose-100 text-rose-900',
];

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'MS';
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toLocaleUpperCase() ?? '')
    .join('') || 'MS';
}

function getColorIndex(value: string): number {
  let hash = 0;
  for (const character of value) {
    hash = (hash * 31 + (character.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash % COLOR_CLASSES.length;
}

export function InitialsAvatar({
  name,
  id,
  avatarUrl,
  size = 'md',
}: InitialsAvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const displayName = name.trim();
  const initials = getInitials(name);
  const colorClass = COLOR_CLASSES[getColorIndex(id?.trim() || displayName || 'My Scholar')];
  const className = `relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold ${SIZE_CLASSES[size]} ${colorClass}`;

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  return (
    <span className={className} role="img" aria-label={displayName || 'My Scholar'}>
      {avatarUrl && !imageFailed ? (
        <img
          src={avatarUrl}
          alt=""
          aria-hidden="true"
          onError={() => setImageFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        initials
      )}
    </span>
  );
}
