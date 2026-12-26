import React, { useEffect, useState } from 'react';

interface AvatarProps {
  src?: string;
  size?: number;
  fallback?: string;
  className?: string;
}

function getInitials(value: string): string {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'U';
  return (
    words
      .slice(0, 2)
      .map((w) => Array.from(w)[0]?.toLocaleUpperCase() ?? '')
      .join('') || 'U'
  );
}

export function Avatar({
  src,
  size = 150,
  fallback = 'U',
  className = '',
}: AvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [src]);

  const fontSize = Math.max(12, Math.round(size * 0.34));

  return (
    <div
      role="img"
      aria-label={fallback || 'Profile avatar'}
      style={{ width: size, height: size, fontSize }}
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-slate-200 font-semibold text-slate-800 ${className}`}
    >
      {src && !imageFailed ? (
        <img
          src={src}
          alt={fallback || 'Profile avatar'}
          onError={() => setImageFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{getInitials(fallback)}</span>
      )}
    </div>
  );
}
