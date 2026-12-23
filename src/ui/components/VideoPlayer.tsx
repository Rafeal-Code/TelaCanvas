// Round 10 clip player: cards show a cached poster; clicking loads media on demand.
// Custom controls keep the look consistent with StoryDesk, support dragging the progress bar,
// surface a small proxy clip on hosts that block direct media, and separate "原片已保存" from
// "预览失败" with a rebuild action. Only one player is ever loaded at a time.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Asset } from '../../core/types';
import { Icon } from '../chrome/icons';
import { Btn } from '../chrome/fields';
import { toast, errorMessage } from '../chrome/Toast';
import {
  claimMediaPlayback,
  registerMediaPlayer,
  mediaEpoch,
  loadVideoSource,
  openOriginalMedia,
  rebuildMediaPreview,
  describeMediaError,
  mediaErrorFrom,
  formatMediaTime,
  useVideoPoster,
} from '../state/media';
import type { MediaErrorInfo, MediaTargetKind, VideoSource } from '../state/media';
import { S } from '../state/state';

let playerSeq = 0;

export function VideoPlayer({
  asset,
  compact = false,
  large = false,
  mediaKind = 'asset',
}: {
  asset: Asset;
  compact?: boolean;
  large?: boolean;
  mediaKind?: MediaTargetKind;
}) {
  const poster = useVideoPoster(asset.kind === 'video' ? asset : undefined, mediaKind);
  const [phase, setPhase] = useState<'poster' | 'preparing' | 'playing' | 'error'>('poster');
  const [source, setSource] = useState<VideoSource | null>(null);
  const [error, setError] = useState<MediaErrorInfo | null>(null);
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [paused, setPaused] = useState(true);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(asset.duration ?? 0);
  const [muted, setMuted] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // imported clips keep their own shape (portrait / square / wide) instead of a fixed 16:10 box
  const [frameRatio, setFrameRatio] = useState<number | null>(asset.width && asset.height ? asset.width / asset.height : null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const sourceRef = useRef<VideoSource | null>(null);
  const runRef = useRef(0);
  const startingRef = useRef(false);
  const seekingRef = useRef(false);
  const triedProxyRef = useRef(false);
  const keyRef = useRef('');
  if (!keyRef.current) keyRef.current = `video-${++playerSeq}`;
  const stopRef = useRef<() => void>(() => undefined);

  const epoch = mediaEpoch.value;
  const lastEpochRef = useRef(epoch);
  const lastAssetRef = useRef(asset.id);
  const posterStateRef = useRef(poster);
  posterStateRef.current = poster;

  const releaseSource = () => {
    const old = sourceRef.current;
    sourceRef.current = null;
    if (old) {
      try {
        old.release();
      } catch {
        /* best effort */
      }
    }
  };

  const stopPlayer = (resetToPoster = true) => {
    runRef.current++;
    startingRef.current = false;
    const v = videoRef.current;
    if (v) {
      try {
        v.pause();
      } catch {
        /* already gone */
      }
    }
    releaseSource();
    setSource(null);
    setPaused(true);
    setProgress(null);
    setError(null);
    setNote(null);
    if (resetToPoster) {
      setPhase('poster');
      setCurrent(0);
      setDuration(asset.duration ?? 0);
    }
  };
  stopRef.current = () => stopPlayer(true);

  // register this player so another play / a shot switch can stop and unload it
  useEffect(() => {
    const off = registerMediaPlayer(keyRef.current, () => stopRef.current());
    return () => {
      off();
      runRef.current++;
      const v = videoRef.current;
      if (v) {
        try {
          v.pause();
        } catch {
          /* already gone */
        }
      }
      const old = sourceRef.current;
      sourceRef.current = null;
      try {
        old?.release();
      } catch {
        /* best effort */
      }
    };
  }, []);

  // changing the asset in the same detail panel resets the player
  useEffect(() => {
    if (lastAssetRef.current === asset.id) return;
    lastAssetRef.current = asset.id;
    triedProxyRef.current = false;
    setFrameRatio(asset.width && asset.height ? asset.width / asset.height : null);
    stopRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id]);

  // poster dimensions are the true clip shape until the <video> reports its own metadata
  const posterW = poster.status === 'ready' ? poster.width ?? 0 : 0;
  const posterH = poster.status === 'ready' ? poster.height ?? 0 : 0;
  useEffect(() => {
    if (posterW > 0 && posterH > 0) setFrameRatio(posterW / posterH);
  }, [posterW, posterH]);

  // switching shots stops every player and releases any proxy blob URL
  useEffect(() => {
    if (lastEpochRef.current === epoch) return;
    lastEpochRef.current = epoch;
    triedProxyRef.current = false;
    stopRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);

  // keep the element's muted flag in sync
  useEffect(() => {
    const v = videoRef.current;
    if (v) v.muted = muted;
  }, [muted, source]);

  // start / resume playback after the <video> mounts
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !source || paused) return;
    v.muted = muted;
    const p = v.play();
    if (p && typeof p.catch === 'function') {
      void p.catch(() => {
        // WebViews often block sound autoplay after an async prepare; retry muted once, then stay paused
        if (!v.muted) {
          v.muted = true;
          setMuted(true);
          setNote('已静音自动播放，点扬声器开声音');
          void v.play().catch(() => {
            setPaused(true);
            setNote('浏览器拦截了自动播放，点画面上的播放键继续');
          });
          return;
        }
        setPaused(true);
        setNote('浏览器拦截了自动播放，点画面上的播放键继续');
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, paused]);

  const finishError = (err: MediaErrorInfo) => {
    releaseSource();
    setSource(null);
    setProgress(null);
    setPaused(true);
    setError(err);
    setPhase('error');
    setNote(null);
  };

  const beginPlayback = async (forceProxy = false) => {
    if (startingRef.current) return;
    startingRef.current = true;
    const run = ++runRef.current;
    claimMediaPlayback(keyRef.current);
    releaseSource();
    setError(null);
    setNote(null);
    setProgress(null);
    setPaused(true);
    setPhase('preparing');
    let res: Awaited<ReturnType<typeof loadVideoSource>>;
    try {
      res = await loadVideoSource(
        asset,
        {
          forceProxy,
          onProgress: (loaded, total) => {
            if (runRef.current === run) setProgress({ loaded, total });
          },
        },
        mediaKind,
      );
    } catch (e) {
      res = { ok: false, error: mediaErrorFrom(e) };
    }
    startingRef.current = false;
    if (runRef.current !== run) {
      try {
        res.source?.release();
      } catch {
        /* best effort */
      }
      return;
    }
    if (!res.ok || !res.source) {
      finishError(res.error ?? describeMediaError('preview_failed'));
      return;
    }
    sourceRef.current = res.source;
    setSource(res.source);
    setCurrent(0);
    setDuration(asset.duration ?? 0);
    setPhase('playing');
    setPaused(false);
    if (res.source.variant === 'proxy') {
      setNote(compact ? '正在播放小代理片' : S.transport?.mode === 'surface' ? '直连不可用，正在播放小代理片；需要原画质可以打开原片' : '正在播放小代理片');
    }
  };

  const toggle = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      claimMediaPlayback(keyRef.current);
      setNote(null);
      const p = v.play();
      if (p && typeof p.catch === 'function') {
        void p.catch(() => setPaused(true));
      }
    } else {
      v.pause();
    }
  };

  const seekTo = (value: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(value)) return;
    const limit = duration > 0 ? duration : value;
    const clamped = Math.max(0, Math.min(value, limit));
    try {
      v.currentTime = clamped;
    } catch {
      /* the browser may reject seeking before metadata is ready */
    }
    setCurrent(clamped);
  };

  const openOriginal = async () => {
    try {
      await openOriginalMedia(asset, mediaKind);
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const rebuild = async () => {
    if (rebuilding) return;
    setRebuilding(true);
    setNote(null);
    try {
      // a poster-only failure only needs a new poster; a playback failure also rebuilds the proxy
      const kinds: ('poster' | 'proxy')[] = phase === 'error' ? ['poster', 'proxy'] : ['poster'];
      const preview = await rebuildMediaPreview(asset, kinds, mediaKind);
      const failedItem = kinds.map((k) => preview[k]).find((item) => !item?.ok);
      if (failedItem) {
        if (phase === 'error') {
          setError(describeMediaError(failedItem.code, failedItem.error));
          setPhase('error');
        } else {
          setPhase('poster');
        }
        setRebuilding(false);
        toast('重建预览没有成功；原片已保存，可以稍后再试', 'err');
        return;
      }
      toast('预览已重建，正在重试播放');
      setError(null);
      triedProxyRef.current = false;
      setPhase('poster');
      setRebuilding(false);
      void beginPlayback(false);
    } catch (e) {
      setError(mediaErrorFrom(e));
      setPhase('error');
      setRebuilding(false);
      toast('重建预览失败；原片已保存', 'err');
    }
  };

  const handleVideoError = () => {
    const active = sourceRef.current;
    if (!active) return;
    // direct playback failed (host blocked media-src, unsupported original codec, expired URL):
    // silently retry once with the small proxy clip; if the proxy is also unavailable we report
    if (active.variant === 'original' && !triedProxyRef.current) {
      triedProxyRef.current = true;
      releaseSource();
      setSource(null);
      setNote(S.transport?.mode === 'surface' ? '直连播放被宿主拦截，改用小代理片…' : '直接播放失败，改用小代理片再试…');
      void beginPlayback(true);
      return;
    }
    finishError(describeMediaError('preview_failed', '原片已保存，但浏览器没能播放这个视频（或预览地址已过期）。'));
  };

  const cls = `video-player${compact ? ' is-compact' : ''}${large ? ' is-large' : ''}`;
  const ratio = frameRatio ?? 16 / 10;
  const frameStyle = phase === 'error' ? undefined : { aspectRatio: String(ratio) };

  if (phase === 'poster' || phase === 'preparing') {
    const posterFailed = poster.status === 'failed';
    const posterError = poster.status === 'failed' ? poster.error : null;
    return (
      <div class={`${cls} is-poster`} data-video-player data-video-asset={asset.id} data-video-state={phase} data-video-ratio={ratio.toFixed(4)} style={frameStyle}>
        <button
          type="button"
          class="video-poster"
          data-video-poster
          aria-label={`播放 ${asset.label || asset.name}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => void beginPlayback(false)}
        >
          {poster.status === 'ready' ? (
            <img src={poster.url} alt="" data-video-poster-img />
          ) : (
            <span class="video-poster-empty">
              <Icon name={posterFailed ? 'alert' : 'video'} size={compact ? 22 : 30} />
            </span>
          )}
          {posterFailed && (
            <span class={`video-poster-badge${posterError?.sourceMissing ? ' is-bad' : ''}`} data-video-poster-failed>
              {posterError?.sourceMissing ? '原片文件丢失' : '预览失败'}
            </span>
          )}
          {phase === 'preparing' ? (
            <span class="video-preparing" data-video-preparing>
              <span class="spin" />
              {progress && progress.total > 0 ? `准备代理片 ${Math.min(100, Math.round((progress.loaded / progress.total) * 100))}%` : '正在准备播放…'}
            </span>
          ) : (
            <span class="video-poster-play" data-video-play>
              <Icon name="play" size={compact ? 18 : 22} />
            </span>
          )}
          {!!asset.duration && !posterFailed && <span class="video-poster-meta num">{formatMediaTime(asset.duration)}</span>}
        </button>
        {posterError && phase === 'poster' && (
          <div class="video-poster-note" data-video-poster-error>
            <span>{posterError.sourceMissing ? '原片文件丢失' : '原片已保存 · 预览失败'}</span>
            {!posterError.sourceMissing && (
              <button
                type="button"
                class="video-link"
                data-video-rebuild-poster
                onClick={(e) => {
                  e.stopPropagation();
                  void rebuild();
                }}
              >
                重建预览
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div class={`${cls} is-error`} data-video-player data-video-asset={asset.id} data-video-state="error" onPointerDown={(e) => e.stopPropagation()}>
        <div class="video-error" data-video-error data-video-error-code={error?.code ?? ''} role="alert">
          <Icon name="alert" size={18} />
          <div class="video-error-body">
            <strong data-video-error-title>{error?.sourceMissing ? '原片文件丢失' : '原片已保存，预览失败'}</strong>
            <span class="small muted" data-video-error-detail>
              {error?.message ?? '预览没能加载（原片没有改动）。'}
            </span>
          </div>
          <div class="video-error-actions">
            {!error?.sourceMissing && (
              <Btn sm kind="primary" icon="refresh" data-video-rebuild disabled={rebuilding} onClick={() => void rebuild()}>
                {rebuilding ? '正在重建…' : '重建预览'}
              </Btn>
            )}
            {!error?.sourceMissing && (
              <Btn sm kind="outline" icon="external-link" data-video-original disabled={rebuilding} onClick={() => void openOriginal()}>
                打开原片
              </Btn>
            )}
            <Btn sm kind="ghost" data-video-retry disabled={rebuilding} onClick={() => void beginPlayback(false)}>
              重试播放
            </Btn>
            <Btn sm kind="ghost" data-video-back disabled={rebuilding} onClick={() => stopPlayer(true)}>
              返回海报
            </Btn>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      class={`${cls} is-playing`}
      data-video-player
      data-video-asset={asset.id}
      data-video-state="playing"
      data-video-variant={source?.variant ?? ''}
      data-video-paused={paused ? '1' : '0'}
      data-video-ratio={ratio.toFixed(4)}
      style={frameStyle}
      onPointerDown={(e) => e.stopPropagation()}
      onDblClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <video
        ref={videoRef}
        class="video-el"
        data-video-el
        src={source?.url}
        playsInline
        preload="metadata"
        muted={muted}
        onClick={toggle}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : asset.duration ?? 0;
          setDuration(d);
          setCurrent(v.currentTime || 0);
          if (v.videoWidth > 0 && v.videoHeight > 0) setFrameRatio(v.videoWidth / v.videoHeight);
        }}
        onTimeUpdate={(e) => {
          if (seekingRef.current) return;
          setCurrent(e.currentTarget.currentTime || 0);
        }}
        onPlay={() => setPaused(false)}
        onPause={() => {
          if (sourceRef.current) setPaused(true);
        }}
        onEnded={() => setPaused(true)}
        onError={() => handleVideoError()}
      />
      {paused && (
        <button type="button" class="video-big-play" data-video-big-play aria-label="播放" onClick={toggle}>
          <Icon name="play" size={24} />
        </button>
      )}
      <div class="video-controls" data-video-controls>
        <button type="button" class="video-ctrl" data-video-toggle aria-label={paused ? '播放' : '暂停'} onClick={toggle}>
          <Icon name={paused ? 'play' : 'pause'} size={15} />
        </button>
        <span class="video-time num" data-video-time>
          {formatMediaTime(current)} / {formatMediaTime(duration)}
        </span>
        <input
          type="range"
          class="video-seek"
          data-video-seek
          aria-label="播放进度"
          min="0"
          max={Math.max(duration || 0, 0.01)}
          step="0.01"
          value={Math.min(current, Math.max(duration || 0, 0.01))}
          onPointerDown={(e) => {
            e.stopPropagation();
            seekingRef.current = true;
          }}
          onPointerUp={() => {
            seekingRef.current = false;
          }}
          onKeyUp={() => {
            seekingRef.current = false;
          }}
          onInput={(e) => {
            seekingRef.current = true;
            seekTo(Number((e.currentTarget as HTMLInputElement).value));
          }}
          onChange={(e) => {
            seekTo(Number((e.currentTarget as HTMLInputElement).value));
            seekingRef.current = false;
          }}
        />
        <button type="button" class="video-ctrl" data-video-mute aria-label={muted ? '取消静音' : '静音'} onClick={() => setMuted((m) => !m)}>
          <Icon name={muted ? 'volume-off' : 'volume'} size={15} />
        </button>
        {source?.variant === 'proxy' && (
          <button type="button" class="video-ctrl-text" data-video-original aria-label="打开原片" title="打开原片" onClick={() => void openOriginal()}>
            <Icon name="external-link" size={13} />
            {!compact && <span>打开原片</span>}
          </button>
        )}
      </div>
      {note && (
        <div class="video-note" data-video-note>
          {note}
        </div>
      )}
    </div>
  );
}
