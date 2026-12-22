// Round 15 整场审片: the episode's shots in script order, playing each shot's selected take in
// sequence. Missing shots become timed placeholders; the planned vs real durations stay visible.
// Everything is derived from the live project + take ledger, so swapping V1→V2 changes only that
// shot and reordering shots (drag handle / 上移 / 下移) is a normal undoable move_shot op.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Asset } from '../../core/types';
import { buildReviewPlan } from '../../core/review';
import type { ReviewItemView } from '../../core/review';
import type { RenderTakeView } from '../../core/render';
import { Icon } from '../chrome/icons';
import { Btn } from '../chrome/fields';
import { errorMessage, toast } from '../chrome/Toast';
import { S, commit, episode } from '../state/store';
import { locateShot } from '../state/shotSelection';
import { refreshRenderJobs, renderTakes } from '../state/render';
import { fmtSeconds } from '../lib/format';
import { openRoughcutDialog } from './RoughcutDialog';
import {
  claimMediaPlayback,
  describeMediaError,
  formatMediaTime,
  loadVideoSource,
  mediaEpoch,
  mediaErrorFrom,
  openOriginalMedia,
  registerMediaPlayer,
  useVideoPoster,
} from '../state/media';
import type { MediaErrorInfo, VideoSource } from '../state/media';

function takeAsset(take: RenderTakeView): Asset {
  return {
    id: take.id,
    file: take.file,
    name: `${take.id}.mp4`,
    kind: 'video',
    label: `候选视频 ${take.id}`,
    tags: [],
    bytes: take.bytes,
    ...(take.width != null ? { width: take.width } : {}),
    ...(take.height != null ? { height: take.height } : {}),
    ...(take.duration != null ? { duration: take.duration } : {}),
  };
}

let reviewPlayerSeq = 0;

