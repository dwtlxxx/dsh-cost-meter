# 费用与时段

一个 DeepSeek Harness（DSH）桌面端插件：在对话输入框旁显示 **余额**、**本对话花费（含子代理）** 与 **当前峰谷价时段**，帮助判断这一轮对话的成本。

> 非 DeepSeek 官方插件。费用按公开 CNY 牌价与本地会话日志估算，**不是账单**，实际扣费以 DeepSeek 平台为准。

## 功能

- **右侧紧凑卡片**：默认三行——`余额`、`本对话花费`、`峰谷时间`；鼠标移入后同一张卡片向左上方扩展为完整详情，显示本轮花费、子代理金额、折扣与剩余切换时间。
- **含子代理的本对话花费**：汇总当前会话及全部后代子代理会话的用量；本轮花费只计主会话，并在展开层和读屏说明中标注 `仅主会话`。
- **流内全信息横条**：侧栏收起、打开右侧面板或右侧空间不足时，输入框上方会出现一条位于对话内容与输入框之间的 28px 横条，显示全部信息（余额 / 本轮 / 本对话 + 子代理 / 峰谷 / 剩余），不遮挡聊天内容或“深度求索中”。
- **峰谷计价**：按请求发起时刻的北京时间判定；周一至周五（法定节假日除外）09:00–12:00、14:00–18:00 为高峰，其余时间空闲（半价）。内置 2026、2027 年中国法定节假日。
- **余额懒加载**：只通过 DSH 既有账号 `getBalance` 接口读取；无手动刷新、无固定轮询，失败只做一次延迟重试。
- **轻量、无侵入**：不调用模型、不追加会话事件、不保存凭据；不使用整页 View Transitions；侧栏/右栏布局变化只更新 CSS 变量，不逐帧重渲染 React。

## 交互速览

| 场景 | 触发的形态 | 说明 |
|---|---|---|
| 左侧栏展开、右侧面板关闭、右侧空隙 ≥146px | 右侧紧凑卡片 | 宽 132–156px、高 100px，右边保留约 8–9px；默认三行，无三角图标、无原生 `title` 提示 |
| 鼠标移入右侧卡片（或点击 / 键盘 / 触屏） | 同一张卡片展开为 264×160 | 右缘不动，底边抬到输入框上方安全线；左上方扩展，不是二级菜单 |
| 左侧栏收起 | 流内全信息横条 | 28px 高；位于对话滚动区下方、输入框上方；五段全部信息 |
| 打开右侧面板（右栏占宽）或窗口变窄 | 流内全信息横条 | 同上；右侧面板关闭且侧栏展开时回到右侧卡片 |

- 鼠标离开卡片约 160ms 后收起；点击卡片可切换展开/收起；`Esc` 仅在焦点位于卡片内时生效；点击外部收起。
- 右侧卡片展开时按 `右缘固定、底边抬到输入框上方 6px` 做单段 260ms 运动；overlay 命中桥保持悬停连续，且不遮挡发送/模型控件。
- 全部主文字统一 `11.5px / 18px`、等宽数字；辅助说明 `11px / 14px`；动态数值只做透明度淡入；遵循 `prefers-reduced-motion`。

## 安装

要求 DSH Desktop **0.4.0-rc.1** 或兼容的 0.4.x（`engines.dsh: ^0.4.0-rc.1`，在 Windows 上验证）。

> **升级说明**：本版本（v0.2.0）适配 DSH 0.4（`remote:account` 关联服务键、`engines.dsh` 更新）；DSH 0.3.x 请使用 v0.1.0。安装 v0.2.0 后如仍显示旧版本，请在插件管理里重新加载/启用或用最新 `main` 重新安装本地 bundle。

```powershell
git clone https://github.com/dwtlxxx/dsh-cost-meter.git
```

然后在 DSH 桌面端的 **插件管理** 中使用「安装本地 bundle」，选择克隆下来的仓库根目录（包含 `package.json` 的目录），确认「费用与时段」已启用。也可以在 DSH 会话里让 agent 用 `plugin_manager` 的 `install_bundle`，`target` 指向这个目录。

安装/启用后切回一个进行中的对话页即可看到卡片。更新时 `git pull` 后在插件管理里重新加载/启用插件或重启 DSH。

## 数据与估算

- **余额**：读取 DSH 已有账号服务 `ctx.remote.account.getBalance`；将充值钱包与 `bonusWallets`（赠金）按币种相加。只读现有接口，不接触或保存凭据；未登录显示“未登录”。
- **余额拆分**（充值/赠金）通过余额值的 `aria-label` 与屏外完整说明提供给读屏，不使用会弹出 Windows 提示框的原生 `title`。
- **花费**：Host 注册同步的 `costMeter` 会话投影，从 `assistant/attempt` / `assistant/message` 的提供方 `usage` 累计费用；不追加事件、不调用模型。Client 通过 `useProjection('costMeter')` 读取本会话，并用 `useSessions` 合并子代理会话的 `costMeter` 汇总（多层、排除 fork 与无关会话）。DSH 0.4 中未打开的子代理会话不会预加载投影，插件会检测缺少 `costMeter` 的后代，并对每个后代调用一次 `ctx.sessions.refreshProjections(id)`，加载完成后自动计入（不轮询）。
- **官方直连 CNY 牌价（2026-12-26 快照，元/百万 tokens）**：

