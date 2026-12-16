interface BrandMarkProps {
  className?: string;
  alt?: string;
}

export function BrandMark({ className, alt = '' }: BrandMarkProps) {
  return <img src="/myscholar-mark.png" width={128} height={128} alt={alt} className={className} />;
}
