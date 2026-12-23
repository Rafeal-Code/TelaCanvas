// Round 22 旧作迁入 dialog: pick a TelaCanvas backup JSON → read-only scan preview → explicitly
// import mappable shots as a new scene; ambiguous items stay in 待认领; repeats are deduped; the
// old backup and media folders are never modified.
import { useEffect, useState } from 'preact/hooks';
import type { LegacyScanView, LegacyShotView, LegacyUnclaimedView } from '../../core/legacyImport';
import { pushModal } from '../chrome/Modal';
import { Btn, Spinner } from '../chrome/fields';
import { Icon } from '../chrome/icons';
import { errorMessage, toast } from '../chrome/Toast';
import { S } from '../state/store';
import {
  importLegacySelection,
  lastLegacyPath,
  legacyImportError,
  legacyImporting,
  legacyImportResult,
  legacyScan,
  legacyScanError,
  legacyScanning,
  pickLegacyFile,
  refreshLegacyLedger,
  resetLegacyScan,
  runLegacyScan,
} from '../state/legacy';
import { fmtSeconds } from '../lib/format';

function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}


function fileMeta(m: { bytes?: number; width?: number; height?: number; duration?: number }): string {
  const bits: string[] = [];
  if (m.width && m.height) bits.push(`${m.width}×${m.height}`);
  if (m.duration != null) bits.push(`${fmtSeconds(m.duration)} 秒`);
  if (m.bytes != null) bits.push(fmtBytes(m.bytes));
  return bits.join(' · ');
}

function ShotRow({ shot, checked, disabled, onToggle }: { shot: LegacyShotView; checked: boolean; disabled: boolean; onToggle: (on: boolean) => void }) {
  const first = shot.firstFrame;
  const clips = shot.clips;
  const mainClip = clips.find((c) => c.isCurrent) ?? clips[0];
  const paramsText = shot.params.length ? shot.params.map((p) => `${p.label}=${p.value}`).join(' · ') : '';
  return (
    <div
      class={`legacy-shot${checked ? ' is-checked' : ''}${shot.selectable ? '' : ' is-skipped'}`}
      data-legacy-shot={shot.id}
      data-legacy-shot-selectable={shot.selectable ? '1' : '0'}
      data-legacy-shot-board={shot.boardIndex}
      data-legacy-shot-no={shot.shotNo != null ? shot.shotNo : ''}
    >
      <label class="legacy-shot-check">
        <input
          type="checkbox"
          data-legacy-check={shot.id}
          checked={checked}
          disabled={!shot.selectable || disabled}
          onChange={(e) => onToggle((e.currentTarget as HTMLInputElement).checked)}
        />
      </label>
      <div class="legacy-shot-main">
        <div class="legacy-shot-head">
          <b class="legacy-shot-title">
            {shot.boardTitle} · {shot.shotNo != null ? `镜头 ${shot.shotNo}` : shot.title}
          </b>
          {shot.skipReason === 'already_imported' && (
            <span class="badge warn" data-legacy-skip="already_imported">
              已导入过
            </span>
          )}
          {shot.skipReason === 'duplicate' && (
            <span class="badge neutral" data-legacy-skip="duplicate">
              重复
            </span>
          )}
          {!shot.selectable && !shot.skipReason && <span class="badge warn">待认领</span>}
          <span class="small muted num">{shot.duration} 秒</span>
          {shot.aspect && <span class="badge neutral">{shot.aspect}</span>}
          {shot.renderMode && <span class="badge info">{shot.renderMode === 'multiref' ? '多参考' : '首帧'}</span>}
        </div>
        {shot.prompt && (
          <div class="legacy-shot-prompt small" title={shot.prompt} data-legacy-shot-prompt>
            {shot.prompt.length > 240 ? `${shot.prompt.slice(0, 240)}…` : shot.prompt}
          </div>
        )}
        <div class="legacy-shot-facts small muted">
          {first ? (
            <span class={`legacy-fact${first.exists ? ' ok' : ' bad'}`} data-legacy-first-frame={first.exists ? 'ok' : 'missing'}>
              <Icon name="image" size={12} /> 首帧 {first.name}
              {first.exists ? `（${fileMeta(first)}）` : '（原文件不存在，已移入待认领）'}
            </span>
          ) : (
            <span class="legacy-fact">首帧：无</span>
          )}
          {mainClip ? (
            <span class={`legacy-fact${mainClip.exists ? ' ok' : ' bad'}`} data-legacy-clip={mainClip.exists ? 'ok' : 'missing'}>
              <Icon name="film" size={12} /> 片段 {clips.length} 个 · {mainClip.name}
              {mainClip.isCurrent ? '（旧作当前版本）' : ''}
              {mainClip.exists ? `（${fileMeta(mainClip)}）` : '（原文件不存在，已移入待认领）'}
            </span>
          ) : (
            <span class="legacy-fact">片段：无</span>
          )}
          {shot.refs.length > 0 && (
            <span class="legacy-fact" data-legacy-refs={shot.refs.length}>
              <Icon name="layers" size={12} /> 参考图 {shot.refs.length} 张
            </span>
          )}
          {shot.refsText && <span class="legacy-fact">旧作素材：{shot.refsText}</span>}
        </div>
        {paramsText && (
          <div class="small muted legacy-shot-params" data-legacy-params>
            旧作参数：{paramsText}
          </div>
        )}
        {shot.skipLabel && !shot.selectable && <div class="small muted legacy-shot-skip">{shot.skipLabel}</div>}
        {shot.warnings.length > 0 && (
          <div class="small legacy-shot-warn" data-legacy-shot-warnings>
            {shot.warnings.join('；')}
          </div>
        )}
      </div>
    </div>
  );
}

