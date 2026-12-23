// Round 19 多参考: generation mode + three ordinary-reference slots (人物 / 服饰 / 场景).
// Ordinary references are ordered 人物 → 服饰 → 场景 and sent to Studio's Ref2VA multiref path;
// the exact first/last frames stay in the separate FL2VA "按首帧开始" mode.
import { Btn } from '../chrome/fields';
import { Icon } from '../chrome/icons';
import { Popover } from '../chrome/Modal';
import { errorMessage, toast } from '../chrome/Toast';
import { addRefItem, buildRefPlan, formatRefOrder, formatRefPositions, moveRefItem, REF_SLOTS, refItemsOf, removeRefItem, renderModeOf } from '../../core/refs';
import type { Asset, RefSlot, RenderMode, ShotRefItem } from '../../core/types';
import { EntityPicker } from './EntityPicker';
import { useThumb } from '../state/assets';
import { S, commit } from '../state/store';

function RefRow({
  item,
  asset,
  order,
  sent,
  dropped,
  slotPos,
  slotCount,
  onMove,
  onRemove,
}: {
  item: ShotRefItem;
  asset: Asset | undefined;
  order: number | null;
  sent: boolean;
  dropped: boolean;
  slotPos: number;
  slotCount: number;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const image = asset && asset.kind === 'image' ? asset : undefined;
  const { url } = useThumb(image);
  const label = asset?.label || asset?.name || item.assetId;
  return (
    <li
      class={`ref-item${dropped ? ' is-dropped' : ''}`}
      data-ref-item={item.assetId}
      data-ref-order={order ?? ''}
      data-ref-sent={sent ? '1' : '0'}
      data-ref-dropped={dropped ? '1' : undefined}
    >
      <span class="ref-order num" title="最终送出顺序">
        {order ?? '?'}
      </span>
      <span class="ref-thumb" aria-hidden="true">
        {url ? <img src={url} alt="" /> : <Icon name="image" size={14} />}
      </span>
      <span class="ref-item-name ellipsis" title={label}>
        {label}
      </span>
      {dropped && (
        <span class="badge bad ref-item-badge" data-ref-unused>
          不会送出
        </span>
      )}
      {!dropped && !asset && <span class="badge bad ref-item-badge">素材丢失</span>}
      {!dropped && asset && asset.kind !== 'image' && <span class="badge bad ref-item-badge">不是图片</span>}
      <span class="row ref-item-acts">
        <button
          type="button"
          class="icon-btn icon-btn-sm"
          title="在本槽内上移"
          aria-label={`上移 ${label}`}
          data-ref-up={item.assetId}
          disabled={slotPos <= 0}
          onClick={() => onMove(-1)}
        >
          <Icon name="arrow-up" size={12} />
        </button>
        <button
          type="button"
          class="icon-btn icon-btn-sm"
          title="在本槽内下移（和下一张交换顺序）"
          aria-label={`下移 ${label}`}
          data-ref-down={item.assetId}
          disabled={slotPos >= slotCount - 1}
          onClick={() => onMove(1)}
        >
          <Icon name="arrow-down" size={12} />
        </button>
        <button
          type="button"
          class="icon-btn icon-btn-sm danger"
          title="移出参考"
          aria-label={`移出 ${label}`}
          data-ref-remove={item.assetId}
          onClick={onRemove}
        >
          <Icon name="x" size={12} />
        </button>
      </span>
    </li>
  );
}

export function RefsSection({ shotId }: { shotId: string }) {
  const project = S.project.value;
  const shot = project?.shots[shotId];
  if (!project || !shot) return null;
  const mode = renderModeOf(shot);
  const items = refItemsOf(shot);
  const plan = buildRefPlan(project, shot, null);
  const present = new Set(items.map((x) => x.assetId));
  const planOf = (assetId: string) => plan.items.find((x) => x.assetId === assetId);

  const patch = (p: Record<string, unknown>, note?: string) => {
    try {
      commit([{ op: 'update_shot', id: shotId, patch: p }]);
      if (note) toast(note);
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const setMode = (next: RenderMode) => {
    if (next === mode) return;
    patch({ renderMode: next });
  };

  const add = (slot: RefSlot, assetId: string) => {
    const id = assetId.trim();
    if (!id) return;
    if (present.has(id)) {
      toast('这张图已经在参考里了');
      return;
    }
    const nextItems = addRefItem(items, slot, id);
    const p: Record<string, unknown> = { refItems: nextItems };
    if (mode === 'fl2va') p.renderMode = 'multiref';
    patch(
      p,
      mode === 'fl2va'
        ? `已添加参考并切到多参考生成；首帧保留不删，但多参考生成不发送首帧`
        : `已把「${project.assets[id]?.label || project.assets[id]?.name || id}」加入参考`,
    );
  };

  const remove = (assetId: string) => patch({ refItems: removeRefItem(items, assetId) });
  const move = (assetId: string, dir: -1 | 1) => patch({ refItems: moveRefItem(items, assetId, dir) });
  const framesKept = [shot.firstFrame ? '首帧' : '', shot.lastFrame ? '尾帧' : ''].filter(Boolean);

  return (
    <section class="shot-panel-section refs-section" data-shot-refs-section data-refs-mode={mode}>
      <div class="shot-panel-label">
        参考图 <span class="small muted">（普通参考，按顺序送出；不等同于首帧/尾帧）</span>
      </div>
      <div class="refs-mode" role="radiogroup" aria-label="出片方式">
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'fl2va'}
          class={`refs-mode-opt${mode === 'fl2va' ? ' is-on' : ''}`}
          data-ref-mode="fl2va"
          onClick={() => setMode('fl2va')}
        >
          <b>按首帧开始</b>
          <small>用上面的首帧（精确起始帧）</small>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === 'multiref'}
          class={`refs-mode-opt${mode === 'multiref' ? ' is-on' : ''}`}
          data-ref-mode="multiref"
          onClick={() => setMode('multiref')}
        >
          <b>多参考生成</b>
          <small>用下面的人物 / 服饰 / 场景参考图</small>
        </button>
      </div>
      {mode === 'fl2va' ? (
        <p class="small muted refs-mode-hint" data-ref-mode-hint="fl2va">
          当前按首帧开始：首帧是精确起始帧，不计入参考图上限；下面的普通参考图保留在工程里，但不会送进这一版。
        </p>
      ) : (
        framesKept.length > 0 && (
          <div class="callout warn small" data-ref-frame-separate>
            多参考生成不发送{framesKept.join('/')}（精确起始帧只用于「按首帧开始」）；它们保留在工程里，不会删除。
          </div>
        )
      )}
      {REF_SLOTS.map((slot) => {
        const list = items.filter((x) => x.slot === slot.id);
        return (
          <div class="ref-slot" key={slot.id} data-ref-slot={slot.id}>
            <div class="ref-slot-head">
              <span class="ref-slot-title">{slot.label}</span>
              <span class="small muted">{list.length ? `${list.length} 张` : '还没有'}</span>
              <span class="spacer" />
              <Popover
                align="right"
                trigger={(open) => (
                  <Btn sm kind="soft" icon="plus" data-ref-add={slot.id} onClick={open}>
                    添加{slot.label}
                  </Btn>
                )}
              >
                {(close) => (
                  <EntityPicker
                    kinds={['asset']}
                    imagesOnly
                    exclude={[...present]}
                    value=""
                    onChange={(v) => {
                      if (typeof v === 'string' && v) {
                        add(slot.id, v);
                        close();
                      }
                    }}
                  />
                )}
              </Popover>
            </div>
            <div class="small muted ref-slot-hint">{slot.hint}</div>
            {list.length > 0 && (
              <ol class="ref-items" data-ref-list={slot.id}>
                {list.map((it, idx) => {
                  const p = planOf(it.assetId);
                  return (
                    <RefRow
                      key={it.assetId}
                      item={it}
                      asset={project.assets[it.assetId]}
                      order={p?.order ?? null}
                      sent={!!p?.sent}
                      dropped={!!p?.dropped}
                      slotPos={idx}
                      slotCount={list.length}
                      onMove={(dir) => move(it.assetId, dir)}
                      onRemove={() => remove(it.assetId)}
                    />
                  );
                })}
              </ol>
            )}
          </div>
        );
      })}
      {plan.dropped.length > 0 && (
        <div class="callout warn small refs-over" data-refs-over-limit>
          <b>超出上限：Studio 多参考最多收 9 张图。</b> 不会送出：{formatRefPositions(plan.dropped)}。前 9 张会按顺序送出。
        </div>
      )}
      {items.length > 0 && (
        <div class="small muted refs-order-summary" data-refs-order-summary>
          {mode === 'multiref' ? '送出顺序：' : '参考顺序（多参考生成时按此顺序送出）：'}
          {formatRefOrder(plan.items)}
          {plan.dropped.length > 0 ? `（第 ${plan.limit + 1} 张起不会送出）` : ''}
        </div>
      )}
      <p class="small muted refs-note">参考图只用于「多参考生成」，不是精确起始帧；要指定精确开场画面，请用「按首帧开始」和上面的首帧选择。</p>
    </section>
  );
}
