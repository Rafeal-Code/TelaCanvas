// Shows an image or a video (as poster + click to play) from a MediaRef.

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { MediaRef } from '../../core/media';
import { useMediaRef, useMediaSrc, ensurePoster, refreshPoster } from '../state/media';
import { useShell } from '../state/shell';
import { cn } from '../lib/cn';

export function useMedia(media: MediaRef | null | undefined): { ref: MediaRef | null; poster: string; src: string } {
  const ref = useMediaRef(media?.path, media);
  const poster = useMediaSrc(ref?.poster ?? media?.poster);
  const src = useMediaSrc(media?.path);
  const path = media?.path;
  const posterPath = ref?.poster;
  useEffect(() => {
    ensurePoster(path, media ?? undefined);
  }, [path, media, posterPath]);
  return { ref, poster, src };
}

/**
 * Image that never leaves a browser broken-image icon on screen:
 * poster fails -> fall back to the original picture (for images) or try regenerating the poster;
 * everything fails -> a clean clickable retry tile.
 */
export function SafeImg({
  poster,
  src,
  path,
  kind = 'image',
  preferOriginal = false,
  className,
  fallbackClassName,
  alt = '',
  onClick,
  loading = 'lazy',
  fallback,
}: {
  poster?: string;
  src: string;
  path?: string;
  kind?: MediaRef['kind'];
  preferOriginal?: boolean;
  className?: string;
  fallbackClassName?: string;
  alt?: string;
  onClick?: () => void;
  loading?: 'lazy' | 'eager';
  fallback?: ReactNode;
}) {
  const isImage = kind === 'image';
  const initialStage = (): 'poster' | 'original' | 'failed' => (preferOriginal || (!poster && isImage) ? 'original' : 'poster');
  const [stage, setStage] = useState<'poster' | 'original' | 'failed'>(initialStage);
  const [bust, setBust] = useState(0);
  const refreshedOnce = useRef(false);

  useEffect(() => {
    setStage(preferOriginal || (!poster && isImage) ? 'original' : 'poster');
    setBust(0);
    refreshedOnce.current = false;
  }, [poster, src, preferOriginal, isImage]);

  const retry = (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation();
    e.preventDefault();
    refreshedOnce.current = false;
    if (path) refreshPoster(path);
    setBust((b) => b + 1);
    setStage(preferOriginal || isImage ? (preferOriginal ? 'original' : 'poster') : 'poster');
  };

  if (stage === 'failed') {
    if (fallback) return <>{fallback}</>;
    return (
      <span
        role="button"
        tabIndex={0}
        data-testid="media-load-retry"
        title="预览暂时没加载出来，点击重试"
        onClick={retry}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') retry(e);
        }}
        className={cn(
          'grid h-full w-full cursor-pointer place-items-center bg-inset px-1 text-center text-[11px] leading-tight text-fg-3 hover:text-fg-2',
          className,
          fallbackClassName,
        )}
      >
        点击重试加载
      </span>
    );
  }

  const bustUrl = (url: string) => (bust ? `${url}${url.includes('?') ? '&' : '?'}r=${bust}` : url);

  if (stage === 'poster') {
    if (poster) {
      return (
        <img
          className={className}
          src={bustUrl(poster)}
          alt={alt}
          loading={loading}
          draggable={false}
          onClick={onClick}
          onError={() => {
            // One silent attempt to re-register / regenerate the thumbnail on the host.
            if (path && !refreshedOnce.current) {
              refreshedOnce.current = true;
              refreshPoster(path);
            }
            setStage(isImage && src ? 'original' : 'failed');
          }}
        />
      );
    }
    if (!isImage) return fallback ? <>{fallback}</> : null;
  }

  if (!src) {
    return fallback ? <>{fallback}</> : null;
  }
  return (
    <img
      className={className}
      src={bustUrl(src)}
      alt={alt}
      loading={loading}
      draggable={false}
      onClick={onClick}
      onError={() => setStage('failed')}
    />
  );
}

export function MediaView({ media, className, original = false, onClick }: { media: MediaRef | null; className?: string; original?: boolean; onClick?: () => void }) {
  const { ref, poster, src } = useMedia(media);
  if (!media) return null;
  const missing = ref?.missing ?? media.missing;
  if (missing) {
    return <div className={cn('grid h-full w-full place-items-center bg-ink-2 text-[12px] text-fg-3', className)}>文件找不到</div>;
  }
  const imgClass = cn('block h-full w-full object-contain', onClick && 'cursor-zoom-in', className);
  if (media.kind === 'video') {
    // A video element costs a metadata request per clip; the still frame is enough until the viewer is opened.
    return (
      <SafeImg
        poster={poster}
        src={src}
        path={media.path}
        kind="video"
        className={imgClass}
        onClick={onClick}
        fallback={
          <video
            className={imgClass}
            src={src}
            preload="metadata"
            muted
            playsInline
            onClick={onClick}
          />
        }
      />
    );
  }
  return <SafeImg poster={poster} src={src} path={media.path} kind={media.kind} preferOriginal={original} className={imgClass} onClick={onClick} />;
}

/** Still image for lists and small tiles: the poster if there is one, otherwise the picture itself. */
export function MediaThumb({ media, className }: { media: MediaRef; className?: string }) {
  const { poster, src } = useMedia(media);
  return <SafeImg poster={poster} src={src} path={media.path} kind={media.kind} className={className} />;
}

/** Big preview with real playback and save/reveal actions. */
export function Lightbox() {
  const preview = useShell((s) => s.preview);
  const set = useShell((s) => s.set);
  const { src } = useMedia(preview);
  if (!preview) return null;
  const close = () => set({ preview: null });
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/85 p-10 backdrop-blur-sm" onClick={close} role="dialog" aria-modal="true" aria-label="预览">
      <button type="button" className="absolute right-6 top-6 rounded-full bg-ink-3 px-4 py-2 text-[13px] text-fg-2 hover:bg-ink-4 hover:text-fg" onClick={close}>
        关闭 (Esc)
      </button>
      <div className="max-h-full max-w-full overflow-hidden rounded-xl bg-ink-1 shadow-panel" onClick={(e) => e.stopPropagation()}>
        {preview.kind === 'video' ? (
          <video src={src} poster={undefined} controls autoPlay className="max-h-[86vh] max-w-[88vw]" />
        ) : (
          <img src={src} alt="" className="max-h-[86vh] max-w-[88vw]" />
        )}
        <div className="flex items-center gap-3 border-t border-line px-4 py-2 text-[12px] text-fg-3">
          <span className="truncate" title={preview.path}>{preview.path.split(/[\\/]/).pop()}</span>
          {preview.width ? <span>{preview.width}×{preview.height}</span> : null}
        </div>
      </div>
    </div>
  );
}