function UnclaimedRow({ item }: { item: LegacyUnclaimedView }) {
  return (
    <div class="legacy-unclaimed-row" data-legacy-unclaimed={item.id} data-legacy-unclaimed-kind={item.kind}>
      <div class="legacy-unclaimed-main">
        <span class="legacy-unclaimed-label">{item.label}</span>
        <span class="small muted">{item.reason}</span>
        {item.filePath && (
          <span class="small faint ellipsis" title={item.filePath} data-legacy-unclaimed-path>
            {item.filePath}
          </span>
        )}
      </div>
      <span class={`badge ${item.status === 'imported' ? 'ok' : item.filePath && !item.exists ? 'neutral' : 'warn'}`}>
        {item.status === 'imported' ? '已认领' : !item.filePath ? '待认领' : item.exists ? '待认领' : '文件不存在'}
      </span>
    </div>
  );
}

function ScanSummary({ scan }: { scan: LegacyScanView }) {
  const s = scan.summary;
  return (
    <div class="legacy-summary small" data-legacy-summary>
      <div class="legacy-summary-head">
        <b>{scan.sourceName}</b>
        <span class="muted num">{fmtBytes(scan.sourceBytes)}</span>
        {scan.exportedAt && <span class="muted">导出时间 {new Date(scan.exportedAt).toLocaleString()}</span>}
      </div>
      <div class="legacy-summary-chips">
        <span class="chip">画布 {scan.boards.length}</span>
        <span class="chip">可导入镜头 {s.selectable}</span>
        <span class="chip">带首帧 {s.withFirstFrame}</span>
        <span class="chip">带片段 {s.withClips}</span>
        <span class="chip">待认领 {s.unclaimed}</span>
        {(s.alreadyImported > 0 || s.duplicates > 0) && <span class="chip">已跳过 {s.alreadyImported + s.duplicates}</span>}
        <span class="chip">共约 {s.totalDuration} 秒</span>
      </div>
    </div>
  );
}

