// 「关于」section of the 自定义中心: version line, a five-step usage recap and the keyboard
// shortcut list. Pure display, nothing interactive beyond reading S.boot.
import { S } from '../../state/store';

export function AboutSection() {
  return (
    <div class="card">
      <div class="card-head">
        <h3>关于 剧本分镜台</h3>
      </div>
      <div class="card-body">
        <span class="small muted">版本 {S.boot.value?.version || '—'}</span>
        <div class="col small" style={{ lineHeight: 'var(--lh-body)' }}>
          <span>1. 在「画布」把场次卡片摆开，双击空白处可以直接加卡。</span>
          <span>2. 「剧本页」里用积木块写戏：动作、对白、转场，一行一件事。</span>
          <span>3. 「结构板 / 分镜表」把每场拆成 5 秒左右的镜头，填画面与声音。</span>
          <span>4. 「设定」里给人物和地点写死外形，AI 生成时才不会走样。</span>
          <span>5. 「创作台」让 AI 起草整段剧本或分镜，草稿先预览、再应用。</span>
        </div>
        <div class="col" style={{ gap: 6 }}>
          <span class="field-label">快捷键</span>
          <span class="kbd-row">
            <span class="kbd">Ctrl</span>+<span class="kbd">Z</span> / <span class="kbd">Ctrl</span>+<span class="kbd">Shift</span>+<span class="kbd">Z</span> 撤销 / 重做
          </span>
          <span class="kbd-row">
            <span class="kbd">Enter</span> 新积木
          </span>
          <span class="kbd-row">
            <span class="kbd">Tab</span> 换类型
          </span>
          <span class="kbd-row">
            <span class="kbd">Alt</span>+<span class="kbd">↑</span>
            <span class="kbd">↓</span> 移动积木
          </span>
          <span class="kbd-row">
            <span class="kbd">Delete</span> 移除选中卡片
          </span>
          <span class="kbd-row">双击空白处添加卡片</span>
          <span class="kbd-row">
            <span class="kbd">0</span> 适配画布
          </span>
        </div>
      </div>
    </div>
  );
}