| 模型 | 时段 | 输入（缓存命中） | 输入（缓存未命中） | 输出 |
|---|---|---:|---:|---:|
| `deepseek-flash` | 空闲 / 高峰 | 0.02 / 0.04 | 1 / 2 | 4 / 8 |
| `deepseek-v4-pro` | 空闲 / 高峰 | 0.15 / 0.30 | 4.5 / 9 | 13.5 / 27 |

- 每次请求按**发起时刻**计费；空闲价是高峰价的 50%。缓存写入按未命中输入价；`reasoningTokens` 不重复计。
- 仅对官方直连路由 `deepseek-account`、`deepseek-official` 下已内置的模型 id（`deepseek-flash`、`deepseek-v4-pro`、`deepseek-v4-flash`、`deepseek-v4-flash-vision-exp`）计价；第三方中转与未知模型只累计“未定价”次数，不猜价。
- **估算不含**：标题生成、摘要、网页搜索/抓取、文件解析、语音、工作流等旁路调用；历史会话按当前内置牌价重算，不代表历史账单。
- 官方调价或公布新一年节假日时，请同步更新 `lib/pricing.js` 与 `client.js` 中的同名规则；测试会逐点校验两边一致。

## 数据刷新与性能

- 余额只在对话挂载、Turn 结束约 1.2s、页面重新可见且距上次 >30s、展开且距上次 >30s 时读取；主栏/右栏多个面板共享同一请求与 30 秒成功缓存（失败/未登录不缓存）；后台标签页不请求；无轮询。
- 月度/分钟切换只在 `active` 对话运行分钟时钟；`nextTransitionAt` 按北京时间日界直接计算下一个 09:00 / 14:00 候选，并用分钟 `useMemo` 缓存。
- 布局测量经 rAF 合并，位置/宽度直接写 CSS 变量并缓存未变化的写入；只有右侧 ↔ 上方模式变化才 setState。
- 无 ViewTransition 整页快照、无每帧 React 布局状态、无 `window focus` 请求、无全局 Esc 焦点抢占；卸载清理所有 observer、rAF、监听与定时器。

## 测试

无需安装依赖；使用 Node.js（已在 DSH 附带 Node 24 上运行）：

```powershell
node test/pricing.test.mjs
node test/projection.test.mjs
node test/client.test.mjs
```

共 **41 项**（pricing 11、projection 9、client 21），覆盖：

- 峰谷时段、2026–2027 法定节假日、下一次切换（7,300+ 边界时刻对比 Host 参考实现）、CNY 牌价；
- 会话费用投影、Turn 累计/重置、重试与未定价；
- 布局选择与右侧面板感知、流内横条与 `深度求索中` 不重叠的 DOM 结构、单卡展开/命中桥/点击与键盘、无三角/无 `title`、统一字阶、单段运动、子代理汇总及缺失子代理投影的按需加载、子代理快照缓存、余额请求 single-flight、a11y、余额多钱包。

更详细的环境、DOM 实测数据与未验证项见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

## 项目结构

```text
dsh-cost-meter/
├─ index.js                 Host：注册 costMeter 会话投影
├─ client.js                Client：右侧卡片、流内横条、子代理汇总、布局与动画
├─ lib/pricing.js           CNY 牌价、北京时间峰谷、节假日、金额计算
├─ lib/projection.js        会话费用投影（纯同步折叠）
├─ locale/zh.json, en.json  插件标题与描述
├─ icon.svg                 账本 + 时钟图标
├─ test/*.test.mjs          41 项测试
├─ docs/VERIFICATION.md     验证记录与已知限制
└─ README.md
```

## 已知限制

- 费用为估算，平台实际账单为准；旁路调用与未定价路由不计/只计数。
- 外部（external）子代理会话、尚未生成列表汇总的子代理可能短暂少计，列表更新后自动补入。
- 界面通过真实 DOM 测量与自动测试验证；未附带截图或录屏，像素观感与动画体感请在安装后确认。
- 未附带开源许可证文件；如需以 MIT / Apache-2.0 等方式开源，请先添加 `LICENSE`。

## 来源

- [DeepSeek 模型 & 价格（官方中文，2026-12-26 读取）](https://api-docs.deepseek.com/zh-cn/quick_start/pricing.md)
- [国务院办公厅关于 2026 年部分节假日安排的通知](https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm)
- [国务院办公厅关于 2027 年部分节假日安排的通知](https://www.gov.cn/gongbao/2026/issue_13106/202611/content_7086651.html)
