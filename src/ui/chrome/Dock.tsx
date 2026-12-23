// Bottom dock: ONLY view switching + undo/redo (fixed width, buttons never shift between views).
// Page-level actions live in the page headers; canvas 添加卡片/整理 sit in their own separate group.
import { Icon } from './icons';
import { S, VIEWS, commit, episode, redo, setLayout, undo } from '../state/store';
import { fitFor, fitView, measureExpanded, openAddAtCenter, scheduleViewportSave, vp } from '../canvas/viewport';
import { clearViewportTimer } from '../state/viewportTimer';
import { markUndoCamera } from '../state/undoCamera';
import { tidyLayout } from '../../core/layout';
import { castOf } from '../../core/selectors';

const canvasEl = () => document.querySelector('.canvas') as HTMLElement | null;

function setZoom(zoom: number) {
  const el = canvasEl();
  if (!el) return;
  const r = el.getBoundingClientRect();
  const v = vp.value;
  const next = Math.min(2.5, Math.max(0.2, zoom));
  const cx = r.width / 2;
  const cy = r.height / 2;
  vp.value = { zoom: next, x: cx - ((cx - v.x) * next) / v.zoom, y: cy - ((cy - v.y) * next) / v.zoom };
  scheduleViewportSave();
}

/**
 * 整理: scenes in story order, everything attached to a scene stacked under it (each shared card
 * once), loose cards in a bottom row. Uses the measured expanded card sizes, commits the new
 * positions and the fitted camera in one undoable step, and writes the pre-tidy camera into the
 * snapshot so a single undo brings both the cards and the view back.
 */
function tidy() {
  const el = canvasEl();
  const ep = episode.value;
  const project = S.project.value;
  if (!ep || !project) return;
  clearViewportTimer();
  const viewportNow = { ...vp.value };
  setLayout(ep.id, {}, viewportNow);
  const cur = episode.value;
  const base = S.project.value;
  if (!cur || !base) return;
  markUndoCamera(base, viewportNow);
  const sizes = measureExpanded(el);
  const layout = structuredClone(cur.layout);
  const related: Record<string, string[]> = {};
  for (const sceneId of cur.scenes) {
    const scene = project.scenes[sceneId];
    if (!scene) continue;
    related[sceneId] = [`board:${sceneId}`, ...castOf(project, scene).map((id) => `character:${id}`), ...(scene.locationId ? [`location:${scene.locationId}`] : []), ...(scene.refs ?? []).map((id) => `asset:${id}`)];
  }
  tidyLayout(layout, cur.scenes, related, Math.max(2, Math.round(window.innerWidth / 520)), sizes);
  const fitted = fitFor(el, layout, sizes) ?? viewportNow;
  layout.viewport = fitted;
  commit([{ op: 'set_layout', episodeId: cur.id, nodes: layout.nodes, viewport: fitted }]);
  vp.value = fitted;
}

export function Dock() {
  const view = S.view.value;
  const isCanvas = view === 'canvas';
  const hasProject = !!S.project.value;
  return (
    <>
      <nav class="dock" aria-label="视图切换与撤销重做">
        <div class="dock-group">
          {VIEWS.map((v) => (
            <button key={v.id} class={`dock-btn${view === v.id ? ' is-active' : ''}`} title={v.label} onClick={() => (S.view.value = v.id)}>
              <Icon name={v.icon} size={16} />
              <span class="dock-label">{v.label}</span>
              <span class="dock-label dock-label-sm">{v.short}</span>
            </button>
          ))}
        </div>
        <span class="sep" />
        <div class="dock-history">
          <button class="dock-btn" title="撤销 (Ctrl+Z)" aria-label="撤销" disabled={!S.canUndo.value} onClick={undo}>
            <Icon name="undo" size={16} />
          </button>
          <button class="dock-btn" title="重做 (Ctrl+Shift+Z)" aria-label="重做" disabled={!S.canRedo.value} onClick={redo}>
            <Icon name="redo" size={16} />
          </button>
        </div>
      </nav>
      {isCanvas && hasProject && (
        <div class="canvas-tools" role="group" aria-label="画布操作">
          <button class="dock-btn is-primary" title="添加卡片（双击空白处也可以）" onClick={openAddAtCenter}>
            <Icon name="plus" size={16} />
            <span class="dock-label">添加卡片</span>
            <span class="dock-label dock-label-sm">加卡</span>
          </button>
          <button class="dock-btn" title="整理画布：按剧情顺序排好" onClick={tidy}>
            <Icon name="blocks" size={16} />
            <span class="dock-label">整理</span>
            <span class="dock-label dock-label-sm">整理</span>
          </button>
        </div>
      )}
      {isCanvas && hasProject && (
        <div class="zoom">
          <button class="icon-btn" title="缩小 (-)" onClick={() => setZoom(vp.value.zoom / 1.2)}>
            <Icon name="zoom-out" size={16} />
          </button>
          <button class="zoom-value" title="回到 100%" onClick={() => setZoom(1)}>
            {Math.round(vp.value.zoom * 100)}%
          </button>
          <button class="icon-btn" title="放大 (+)" onClick={() => setZoom(vp.value.zoom * 1.2)}>
            <Icon name="zoom-in" size={16} />
          </button>
          <button class="icon-btn" title="适配画布 (0)" onClick={() => fitView(canvasEl(), episode.value?.layout ?? { nodes: {} })}>
            <Icon name="fit" size={16} />
          </button>
        </div>
      )}
    </>
  );
}
