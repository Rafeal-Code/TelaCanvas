// The storage pair of the 自定义中心: 「存储」 (data dir / projects root / project path / web mode
// link) and 「快照」 (list, create, restore through the snapshot RPCs).
import { useEffect, useState } from 'preact/hooks';
import { Btn, IconBtn } from '../../chrome/fields';
import { confirmDialog } from '../../chrome/Modal';
import { errorMessage, toast } from '../../chrome/Toast';
import { call } from '../../lib/transport';
import type { SnapshotItem } from '../../lib/types';
import { createSnapshot, listSnapshots, restoreSnapshot, saveConfig, S } from '../../state/store';

export function StorageSection() {
  const cfg = S.boot.value?.config;
  const [root, setRoot] = useState(cfg?.projectsRoot ?? '');
  useEffect(() => {
    setRoot(cfg?.projectsRoot ?? '');
  }, [cfg]);
  const saveRoot = async () => {
    if (root.trim() === (cfg?.projectsRoot ?? '')) return;
    try {
      await saveConfig({ projectsRoot: root.trim() });
      toast('已保存项目目录');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const copyPath = async () => {
    const path = S.projectPath.value;
    if (!path) return;
    try {
      await navigator.clipboard.writeText(path);
      toast('已复制项目路径');
    } catch {
      toast('复制失败：浏览器不允许访问剪贴板', 'err');
    }
  };
  const openWeb = async () => {
    try {
      const r = await call<{ url: string | null }>('web.url', {});
      if (r.url) await S.transport?.openLink(r.url);
      else toast('没有可用的整页地址', 'err');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  return (
    <div class="card">
      <div class="card-head">
        <h3>存储</h3>
      </div>
      <div class="card-body">
        <div class="field">
          <span class="field-label">数据目录（配置、快照所在处，只读）</span>
          <input class="input" value={cfg?.dataDir ?? ''} readOnly />
        </div>
        <div class="field">
          <span class="field-label">项目根目录（失焦或回车保存）</span>
          <input
            class="input"
            value={root}
            placeholder="新项目会建在这个目录下"
            onInput={(e) => setRoot((e.currentTarget as HTMLInputElement).value)}
            onBlur={() => void saveRoot()}
            onKeyDown={(e) => e.key === 'Enter' && void saveRoot()}
          />
        </div>
        <div class="field">
          <span class="field-label">当前项目路径</span>
          <div class="row">
            <input class="input" value={S.projectPath.value ?? '（没有打开项目）'} readOnly />
            <Btn sm icon="copy" disabled={!S.projectPath.value} onClick={() => void copyPath()}>
              复制
            </Btn>
          </div>
        </div>
        <div class="row">
          <Btn sm icon="external-link" onClick={() => void openWeb()}>
            在浏览器中整页打开
          </Btn>
        </div>
      </div>
    </div>
  );
}

const EMPTY_SNAPSHOTS: SnapshotItem[] = [];

export function SnapshotsSection() {
  const [items, setItems] = useState<SnapshotItem[]>(EMPTY_SNAPSHOTS);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const refresh = async () => {
    setLoading(true);
    try {
      setItems(await listSnapshots());
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const create = async () => {
    try {
      await createSnapshot(note.trim() || undefined);
      setNote('');
      toast('已创建快照');
      await refresh();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const restore = async (s: SnapshotItem) => {
    const ok = await confirmDialog({
      title: '恢复这份快照？',
      body: `当前项目内容会被替换成 ${new Date(s.savedAt).toLocaleString()} 的版本${s.note ? `（${s.note}）` : ''}。可以用 Ctrl+Z 撤销。`,
      okLabel: '恢复',
    });
    if (!ok) return;
    try {
      await restoreSnapshot(s.id);
      toast('已恢复到这份快照');
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  return (
    <div class="card">
      <div class="card-head">
        <h3>快照</h3>
        <IconBtn icon="refresh" title="刷新列表" onClick={() => void refresh()} />
      </div>
      <div class="card-body">
        <div class="row">
          <input class="input snap-note" placeholder="备注（可留空）" value={note} onInput={(e) => setNote((e.currentTarget as HTMLInputElement).value)} />
          <Btn sm kind="primary" icon="plus" onClick={() => void create()}>
            新建快照
          </Btn>
        </div>
        {loading ? (
          <span class="settings-hint">正在读取快照…</span>
        ) : items.length === 0 ? (
          <div class="empty">还没有快照。改动不满意时，可以回到这里存档的任何一刻。</div>
        ) : (
          items.map((s) => (
            <div key={s.id} class="list-row">
              <span class="small muted" style={{ whiteSpace: 'nowrap' }}>
                {new Date(s.savedAt).toLocaleString()}
              </span>
              <span class="small ellipsis" style={{ flex: 1 }} title={s.note}>
                {s.note || '（无备注）'}
              </span>
              <Btn sm icon="history" onClick={() => void restore(s)}>
                恢复
              </Btn>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
