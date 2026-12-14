import { useEffect, useMemo, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { getCardArtworkCandidates } from '../services/optcgService';

interface CardArtworkProps {
  imageUrl: string | null | undefined;
  cardCode: string;
  cardName: string;
  color: string;
  rarity?: string;
  parallelArt?: boolean;
  className?: string;
}

const COLOR_GRADIENTS: Record<string, string> = {
  red: 'from-rose-700 via-red-800 to-slate-900',
  green: 'from-emerald-700 via-teal-800 to-slate-900',
  blue: 'from-sky-700 via-blue-800 to-slate-900',
  purple: 'from-violet-700 via-purple-800 to-slate-900',
  black: 'from-zinc-700 via-slate-800 to-slate-950',
  yellow: 'from-amber-600 via-yellow-700 to-slate-900',
};

function getGradientForColor(color: string): string {
  const first = color.toLowerCase().split(/[/,\s-]+/)[0] || '';
  return COLOR_GRADIENTS[first] || 'from-slate-700 via-slate-800 to-slate-950';
}

export function CardArtwork({
  imageUrl,
  cardCode,
  cardName,
  color,
  rarity,
  parallelArt,
  className = '',
}: CardArtworkProps) {
  const candidates = useMemo(
    () => getCardArtworkCandidates(cardCode, imageUrl),
    [cardCode, imageUrl],
  );
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setCandidateIndex(0);
    setLoaded(false);
  }, [cardCode, imageUrl]);

  const activeUrl = candidates[candidateIndex] ?? null;

  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [activeUrl]);

  const showImage = Boolean(activeUrl);
  const gradient = getGradientForColor(color);

  return (
    <div
      className={`relative aspect-[63/88] w-full overflow-hidden rounded-xl bg-slate-200 dark:bg-slate-800/80 select-none ${className}`}
    >
      {showImage ? (
        <>
          {!loaded && (
            <div className="absolute inset-0 animate-pulse bg-slate-200 dark:bg-slate-800" />
          )}
          <img
            ref={imgRef}
            key={activeUrl}
            src={activeUrl || ''}
            alt={`${cardName} (${cardCode}) One Piece TCG card`}
            loading="lazy"
            referrerPolicy="no-referrer"
            onLoad={() => setLoaded(true)}
            onError={() => {
              setLoaded(false);
              setCandidateIndex((prev) => prev + 1);
            }}
            className={`h-full w-full object-cover transition-opacity duration-200 ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </>
      ) : (
        <div
          className={`flex h-full w-full flex-col justify-between bg-gradient-to-br ${gradient} p-3 text-white`}
        >
          <div className="flex items-center justify-between text-[11px] font-mono opacity-85">
            <span className="truncate">{cardCode || 'OPTCG'}</span>
            {rarity && <span>{rarity}</span>}
          </div>
          <div className="my-auto flex flex-col items-center text-center gap-1.5 px-1">
            <Layers className="w-6 h-6 opacity-50" />
            <span className="text-xs font-medium leading-snug line-clamp-3">
              {cardName || 'Card Artwork'}
            </span>
          </div>
          <div className="text-[10px] opacity-75 truncate">{color || 'One Piece TCG'}</div>
        </div>
      )}

      {parallelArt && (
        <div
          className="pointer-events-none absolute top-1.5 right-1.5 rounded-md bg-slate-950/80 backdrop-blur-sm px-1.5 py-0.5 text-[10px] font-mono font-semibold text-amber-300 tracking-tight"
          title="Parallel / Alternate Art"
        >
          ALT
        </div>
      )}
    </div>
  );
}