/** Round 15: a controlled clip player for the review stage (auto-starts when the sequence plays). */
function ReviewPlayer({
  take,
  asset,
  playing,
  onToggle,
  onEnded,
  onBlocked,
}: {
  take: RenderTakeView;
  asset: Asset;
  playing: boolean;
  onToggle: () => void;
  onEnded: () => void;
  onBlocked: (message?: string) => void;
}) {
  const poster = useVideoPoster(asset, 'take');
  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [source, setSource] = useState<VideoSource | null>(null);
  const [error, setError] = useState<MediaErrorInfo | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(take.duration ?? 0);
  const [ratio, setRatio] = useState(take.width && take.height ? take.width / take.height : null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const sourceRef = useRef<VideoSource | null>(null);
  const startingRef = useRef(false);
  const runRef = useRef(0);
  const triedProxyRef = useRef(false);
  const seekingRef = useRef(false);
  const keyRef = useRef('');
  if (!keyRef.current) keyRef.current = `review-${++reviewPlayerSeq}`;
  const playingRef = useRef(playing);
  playingRef.current = playing;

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

  const stop = () => {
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
    setPhase('idle');
    setProgress(null);
    setError(null);
    setNote(null);
    setCurrent(0);
    setDuration(take.duration ?? 0);
  };

  useEffect(() => {
    const off = registerMediaPlayer(keyRef.current, stop);
    return () => {
      off();
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // switching shots stops every player (the same rule as the cards)
  const epoch = mediaEpoch.value;
  const lastEpochRef = useRef(epoch);
  useEffect(() => {
    if (lastEpochRef.current === epoch) return;
    lastEpochRef.current = epoch;
    if (playingRef.current) onBlocked();
    stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epoch]);

  const posterW = poster.status === 'ready' ? poster.width ?? 0 : 0;
  const posterH = poster.status === 'ready' ? poster.height ?? 0 : 0;
  useEffect(() => {
    if (posterW > 0 && posterH > 0) setRatio(posterW / posterH);
  }, [posterW, posterH]);

  const begin = async (forceProxy = false) => {
    if (startingRef.current) return;
    startingRef.current = true;
    const run = ++runRef.current;
    claimMediaPlayback(keyRef.current);
    releaseSource();
    setError(null);
    setNote(null);
    setProgress(null);
    setSource(null);
    setPhase('loading');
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
        'take',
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
      setSource(null);
      setError(res.error ?? describeMediaError('preview_failed'));
      setPhase('error');
      if (playingRef.current) onBlocked();
      return;
    }
    sourceRef.current = res.source;
    setSource(res.source);
    setCurrent(0);
    setDuration(take.duration ?? 0);
    setPhase('ready');
    if (res.source.variant === 'proxy') setNote('正在播放小代理片；需要原画质可以打开原片');
  };

  // start loading as soon as the sequence plays
  useEffect(() => {
    if (playing && phase === 'idle') void begin(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, phase]);

  // play / pause follows the parent's sequence state
  useEffect(() => {
    const v = videoRef.current;
    if (!v || phase !== 'ready' || !source) return;
    if (!playing) {
      try {
        v.pause();
      } catch {
        /* already paused */
      }
      return;
    }
    v.muted = muted;
    const p = v.play();
    if (p && typeof p.catch === 'function') {
      void p.catch(() => {
        if (!v.muted) {
          v.muted = true;
          setMuted(true);
          setNote('已静音自动播放，点扬声器开声音');
          void v.play().catch(() => {
            setNote('浏览器拦截了自动播放，点播放继续');
            onBlocked();
          });
          return;
        }
        setNote('浏览器拦截了自动播放，点播放继续');
        onBlocked();
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, phase, source]);

  const finishError = (err: MediaErrorInfo) => {
    releaseSource();
    setSource(null);
    setProgress(null);
    setError(err);
    setPhase('error');
    setNote(null);
    onBlocked();
  };

  const handleVideoError = () => {
    const active = sourceRef.current;
    if (!active) return;
    if (active.variant === 'original' && !triedProxyRef.current) {
      triedProxyRef.current = true;
      releaseSource();
      setSource(null);
      setNote('直接播放失败，改用小代理片再试…');
      setPhase('loading');
      void begin(true);
      return;
    }
    finishError(describeMediaError('preview_failed', '原片已保存，但浏览器没能播放这个视频（或预览地址已过期）。'));
  };

  const seekTo = (value: number) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(value)) return;
    const limit = duration > 0 ? duration : value;
    const clamped = Math.max(0, Math.min(value, limit));
    try {
      v.currentTime = clamped;
    } catch {
      /* seeking before metadata is ready */
    }
    setCurrent(clamped);
  };

  const retry = () => {
    triedProxyRef.current = false;
    setError(null);
    setPhase('idle');
    if (!playing) onToggle();
  };

  const openOriginal = async () => {
    try {
      await openOriginalMedia(asset, 'take');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const ratioValue = ratio ?? 16 / 9;

  return (
    <div
      class={`review-player review-video-player${phase === 'error' ? ' is-error' : ''}`}
      data-review-player
      data-review-player-take={take.id}
      data-review-player-state={phase}
      data-review-player-playing={playing ? '1' : '0'}
      style={{ aspectRatio: String(ratioValue) }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {phase === 'ready' && source ? (
        <video
          ref={videoRef}
          class="review-video-el"
          data-review-video
          src={source.url}
          playsInline
          preload="auto"
          muted={muted}
          onClick={onToggle}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : take.duration ?? 0;
            if (d > 0) setDuration(d);
            setCurrent(v.currentTime || 0);
            if (v.videoWidth > 0 && v.videoHeight > 0) setRatio(v.videoWidth / v.videoHeight);
          }}
          onTimeUpdate={(e) => {
            if (seekingRef.current) return;
            setCurrent(e.currentTarget.currentTime || 0);
          }}
          onEnded={() => onEnded()}
          onError={() => handleVideoError()}
        />
      ) : (
        <div class="review-poster-wrap" data-review-poster-wrap>
          {poster.status === 'ready' ? (
            <img src={poster.url} alt="" data-review-poster-img />
          ) : (
            <span class="review-poster-empty">
              <Icon name={poster.status === 'failed' ? 'alert' : 'video'} size={28} />
            </span>
          )}
          {phase === 'loading' && (
            <span class="review-poster-overlay" data-review-loading>
              <span class="spin" />
              {progress && progress.total > 0 ? `正在准备 ${Math.min(100, Math.round((progress.loaded / progress.total) * 100))}%` : '正在准备播放…'}
            </span>
          )}
          {phase === 'idle' && (
            <button type="button" class="review-big-play" data-review-big-play aria-label={playing ? '暂停' : '播放这一镜'} onClick={onToggle}>
              <Icon name={playing ? 'pause' : 'play'} size={28} />
            </button>
          )}
        </div>
      )}

      {phase === 'error' && error && (
        <div class="review-player-error" data-review-player-error role="alert">
          <Icon name="alert" size={18} />
          <div class="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
            <strong>{error.sourceMissing ? '原片文件丢失' : '原片已保存，预览失败'}</strong>
            <span class="small muted">{error.message}</span>
          </div>
          <div class="row wrap">
            {!error.sourceMissing && (
              <Btn sm kind="primary" icon="refresh" data-review-retry onClick={() => retry()}>
                重试
              </Btn>
            )}
            {!error.sourceMissing && (
              <Btn sm kind="outline" icon="external-link" onClick={() => void openOriginal()}>
                打开原片
              </Btn>
            )}
          </div>
        </div>
      )}

      {phase !== 'error' && (
        <div class="video-controls review-player-controls">
          <button type="button" class="video-ctrl" data-review-player-toggle aria-label={playing ? '暂停' : '播放'} onClick={onToggle}>
            <Icon name={playing ? 'pause' : 'play'} size={15} />
          </button>
          <span class="video-time num" data-review-player-time>
            {formatMediaTime(current)} / {formatMediaTime(duration)}
          </span>
          <input
            type="range"
            class="video-seek"
            data-review-player-seek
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
          <button
            type="button"
            class="video-ctrl"
            data-review-player-mute
            aria-label={muted ? '取消静音' : '静音'}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              if (videoRef.current) videoRef.current.muted = next;
            }}
          >
            <Icon name={muted ? 'volume-off' : 'volume'} size={15} />
          </button>
          {source?.variant === 'proxy' && (
            <button type="button" class="video-ctrl-text" title="打开原片" aria-label="打开原片" onClick={() => void openOriginal()}>
              <Icon name="external-link" size={13} />
            </button>
          )}
        </div>
      )}
      {note && (
        <div class="video-note" data-review-player-note>
          {note}
        </div>
      )}
    </div>
  );
}

/** Round 15: a missing shot's timed placeholder (walks the sequence on the shot's plan duration). */
function PlaceholderStage({
  item,
  elapsedMs,
  playing,
  onToggle,
  onLocate,
}: {
  item: ReviewItemView;
  elapsedMs: number;
  playing: boolean;
  onToggle: () => void;
  onLocate: () => void;
}) {
  const planned = Math.max(0, item.plannedSeconds);
  const totalMs = Math.max(1, planned * 1000);
  const pct = Math.max(0, Math.min(100, (elapsedMs / totalMs) * 100));
  const elapsedSec = Math.min(planned, elapsedMs / 1000);
  return (
    <div class="review-player review-placeholder" data-review-placeholder data-review-placeholder-shot={item.shotId} data-review-placeholder-reason={item.missingReason ?? ''}>
      <div class="review-placeholder-body">
        <span class="badge warn" data-review-placeholder-badge>
          缺镜占位
        </span>
        <h3 class="review-placeholder-title">
          {item.shotNo} · {item.title}
        </h3>
        <p class="review-placeholder-msg" data-review-placeholder-message>
          {item.missingMessage}
        </p>
        <div class="review-placeholder-meta small muted num">
          <span>计划 {fmtSeconds(planned)} 秒</span>
          <span>实片 无</span>
          <span data-review-placeholder-time>
            占位计时 {formatMediaTime(elapsedSec)} / {formatMediaTime(planned)}
          </span>
        </div>
        <div class="review-placeholder-bar" aria-hidden="true">
          <i style={{ width: `${pct}%` }} data-review-placeholder-progress={String(Math.round(pct))} />
        </div>
        <div class="row wrap">
          <Btn sm kind="primary" icon={playing ? 'pause' : 'play'} data-review-placeholder-toggle onClick={onToggle}>
            {playing ? '暂停' : '按占位时长时间播放'}
          </Btn>
          <Btn sm kind="outline" icon="video" data-review-locate={item.shotId} onClick={onLocate}>
            去处理这一镜
          </Btn>
        </div>
      </div>
    </div>
  );
}

export function ReviewView() {
  const project = S.project.value;
  const ep = episode.value;
  useEffect(() => {
    void refreshRenderJobs();
  }, [ep?.id]);

  const takes = renderTakes.value;
  const plan = project && ep ? buildReviewPlan(project, ep.id, takes) : null;
  const items = plan?.items ?? [];
  const [currentShotId, setCurrentShotId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [placeholderElapsed, setPlaceholderElapsed] = useState(0);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [overEnd, setOverEnd] = useState(false);
  const elapsedRef = useRef(0);

  let idx = currentShotId ? items.findIndex((it) => it.shotId === currentShotId) : -1;
  if (idx < 0) idx = items.length ? 0 : -1;
  const current = idx >= 0 ? items[idx] : null;
  const currentKey = current?.key ?? '';

  const stateRef = useRef({ items, idx, playing });
  stateRef.current = { items, idx, playing };

  // keep the active shot pointing at a real row (first load, deletion, ...)
  useEffect(() => {
    if (!items.length) {
      if (currentShotId) setCurrentShotId(null);
      return;
    }
    if (!currentShotId || !items.some((it) => it.shotId === currentShotId)) {
      setCurrentShotId(items[0].shotId);
    }
  }, [items.map((it) => it.shotId).join('|'), currentShotId]);

  // a changed take / shot starts the placeholder timer fresh
  useEffect(() => {
    elapsedRef.current = 0;
    setPlaceholderElapsed(0);
  }, [currentKey]);

  const advance = (delta = 1) => {
    const { items: list, idx: at } = stateRef.current;
    if (!list.length || at < 0) return;
    const nextIndex = at + delta;
    if (nextIndex < 0) {
      setCurrentShotId(list[0].shotId);
      return;
    }
    if (nextIndex >= list.length) {
      if (delta > 0) {
        setPlaying(false);
        setCompleted(true);
      }
      return;
    }
    setCurrentShotId(list[nextIndex].shotId);
    if (delta > 0) setCompleted(false);
  };

  // timed placeholder advances by itself while the sequence is playing
  useEffect(() => {
    if (!playing || !current || current.kind !== 'placeholder') return;
    const limit = Math.max(1, current.timelineSeconds * 1000);
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      elapsedRef.current = Math.min(limit, elapsedRef.current + Math.max(0, now - last));
      last = now;
      setPlaceholderElapsed(elapsedRef.current);
      if (elapsedRef.current >= limit) {
        clearInterval(timer);
        advance(1);
      }
    }, 50);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, currentKey]);

  // reaching the last shot stops continuous playback with a small done state
  const togglePlay = () => {
    if (!current) return;
    if (completed) {
      setCurrentShotId(items[0]?.shotId ?? null);
      setCompleted(false);
      elapsedRef.current = 0;
      setPlaceholderElapsed(0);
      setPlaying(true);
      return;
    }
    setPlaying((p) => !p);
  };

  const restart = () => {
    if (!items.length) return;
    setCurrentShotId(items[0].shotId);
    setCompleted(false);
    elapsedRef.current = 0;
    setPlaceholderElapsed(0);
    setPlaying(true);
  };

  const jumpTo = (shotId: string) => {
    setCurrentShotId(shotId);
    setCompleted(false);
  };

  const moveBefore = (dragShotId: string, targetShotId: string) => {
    const p = S.project.value;
    if (!p || dragShotId === targetShotId) return;
    const target = p.shots[targetShotId];
    const dragged = p.shots[dragShotId];
    if (!target || !dragged) return;
    const scene = p.scenes[target.sceneId];
    if (!scene) return;
    const list = scene.shots.filter((id) => id !== dragShotId);
    const at = list.indexOf(targetShotId);
    const afterShotId = at > 0 ? list[at - 1] : null;
    const changes = commit([{ op: 'move_shot', id: dragShotId, toSceneId: scene.id, afterShotId }]);
    if (changes) toast(changes[0] ?? '已调整镜头顺序（可以撤销）');
  };

  const moveAfter = (dragShotId: string, targetShotId: string) => {
    const p = S.project.value;
    if (!p || dragShotId === targetShotId) return;
    const target = p.shots[targetShotId];
    if (!target) return;
    const scene = p.scenes[target.sceneId];
    if (!scene) return;
    if (scene.shots.includes(dragShotId) && scene.shots[scene.shots.indexOf(dragShotId) - 1] === targetShotId) return; // already right after
    const changes = commit([{ op: 'move_shot', id: dragShotId, toSceneId: scene.id, afterShotId: targetShotId }]);
    if (changes) toast(changes[0] ?? '已调整镜头顺序（可以撤销）');
  };

  const moveToEnd = (dragShotId: string) => {
    const p = S.project.value;
    if (!p || !ep) return;
    const lastSceneId = [...ep.scenes].reverse().find((id) => p.scenes[id]);
    if (!lastSceneId) return;
    const scene = p.scenes[lastSceneId];
    const list = scene.shots.filter((id) => id !== dragShotId);
    const afterShotId = list.length ? list[list.length - 1] : null;
    if (scene.shots[scene.shots.length - 1] === dragShotId) return;
    const changes = commit([{ op: 'move_shot', id: dragShotId, toSceneId: scene.id, afterShotId }]);
    if (changes) toast(changes[0] ?? '已调整镜头顺序（可以撤销）');
  };

  const moveStep = (shotId: string, delta: -1 | 1) => {
    const at = items.findIndex((it) => it.shotId === shotId);
    const target = items[at + delta];
    if (at < 0 || !target) return;
    if (delta < 0) moveBefore(shotId, target.shotId);
    else moveAfter(shotId, target.shotId);
  };

  if (!project || !ep || !plan) return null;
  const firstShotLabel = items[0] ? `${items[0].shotNo} · ${items[0].title}` : '';

  return (
    <div class="page page-wide review-page" data-review-view data-review-episode={ep.id}>
      <div class="page-head">
        <h1 class="page-title">整场审片</h1>
        <p class="page-desc">按剧本顺序连续播放每镜已选用的版本。缺镜用有时长的占位，计划时长和实片时长都标在下面。</p>
        <div class="page-actions">
          <Btn kind="outline" icon="refresh" onClick={() => void refreshRenderJobs()}>
            刷新候选
          </Btn>
          <Btn kind="primary" icon="download" data-review-roughcut-open onClick={openRoughcutDialog}>
            粗剪导出
          </Btn>
        </div>
      </div>

      <div class="card review-summary" data-review-summary>
        <div class="review-summary-item">
          <span class="small muted">计划总长</span>
          <strong class="num" data-review-planned>
            {fmtSeconds(plan.plannedSeconds)} 秒
          </strong>
        </div>
        <div class="review-summary-item">
          <span class="small muted">实片总长</span>
          <strong class="num" data-review-actual>
            {fmtSeconds(plan.actualSeconds)} 秒
          </strong>
        </div>
        <div class="review-summary-item">
          <span class="small muted">含占位时间线</span>
          <strong class="num" data-review-timeline>
            {fmtSeconds(plan.timelineSeconds)} 秒
          </strong>
        </div>
        <div class="review-summary-item">
          <span class="small muted">镜头</span>
          <strong class="num">
            已选 {plan.videoCount} 镜 · 缺镜 <span data-review-missing-count>{plan.missingCount}</span> 镜
          </strong>
        </div>
        <div class="review-summary-actions">
          <Btn kind="primary" icon={playing ? 'pause' : 'play'} data-review-play-toggle onClick={togglePlay}>
            {playing ? '暂停连续播放' : completed ? '从头再播一遍' : '开始连续播放'}
          </Btn>
          <Btn kind="outline" icon="chevron-left" data-review-prev onClick={() => advance(-1)} disabled={!current}>
            上一镜
          </Btn>
          <Btn kind="outline" icon="chevron-right" data-review-next onClick={() => advance(1)} disabled={!current}>
            下一镜
          </Btn>
          <Btn kind="ghost" icon="refresh" data-review-restart onClick={restart} disabled={!items.length}>
            从头开始
          </Btn>
        </div>
        {completed && (
          <div class="review-done small" data-review-done>
            已播完全部镜头。可以「从头再播一遍」，或在下面点任意一镜重看。
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div class="card">
          <div class="empty">这一集还没有镜头。先去分镜表添加或拆分镜，再回来审片。</div>
        </div>
      ) : (
        <div class="review-layout">
          <section class="card review-stage-card" data-review-stage data-review-stage-shot={current?.shotId ?? ''} data-review-stage-kind={current?.kind ?? ''} data-review-stage-take={current?.take?.id ?? ''} data-review-stage-playing={playing ? '1' : '0'}>
            <div class="card-head">
              <span class="badge neutral">{current ? `第 ${current.shotNo} 镜` : '审片台'}</span>
              <h3 class="ellipsis">{current ? current.title : '选择一镜开始审片'}</h3>
              {current?.kind === 'video' && current.take && (
                <span class="badge ok" data-review-stage-badge>
                  已选 {current.takeLabel ?? '版本'}
                </span>
              )}
              {current?.kind === 'placeholder' && (
                <span class="badge warn" data-review-stage-badge>
                  缺镜占位
                </span>
              )}
            </div>
            <div class="card-body review-stage-body">
              {current?.kind === 'video' && current.take ? (
                <ReviewPlayer
                  key={current.key}
                  take={current.take}
                  asset={takeAsset(current.take)}
                  playing={playing}
                  onToggle={togglePlay}
                  onEnded={() => {
                    if (stateRef.current.playing) advance(1);
                  }}
                  onBlocked={(message) => {
                    setPlaying(false);
                    if (message) toast(message);
                  }}
                />
              ) : current ? (
                <PlaceholderStage
                  item={current}
                  elapsedMs={placeholderElapsed}
                  playing={playing}
                  onToggle={togglePlay}
                  onLocate={() => locateShot(current.shotId)}
                />
              ) : (
                <div class="empty">暂无镜头</div>
              )}
              {current && (
                <div class="review-stage-meta small muted">
                  <span>
                    计划 {fmtSeconds(current.plannedSeconds)} 秒 · 实片{' '}
                    {current.kind === 'video' ? `${fmtSeconds(current.actualSeconds ?? 0)} 秒` : '无（占位）'}
                  </span>
                  {current.kind === 'video' && current.take && (
                    <span>
                      {current.take.modelLabel} · 种子 {current.take.seed ?? '—'}
                    </span>
                  )}
                  <span>
                    {current.sceneLabel || `第 ${current.sceneNo} 场`} · 第 {current.shotNo} 镜
                  </span>
                </div>
              )}
            </div>
          </section>

          <section class="card review-list-card" data-review-list>
            <div class="card-head">
              <h3>镜头顺序</h3>
              <span class="small muted">拖动左侧把手调整顺序（可以撤销）</span>
            </div>
            <div class="review-list" data-review-list-body>
              {items.map((item, i) => {
                const active = current?.shotId === item.shotId;
                const isOver = overId === item.shotId && dragId && dragId !== item.shotId;
                return (
                  <div
                    key={item.key}
                    class={`review-item${active ? ' is-active' : ''}${item.kind === 'placeholder' ? ' is-missing' : ''}${isOver ? ' is-drop-target' : ''}${dragId === item.shotId ? ' is-dragging' : ''}`}
                    data-review-item
                    data-review-shot={item.shotId}
                    data-review-kind={item.kind}
                    data-review-take={item.take?.id ?? ''}
                    data-review-active={active ? '1' : '0'}
                    data-review-scene={item.sceneId}
                    data-review-planned={String(item.plannedSeconds)}
                    data-review-actual={item.actualSeconds == null ? '' : String(item.actualSeconds)}
                    data-review-timeline={String(item.timelineSeconds)}
                    data-review-missing-reason={item.missingReason ?? ''}
                    data-review-order={String(i + 1)}
                    draggable
                    onDragStart={(e) => {
                      setDragId(item.shotId);
                      setCompleted(false);
                      try {
                        e.dataTransfer?.setData('text/plain', item.shotId);
                        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                      } catch {
                        /* some WebViews restrict dataTransfer */
                      }
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setOverId(null);
                      setOverEnd(false);
                    }}
                    onDragOver={(e) => {
                      if (!dragId || dragId === item.shotId) return;
                      e.preventDefault();
                      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
                      setOverId(item.shotId);
                      setOverEnd(false);
                    }}
                    onDragLeave={() => {
                      if (overId === item.shotId) setOverId(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const from = dragId || (() => { try { return e.dataTransfer?.getData('text/plain') ?? ''; } catch { return ''; } })();
                      if (from && from !== item.shotId) moveBefore(from, item.shotId);
                      setDragId(null);
                      setOverId(null);
                      setOverEnd(false);
                    }}
                    onClick={() => jumpTo(item.shotId)}
                  >
                    <span class="review-item-grip" title="拖动排序" data-review-drag>
                      <Icon name="grip" size={16} />
                    </span>
                    <span class="review-item-order num">{i + 1}</span>
                    <span class="review-item-main">
                      <span class="review-item-head">
                        <strong class="review-item-no">{item.shotNo}</strong>
                        <span class="review-item-title ellipsis">{item.title}</span>
                        {item.kind === 'video' ? (
                          <span class="badge ok" data-review-badge>
                            已选 {item.takeLabel ?? '版本'}
                          </span>
                        ) : (
                          <span class="badge warn" data-review-badge>
                            缺镜
                          </span>
                        )}
                      </span>
                      <span class="review-item-sub small muted">
                        <span class="ellipsis">
                          {item.sceneLabel || `第 ${item.sceneNo} 场`}
                        </span>
                        <span class="num" data-review-plan-seconds>
                          计划 {fmtSeconds(item.plannedSeconds)} 秒
                        </span>
                        <span class="num" data-review-actual-seconds>
                          {item.kind === 'video' ? `实片 ${fmtSeconds(item.actualSeconds ?? 0)} 秒` : `占位 ${fmtSeconds(item.plannedSeconds)} 秒`}
                        </span>
                      </span>
                      {item.kind === 'placeholder' && item.missingMessage && (
                        <span class="review-item-missing small" data-review-missing-message>
                          {item.missingMessage}
                        </span>
                      )}
                    </span>
                    <span class="review-item-actions">
                      {item.kind === 'placeholder' && (
                        <button
                          type="button"
                          class="video-link"
                          data-review-locate={item.shotId}
                          title="在画布上打开这一镜处理"
                          onClick={(e) => {
                            e.stopPropagation();
                            locateShot(item.shotId);
                          }}
                        >
                          去处理
                        </button>
                      )}
                      <button
                        type="button"
                        class="icon-btn icon-btn-sm"
                        title="上移"
                        aria-label="上移"
                        data-review-move-up
                        disabled={i === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveStep(item.shotId, -1);
                        }}
                      >
                        <Icon name="chevron-up" size={14} />
                      </button>
                      <button
                        type="button"
                        class="icon-btn icon-btn-sm"
                        title="下移"
                        aria-label="下移"
                        data-review-move-down
                        disabled={i === items.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveStep(item.shotId, 1);
                        }}
                      >
                        <Icon name="chevron-down" size={14} />
                      </button>
                    </span>
                  </div>
                );
              })}
              <div
                class={`review-drop-end${overEnd ? ' is-drop-target' : ''}`}
                data-review-drop-end
                onDragOver={(e) => {
                  if (!dragId) return;
                  e.preventDefault();
                  setOverId(null);
                  setOverEnd(true);
                }}
                onDragLeave={() => setOverEnd(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = dragId || (() => { try { return e.dataTransfer?.getData('text/plain') ?? ''; } catch { return ''; } })();
                  if (from) moveToEnd(from);
                  setDragId(null);
                  setOverId(null);
                  setOverEnd(false);
                }}
              >
                拖到这里放到最后
              </div>
            </div>
          </section>
        </div>
      )}
      {firstShotLabel && !current && <span class="small faint">第一镜：{firstShotLabel}</span>}
    </div>
  );
}