function ResultView({ close }: { close: () => void }) {
  const result = legacyImportResult.value!;
  const unclaimedPending = result.unclaimedStored;
  return (
    <div class="legacy-dialog" data-legacy-result>
      <div class="callout ok small" data-legacy-result-summary>
        <b>已迁入当前工程：</b>新建 {result.sceneIds.length} 场 · {result.imported.length} 个镜头 · 引用素材 {result.assetsAdded} 个 · 候选片段 {result.takesAdded} 个
        {result.skipped.length > 0 ? ` · 跳过重复 ${result.skipped.length} 条` : ''}
        {unclaimedPending > 0 ? ` · 记入待认领 ${unclaimedPending} 条` : ''}。
      </div>
      <p class="small muted">
        旧作备份和原素材文件夹没有改动；片段复制成当前工程的候选（不会自动替换或选用任何版本）；可映射的首帧/参考图直接引用原文件（未复制）。按 Ctrl+Z 或在画布里继续编辑都可以。
      </p>
      {result.imported.length > 0 && (
        <div class="legacy-result-list">
          {result.imported.map((it) => (
            <div key={it.shotId} class="legacy-result-row" data-legacy-result-shot={it.shotId}>
              <span class="badge info">新 {it.displayNo}</span>
              <span class="ellipsis">{it.boardTitle} · {it.shotNo != null ? `镜头 ${it.shotNo}` : it.title}</span>
              <span class="small muted num">
                {it.takeIds.length ? `${it.takeIds.length} 个片段候选` : '无片段'}
                {it.clipsSkipped ? `（跳过 ${it.clipsSkipped}）` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
      {result.warnings.length > 0 && (
        <div class="callout warn small" data-legacy-result-warnings>
          {result.warnings.map((w, i) => (
            <div key={i}>{w}</div>
          ))}
        </div>
      )}
      <div class="row">
        <span class="spacer" />
        <Btn kind="primary" data-legacy-close onClick={close}>
          完成
        </Btn>
      </div>
    </div>
  );
}

export function openLegacyImportDialog(): void {
  pushModal({
    title: '旧作迁入 · 只读扫描 TelaCanvas 备份',
    size: 'lg',
    render: (close) => ({ body: <LegacyImportDialog close={close} /> }),
  });
}

export function LegacyImportDialog({ close }: { close: () => void }) {
  const project = S.project.value;
  const scan = legacyScan.value;
  const scanning = legacyScanning.value;
  const error = legacyScanError.value || legacyImportError.value;
  const importing = legacyImporting.value;
  const result = legacyImportResult.value;
  const [path, setPath] = useState(() => lastLegacyPath());
  const [checked, setChecked] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    void refreshLegacyLedger();
    return () => resetLegacyScan();
  }, []);

  useEffect(() => {
    if (!scan) {
      setChecked(new Set());
      return;
    }
    setChecked(new Set(scan.shots.filter((s) => s.defaultSelected).map((s) => s.id)));
  }, [scan?.scanId]);

  if (!project) {
    return (
      <div class="legacy-dialog" data-legacy-dialog>
        <div class="callout warn small">先打开一个项目，再把旧作迁入它。旧备份不会被改动。</div>
      </div>
    );
  }

  if (result) return <ResultView close={close} />;

  const browse = async () => {
    try {
      const picked = await pickLegacyFile();
      if (picked) setPath(picked);
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const doScan = async () => {
    if (!path.trim() || scanning) return;
    await runLegacyScan(path.trim());
  };
  const toggle = (id: string, on: boolean) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const toggleAll = (on: boolean) => {
    if (!scan) return;
    setChecked(on ? new Set(scan.shots.filter((s) => s.selectable).map((s) => s.id)) : new Set());
  };
  const submit = async () => {
    if (!scan || importing) return;
    const ids = scan.shots.filter((s) => s.selectable && checked.has(s.id)).map((s) => s.id);
    if (!ids.length) return;
    const res = await importLegacySelection(scan.scanId, ids);
    if (res) toast(`已迁入 ${res.imported.length} 个镜头到「${res.project.title || '当前工程'}」的新场景`);
  };

  const selectable = scan?.shots.filter((s) => s.selectable) ?? [];
  const skipped = scan?.shots.filter((s) => !s.selectable) ?? [];
  const checkedCount = selectable.filter((s) => checked.has(s.id)).length;
  const checkedBoards = new Set(selectable.filter((s) => checked.has(s.id)).map((s) => s.boardIndex)).size;
  const pendingUnclaimed = scan?.unclaimed.filter((u) => u.status === 'pending') ?? [];

  return (
    <div class="legacy-dialog" data-legacy-dialog>
      <div class="callout small legacy-intro">
        <b>只读扫描</b>：读取 TelaCanvas 备份 JSON 与素材文件信息，不改动旧工程、旧备份或旧素材文件夹。只有点「导入所选」才会把可确认的镜头写进当前工程；对不上的放进「待认领」，重复导入自动去重。
      </div>

      <div class="legacy-source">
        <label class="field-label" for="legacy-path-input">
          旧作备份 JSON 路径
        </label>
        <div class="row">
          <input
            id="legacy-path-input"
            class="input"
            data-legacy-path
            placeholder="例如 E:\small model\TelaCanvas-optimized\.canvas-backups\xxx.json"
            value={path}
            onInput={(e) => setPath((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => e.key === 'Enter' && void doScan()}
          />
          <Btn kind="outline" icon="folder" data-legacy-pick onClick={() => void browse()}>
            浏览…
          </Btn>
          <Btn kind="primary" icon="refresh" data-legacy-scan disabled={!path.trim() || scanning} onClick={() => void doScan()}>
            {scanning ? '正在只读扫描…' : '扫描预览'}
          </Btn>
        </div>
        <div class="small muted legacy-hint">支持 TelaCanvas 导出的画布备份（kind: tela-canvas-backup）；也可以直接选 .canvas-backups 文件夹里的备份文件。</div>
      </div>

      {scanning && (
        <div class="empty legacy-loading" data-legacy-scanning>
          <Spinner size={16} /> 正在只读扫描备份…
        </div>
      )}
      {error && (
        <div class="callout danger small" role="alert" data-legacy-scan-error>
          {error}
        </div>
      )}

      {scan && (
        <>
          <ScanSummary scan={scan} />
          {scan.notes.length > 0 && (
            <div class="callout warn small" data-legacy-notes>
              {scan.notes.map((n, i) => (
                <div key={i}>{n}</div>
              ))}
            </div>
          )}

          <div class="legacy-section">
            <div class="legacy-section-head">
              <span class="shot-panel-label">可映射的镜头（{selectable.length}）</span>
              <span class="spacer" />
              {selectable.length > 0 && (
                <div class="row legacy-bulk">
                  <button type="button" class="link-btn" data-legacy-select-all onClick={() => toggleAll(true)}>
                    全选
                  </button>
                  <button type="button" class="link-btn" data-legacy-select-none onClick={() => toggleAll(false)}>
                    全不选
                  </button>
                </div>
              )}
            </div>
            {selectable.length === 0 ? (
              <div class="empty small">这份备份没有新的可映射镜头（可能都已经导入过）。</div>
            ) : (
              <div class="legacy-shot-list">
                {selectable.map((shot) => (
                  <ShotRow key={shot.id} shot={shot} checked={checked.has(shot.id)} disabled={importing} onToggle={(on) => toggle(shot.id, on)} />
                ))}
              </div>
            )}
          </div>

          {skipped.length > 0 && (
            <div class="legacy-section" data-legacy-skipped>
              <div class="legacy-section-head">
                <span class="shot-panel-label">不会重复导入（{skipped.length}）</span>
              </div>
              <div class="legacy-skipped-list">
                {skipped.map((shot) => (
                  <div key={shot.id} class="legacy-skipped-row small" data-legacy-skipped-item={shot.id}>
                    <span class="badge neutral">{shot.skipReason === 'already_imported' ? '已导入过' : shot.skipReason === 'duplicate' ? '重复' : '待认领'}</span>
                    <span class="ellipsis">
                      {shot.boardTitle} · {shot.shotNo != null ? `镜头 ${shot.shotNo}` : shot.title}
                    </span>
                    <span class="muted ellipsis">{shot.skipLabel ?? '无法确认，已放入待认领'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {pendingUnclaimed.length > 0 && (
            <div class="legacy-section" data-legacy-unclaimed-list>
              <div class="legacy-section-head">
                <span class="shot-panel-label">待认领（{pendingUnclaimed.length}）</span>
                <span class="small muted">无法确认的不会硬塞进镜头；导入后可在素材库待认领区查看</span>
              </div>
              <div class="legacy-unclaimed-list">
                {pendingUnclaimed.map((u) => (
                  <UnclaimedRow key={u.id} item={u} />
                ))}
              </div>
            </div>
          )}

          {scan.unclaimed.some((u) => u.status === 'imported') && (
            <div class="small muted" data-legacy-claimed-count>
              之前已认领 {scan.unclaimed.filter((u) => u.status === 'imported').length} 条（不会重复创建）。
            </div>
          )}

          <div class="row legacy-actions">
            <span class="small muted">
              {checkedCount > 0
                ? `将新建 ${checkedBoards} 场 · ${checkedCount} 个镜头；首帧/参考图直接引用原文件，片段复制为候选（不自动选用）`
                : '请至少勾选一个可映射镜头'}
            </span>
            <span class="spacer" />
            <Btn kind="ghost" data-legacy-cancel disabled={importing} onClick={close}>
              取消
            </Btn>
            <Btn
              kind="primary"
              icon="download"
              data-legacy-import
              disabled={checkedCount === 0 || importing}
              onClick={() => void submit()}
            >
              {importing ? '正在迁入…' : `导入所选 ${checkedCount} 镜（新建 ${checkedBoards} 场）`}
            </Btn>
          </div>
        </>
      )}
    </div>
  );
}
