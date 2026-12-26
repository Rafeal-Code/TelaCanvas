// Shows an image or a video (as poster + click to play) from a MediaRef.

import { useEffect } from 'react';
import type { MediaRef } from '../../core/media';
import { useMediaRef, useMediaSrc, ensurePoster } from '../state/media';
import { useShell } from '../state/shell';
import { cn } from '../lib/cn';

export function useMedia(media: MediaRef | null | undefined): { ref: MediaRef | null; poster: string; src: string } {
  const ref = useMediaRef(media?.path, media);
  const poster = useMediaSrc(ref?.poster ?? media?.poster);
  const src = useMediaSrc(media?.path);
  const path = media?.path;
  useEffect(() => {
    ensurePoster(path, media ?? undefined);
  }, [path, media]);
  return { ref, poster, src };
}

export function MediaView({ media, className, original = false, onClick }: { media: MediaRef | null; className?: string; original?: boolean; onClick?: () => void }) {
  const { ref, poster, src } = useMedia(media);
  if (!media) return null;
  const missing = ref?.missing ?? media.missing;
  if (missing) {
    return <div className={cn('grid h-full w-full place-items-center bg-ink-2 text-[12px] text-fg-3', className)}>文件找不到</div>;
  }
  if (media.kind === 'video') {
    // A video element costs a metadata request per clip; the still frame is enough until the viewer is opened.
    if (poster) return <img className={cn('block h-full w-full object-contain', onClick && 'cursor-zoom-in', className)} src={poster} alt="" loading="lazy" draggable={false} onClick={onClick} />;
    return (
      <video
        className={cn('block h-full w-full object-contain', onClick && 'cursor-zoom-in', className)}
        src={src}
        preload="metadata"
        muted
        playsInline
        onClick={onClick}
      />
    );
  }
  return <img className={cn('block h-full w-full object-contain', onClick && 'cursor-zoom-in', className)} src={original ? src : poster || src} alt="" loading="lazy" draggable={false} onClick={onClick} />;
}

/** Still image for lists and small tiles: the poster if there is one, otherwise the picture itself. */
export function MediaThumb({ media, className }: { media: MediaRef; className?: string }) {
  const { poster, src } = useMedia(media);
  const url = poster || (media.kind === 'image' ? src : '');
  return url ? <img src={url} alt="" loading="lazy" draggable={false} className={className} /> : null;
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
