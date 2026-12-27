# 验证记录

环境：DSH Desktop `0.4.0-rc.1`，Windows，1280×822 测试窗口（客户端 `documentElement.clientWidth/Height`）。实际界面没有随仓库附带截图或录屏；以下为自动测试与开发时真实 DOM 测量。

## DSH 0.4 兼容性验证（v0.2.0）

- 升级后首次检查：DSH `0.4.0-rc.1`，插件 v0.1.0 被以 `incompatible-version` 拒绝，`requirements.engines.dsh = ^0.3.0-rc.5`，bundle 无 rows；实际运行版本由 `cordis_inspect` 的 `Runtime.getVersion` 确认。
- 查阅升级指南：采用 `docs/upgrade-guide/v0.4.0-alpha.1/cordis-associate-colon/guide.zh.md`，把 Client 的 `inject` 从 `'remote.account'` 改为 `'remote:account'`（保留 `ctx.remote.account.getBalance` 属性访问）；`engines.dsh` 改为 `^0.4.0-rc.1`，包版本升到 `0.2.0`。
- 其他指南判定不适用：`v0.4.0-alpha.2/transcript-width-variables`（本插件在输入区 dock，不使用 `--dsh-chat-content-width` / `--dsh-composer-card-max-width`）、`conversation-scroll-marks`（未设置滚动标记）、`v0.4.0-alpha.3/llm-type-map-declarations`（无 LLM map 条目），以及面向 agents/forge/workspace/search/input-trigger 的条目（本插件未使用）。旧 `v0.3.0-rc.4` 指南在旧运行版本 0.3.0-rc.5 之前，不适用。0.4.0-rc.1 没有单独的 `v0.4.0-rc.1` 指南目录，因此同时检查了新运行时源码/实时 DOM 的兼容面。
- **0.4 的额外变化（实测发现）**：升级后 Client 列表里的子代理行已存在（`subagentCatalog` 有子项），但该子代理会话的投影未预加载（`byId[childId].projectionValues` 无 `costMeter`，子代理汇总初始为 `0:0:0`）。已增加 `missingSubagentIds` + 对每个缺失后代调用一次 `ctx.sessions.refreshProjections(id)`；实测加载后 `hasCost:true`，`subSignature` 从 `0:0:0` 恢复为与原 0.3 一致的子代理汇总（155 次调用），再与当前会话自己的 costMeter 相加。刷新以 sessionId 为作用域、每个后代只请求一次，不轮询。
- 兼容面复核：`conversation.input.dock` 仍存在，standardProps 仍提供 `useProjection` / `useSessions` / `useDocumentPortal` / `sessionId`；`data-composer-seat`、`data-composer-card`、`data-conversation-content`、`data-content-phase`、`data-chat-running`、`data-chat-flow-kind`、`data-rightbar-col`、`data-sidebar-collapsed` 均仍由新版本输出；所有使用的 theme/type tokens 仍存在；`sessionProjections.register`、`wire.summary` 语义未变。`.composerSeat` 在 0.4 变成 `will-change: transform` 的 containing block，但插件 overlay 已通过 `useDocumentPortal` 挂到 document body，不受影响。
- 重新安装：`remove_bundle` + `install_bundle`（本地目录）后 `application: applied`、version `0.2.0`、warnings `[]`；实时 `cordis_inspect` 的 `conversation.input.dock` occupants 出现 `{ id:"cost-meter", order:15, active:true }`。
- 0.4 实时 DOM 回归：右侧模式 `card=[1139,692,132,100]`、`composer=[420,692,713,100]`、`running=[436,644,681,32]`；compact 所有文字 `scrollWidth==clientWidth`；余额读取成功；侧栏收起后 `strip=[420,658,713,28]` → settled `[228,658,713,28]`、`slot/seat` 正常占位、`running` 上移到 610，无重叠；完整结束态恢复右侧卡片。未捕获 error / unhandledrejection。

## 自动测试

当前共 **40 项**：`pricing` 11、`projection` 9、`client` 20。全部通过。

```text
node test/pricing.test.mjs      11 pass
node test/projection.test.mjs    9 pass
node test/client.test.mjs       20 pass
```

`client.test.mjs` 覆盖重点：

- 插件注册形状（order 15、依赖声明）、无轮询/刷新键/窗口 focus 余额读取；
- 性能守卫：无 View Transitions、无 `.panel`、无死代码；CSS 变量缓存写入、rAF 合并、分钟 `useMemo`、active-only 分钟时钟；
- 峰谷和节假日：Client 与 Host 逐点一致（十万+ 时刻），优化后的 `nextTransitionAt` 对 2026–2027 每天 10 个边界时刻（7,300+ 次）与 Host 参考实现相等；
- `subagentTotals`：多层后代累加、排除 fork/无关会话、空 catalog 的 O(1) 快速路径；
- 右卡/展开/横条的 CSS 结构：宽 132–156、右边距 8、单卡 264×160、命中桥、无二级 menu、无 chevron、无原生 `title`、统一 11.5/18 字阶、opacity-only 文本淡入、`.26s` 单段过渡；
- 布局选择：侧栏展开且右栏未占用、空隙 ≥146 → 右侧卡片；侧栏收起或右栏挤占 → 流内横条；右侧面板宽度 ≥120 才计入占用；
- 横条普通流：slot 在 strip 模式 `height:auto`、strip `position:relative` 并在 slot 内渲染；stage 只渲染右侧卡片；
- 可访问性：`aria-describedby` 完整详情、展开层可见的 `仅主会话`。

## 开发时 DOM 实测

这些数据用于校验布局数学与遮挡关系，测试环境为本机 Windows 上的 DSH 窗口；临时诊断代码与探针均已移除。

### 右侧卡片（侧栏展开、右栏关闭）

- 收起：`card=[1139,692,132,100]`，右缘 1271（窗口 1280，右边约 9px），`composer=[420,692,713,100]`，两者水平间距约 6px。
- 展开终态：`264×160`，右缘不动、底边到 `composer` 顶部上方约 6px；不覆盖输入框。
- 侧栏收起（或右栏占宽）时右侧卡片切换为流内横条。

### 流内全信息横条

- 位于 `conversation.input.dock` 的 slot 中：`slot` 约 [x=某列左缘, y=658, w=列宽, h=28]；横条宽度 = composer 宽度（713 或 661），与 composer 同宽并在 slot 内居中。
- 例子（侧栏收起）：`strip=[228,658,713,28]`、`composer=[228,692,713,100]`、`running=[244,610,681,32]`。横条在 RunningStatus 下方（下缘 642 → 横条上缘 658，间距 16px），在输入框上方（横条下缘 686 → composer 上缘 692，间距 6px）；`overlap=false`。
- 打开右侧面板后实测：`strip=[296,658,661,28]`、`composer=[296,692,661,100]`、`running=[312,610,629,32]`；五段 `clientWidth == scrollWidth`（79/79、112/112、207/207、121/121、121/121），661px 仍单行完整显示；`overlap=false`。
- 横条模式下输入框位置不变，聊天滚动区收缩；没有悬浮遮挡；原 portal 浮层方案已移除。
- 容器内容宽 <620px 时改为两列多行（CSS 规则，未在真实右栏场景触发）。

### 其他实测

- 无三角函数/无 chevron：`stage.querySelectorAll('svg').length === 0`；无原生 `title`：`stage.querySelectorAll('[title]').length === 0`。
- 子代理：含子代理的会话中，汇总值与各子代理 `costMeter` 列表明细相加一致（测试用假数据验证 exact totals；实时诊断中汇总非零且随子代理调用更新）。
- 右侧面板占宽约 137–299px 时，面板打开即从 right 切到 strip；关闭后恢复 right；侧栏收起后也切到 strip。
- 临时诊断期间未捕获 error / unhandledrejection / TimeoutError；无残留 debug 代码或路由。

## 已知限制与未验证项

- 没有随仓库附实际截图/录屏；不同主题、缩放、系统字号下视觉观感需安装后确认。
- 未通过 CUA 点击权限授权弹窗；基于移除整页 View Transition、每帧 React setState、Esc 焦点抢占、window focus 请求等高风险路径，以及诊断无 rejection。实际权限弹窗下的体感需要用户确认。
- 132px 最小右侧宽度下，常用金额按内容宽度预算可容纳（如标签 58 + gap 4 + 金额 47 ≈ 109 ≤ 112）；极端长金额可能省略。未在最新一轮逐个记录 132px 下每个 span 的 scrollWidth。
- 单段展开运动由 CSS 断言与开发时几何测量确认；终态不遮挡输入框，过渡中间帧可能短暂扫过输入框右上角（单段动画取舍）。
- 横条在切换为流内布局的一瞬间可能有一帧临时重叠，待布局 settled 后不重叠；实际观感需确认。
- 费用为估算，不是账单。不包含标题生成、摘要、网页搜索/抓取、文件解析、语音、工作流等旁路调用；本轮花费只计主会话；历史按当前内置牌价重算。
- 外部（external）子代理与未生成列表汇总的会话不计；首次加载可能短暂少计，随后自动补入。
- 当前未附开源许可证文件。
