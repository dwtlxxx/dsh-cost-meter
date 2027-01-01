window.__ModuleLoader__.load({
  id: '@local/dsh-cost-meter',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-cost-meter'
    const P = 'dshcm'
    const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000
    const CARD_MIN_WIDTH = 132
    const CARD_MAX_WIDTH = 156
    const CARD_GAP = 6
    const CARD_EDGE_MARGIN = 8
    const EMPTY_COMPOSER_HEIGHT = 100
    const EXPANDED_WIDTH = 264
    const EXPANDED_HEIGHT = 160
    // 与 lib/pricing.js 保持同一份规则；Client 不能 import Host 文件，测试逐点对比两边。
    const HOLIDAY_RANGES = [
      ['2026-01-01', '2026-01-03'], ['2026-02-15', '2026-02-23'], ['2026-04-04', '2026-04-06'],
      ['2026-05-01', '2026-05-05'], ['2026-06-19', '2026-06-21'], ['2026-09-25', '2026-09-27'],
      ['2026-10-01', '2026-10-07'], ['2027-01-01', '2027-01-03'], ['2027-02-05', '2027-02-13'],
      ['2027-04-03', '2027-04-05'], ['2027-05-01', '2027-05-05'], ['2027-06-09', '2027-06-09'],
      ['2027-09-15', '2027-09-15'], ['2027-10-01', '2027-10-07'],
    ]
    const HOLIDAYS = new Set()
    for (const [start, end] of HOLIDAY_RANGES) {
      for (let t = Date.parse(`${start}T00:00:00Z`), last = Date.parse(`${end}T00:00:00Z`); t <= last; t += 86400000) {
        HOLIDAYS.add(new Date(t).toISOString().slice(0, 10))
      }
    }
    const HOLIDAY_YEARS = [...new Set([...HOLIDAYS].map(date => Number(date.slice(0, 4))))]
    function beijingParts(atMs) {
      const d = new Date(atMs + BEIJING_OFFSET_MS)
      const year = d.getUTCFullYear()
      const month = d.getUTCMonth() + 1
      const day = d.getUTCDate()
      const hour = d.getUTCHours()
      const minute = d.getUTCMinutes()
      return { year, month, day, hour, minute, weekday: d.getUTCDay(), minutes: hour * 60 + minute, date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` }
    }
    function classifyBeijingTime(atMs) {
      const p = beijingParts(atMs)
      if (p.weekday === 0 || p.weekday === 6 || HOLIDAYS.has(p.date)) return 'offpeak'
      return (p.minutes >= 540 && p.minutes < 720) || (p.minutes >= 840 && p.minutes < 1080) ? 'peak' : 'offpeak'
    }
    function nextTransitionAt(atMs) {
      if (!Number.isFinite(atMs)) throw new TypeError('atMs must be a finite number')
      const phase = classifyBeijingTime(atMs)
      const p = beijingParts(atMs)
      const dayStart = Date.UTC(p.year, p.month - 1, p.day) - BEIJING_OFFSET_MS
      if (phase === 'peak') return dayStart + (p.minutes < 720 ? 12 : 18) * 3600000
      // Off-peak → next weekday window start (09:00 or 14:00 Beijing); skip weekends/holidays by day.
      for (let offset = 0; offset <= 40; offset += 1) {
        const start = dayStart + offset * 86400000
        for (const minutes of [540, 840]) {
          const candidate = start + minutes * 60000
          if (candidate > atMs && classifyBeijingTime(candidate) === 'peak') return candidate
        }
      }
      return null
    }
    function calendarCoversWindow(nowMs, nextMs) {
      return HOLIDAY_YEARS.includes(beijingParts(nowMs).year) && (nextMs === null || HOLIDAY_YEARS.includes(beijingParts(nextMs).year))
    }
    // 侧栏展开保留右侧紧凑形态；侧栏收起、或右侧面板占用/空隙不足时用流内完整横条（对话与输入框之间）。
    function chooseLayout(gutter, sidebarCollapsed) {
      const needed = CARD_MIN_WIDTH + CARD_GAP + CARD_EDGE_MARGIN
      if (sidebarCollapsed || gutter < needed) return { mode: 'strip', width: 0 }
      const width = Math.floor(gutter - CARD_GAP - CARD_EDGE_MARGIN)
      return { mode: 'right', width: Math.max(CARD_MIN_WIDTH, Math.min(CARD_MAX_WIDTH, width)) }
    }
    // 本对话 = 当前会话自己的调用 + 全部后代子代理会话（Session 汇总投影；缺失后代按需加载投影）。
    // DSH 的 sessions 快照按引用替换：缓存每个快照的子代理索引与每个根会话的汇总，
    // 让 totals/missing 两个选择器以及主栏/右栏面板共享同一次遍历。
    const SUBAGENT_SNAPSHOTS = new WeakMap()
    const EMPTY_SUBAGENT_SUMMARY = { totals: { costNano: 0, priced: 0, unpriced: 0 }, missing: [] }
    function subagentSummary(state, rootId) {
      if (!state || typeof state !== 'object' || !state.byId || !rootId) return EMPTY_SUBAGENT_SUMMARY
      // Fast path: the parent's catalog is already in the shared list snapshot. With no direct
      // subagent entries there can be no descendant spend, so avoid scanning every Session.
      const catalog = state.projectionsBySession?.[rootId]?.values?.subagentCatalog
      if (Array.isArray(catalog) && catalog.length === 0) return EMPTY_SUBAGENT_SUMMARY
      let entry = SUBAGENT_SNAPSHOTS.get(state)
      if (entry === undefined) {
        entry = { children: null, summaries: new Map() }
        SUBAGENT_SNAPSHOTS.set(state, entry)
      }
      const cached = entry.summaries.get(rootId)
      if (cached !== undefined) return cached
      if (entry.children === null) {
        const children = new Map()
        for (const summary of Object.values(state.byId)) {
          if (!summary || typeof summary.parentId !== 'string' || summary.origin !== 'subagent') continue
          const list = children.get(summary.parentId) || []
          list.push(summary.id)
          children.set(summary.parentId, list)
        }
        entry.children = children
      }
      const children = entry.children
      const totals = { costNano: 0, priced: 0, unpriced: 0 }
      const missing = []
      const seen = new Set()
      const stack = [...(children.get(rootId) || [])]
      while (stack.length > 0) {
        const id = stack.pop()
        if (seen.has(id)) continue
        seen.add(id)
        const view = state.byId[id]?.projectionValues?.costMeter ?? state.projectionsBySession?.[id]?.values?.costMeter
        if (view === undefined || view === null) missing.push(id)
        else {
          totals.costNano += view.conversationCostNano ?? 0
          totals.priced += view.pricedCalls ?? 0
          totals.unpriced += view.unpricedCalls ?? 0
        }
        for (const child of children.get(id) || []) stack.push(child)
      }
      const summary = { totals, missing }
      entry.summaries.set(rootId, summary)
      return summary
    }
    function subagentTotals(state, rootId) {
      return subagentSummary(state, rootId).totals
    }
    // DSH 0.4 no longer preloads child-session projections for a closed subagent catalog row.
    // Ask the Session controller to load only the still-missing descendants.
    function missingSubagentIds(state, rootId) {
      return subagentSummary(state, rootId).missing
    }
    const zh = {
      title: '费用与时段', balance: '余额', turn: '本轮花费', conversation: '本对话花费', rateTime: '峰谷时间',
      statePeak: '高峰', stateOffpeak: '空闲', peak: '高峰 原价', offpeak: '空闲 5 折',
      expand: '展开', collapse: '收起',
      compactAria: '余额 {balance}，本对话花费 {cost}，峰谷时间 {phase}，{action}详情',
      turnOnly: '仅主会话', detailsAria: '详情：余额 {balance}；本对话花费 {cost}，{subagents}；本轮花费 {turn}（{turnOnly}）；峰谷时间 {phase}，{remaining}。{rule}',
      balanceLoading: '读取中…', balanceUnavailable: '暂不可用', signedOut: '未登录',
      remaining: '剩余 {duration} 结束', remainingLabel: '剩余',
      endsIn: '{duration} 结束', subagentShort: '子代理 {amount}',
      subagentNote: '含子代理 {amount}',
      rule: '高峰：周一至周五（法定节假日除外）09:00–12:00、14:00–18:00；其余时段空闲 · 北京时间',
      calendarStale: '节假日历待更新', unpriced: '未定价', partial: '≥ {amount}',
      costPending: '—', costPendingHint: '费用投影尚未到达，请稍候', costPendingAria: '{label}，{message}',
      balanceBreakdown: '充值 {normal} · 赠金 {bonus}', balanceRowAria: '余额 {amount}（{breakdown}）',
      compactDaysHours: '{days}天{hours}时', compactHoursMinutes: '{hours}时{minutes}分', compactMinutes: '{minutes}分',
    }
    const en = {
      title: 'Cost & price period', balance: 'Balance', turn: 'This turn', conversation: 'Chat', rateTime: 'Period',
      statePeak: 'Peak', stateOffpeak: 'Off-peak', peak: 'Peak full rate', offpeak: 'Off-peak 50%',
      expand: 'expand', collapse: 'collapse',
      compactAria: 'Balance {balance}, chat cost {cost}, price period {phase}, {action} details',
      turnOnly: 'main session only', detailsAria: 'Details: balance {balance}; chat cost {cost}, {subagents}; this turn {turn} ({turnOnly}); price period {phase}, {remaining}. {rule}',
      balanceLoading: 'Loading…', balanceUnavailable: 'Unavailable', signedOut: 'Signed out',
      remaining: 'Ends in {duration}', remainingLabel: 'Left',
      endsIn: 'ends in {duration}', subagentShort: 'subagents {amount}',
      subagentNote: 'incl. subagents {amount}',
      rule: 'Peak: Mon–Fri except Chinese public holidays, 09:00–12:00 & 14:00–18:00; all other times off-peak · Beijing time',
      calendarStale: 'holiday calendar needs an update', unpriced: 'Unpriced', partial: '≥ {amount}',
      costPending: '—', costPendingHint: 'Waiting for the cost projection', costPendingAria: '{label}: {message}',
      balanceBreakdown: 'Top-up {normal} · Bonus {bonus}', balanceRowAria: 'Balance {amount} ({breakdown})',
      compactDaysHours: '{days}d{hours}h', compactHoursMinutes: '{hours}h{minutes}m', compactMinutes: '{minutes}m',
    }
    const CSS = `
.${P}-slot { box-sizing: border-box; align-self: stretch; width: auto; min-width: 0; height: 0; margin: 0 0 calc(0px - var(--dsh-composer-stack-gap, 6px)); padding: 0; pointer-events: none; }
.${P}-slot[data-mode='strip'] { height: auto; margin-bottom: 0; pointer-events: auto; }
.${P}-stage { position: fixed; inset: 0; z-index: 20; pointer-events: none; }
.${P}-card, .${P}-strip { box-sizing: border-box; --dsw-elevation-stroke-color: var(--dsw-alias-border-l2); background: var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-1)); border-radius: var(--dsw-radius-panel, var(--dsw-radius-lg, 16px)); box-shadow: var(--dsw-elevation-soft, 0 2px 10px rgba(0, 0, 0, .06)); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 11.5px; line-height: 18px; letter-spacing: 0; font-variant-numeric: tabular-nums; animation: ${P}-appear .24s cubic-bezier(.2, .8, .2, 1) both; }
.${P}-card { pointer-events: auto; position: absolute; right: var(--${P}-tile-right, 0px); bottom: var(--${P}-tile-bottom, 0px); display: block; width: var(--${P}-tile-width, 132px); height: ${EMPTY_COMPOSER_HEIGHT}px; margin: 0; padding: 0; overflow: visible; border: 0; border-radius: var(--dsw-radius-panel, var(--dsw-radius-lg, 16px)); appearance: none; text-align: left; cursor: pointer; transition: width .26s cubic-bezier(.2, .8, .2, 1), height .26s cubic-bezier(.2, .8, .2, 1), bottom .26s cubic-bezier(.2, .8, .2, 1); }
.${P}-card[data-expanded='true'] { width: ${EXPANDED_WIDTH}px; height: ${EXPANDED_HEIGHT}px; bottom: var(--${P}-strip-bottom, var(--${P}-tile-bottom, 0px)); }
.${P}-card[data-expanded='true']::after { content: ''; position: fixed; right: var(--${P}-tile-right, 0px); bottom: var(--${P}-tile-bottom, 0px); width: var(--${P}-tile-width, 132px); height: calc(var(--${P}-strip-bottom, 0px) - var(--${P}-tile-bottom, 0px)); pointer-events: auto; }
.${P}-card:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.${P}-layer { position: absolute; inset: 0; box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden; pointer-events: none; }
.${P}-compact { padding: 0 10px; display: grid; grid-template-rows: repeat(3, minmax(0, 1fr)); opacity: 1; visibility: visible; }
.${P}-expanded { padding: 9px 10px; justify-content: space-between; opacity: 0; visibility: hidden; transition: opacity .16s ease, visibility 0s linear .18s; }
.${P}-card[data-expanded='true'] .${P}-expanded { opacity: 1; visibility: visible; transition: opacity .18s ease .04s, visibility 0s; }
.${P}-card[data-expanded='true'] .${P}-compact { opacity: 0; visibility: hidden; transition: opacity .12s ease, visibility 0s linear .12s; }
.${P}-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-width: 0; }
.${P}-compact .${P}-row { gap: 4px; }
.${P}-compact > .${P}-row + .${P}-row { border-top: 1px solid var(--dsw-alias-border-l1); }
.${P}-expandedBlock { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.${P}-label { flex: none; margin: 0; color: var(--dsw-alias-label-secondary); font-size: inherit; line-height: inherit; font-weight: 400; white-space: nowrap; }
.${P}-labelNote { color: var(--dsw-alias-label-secondary); font-size: 11px; font-weight: 400; white-space: nowrap; }
.${P}-value { min-width: 0; overflow: hidden; color: var(--dsw-alias-label-primary); font-size: inherit; line-height: inherit; font-weight: 600; text-align: right; text-overflow: ellipsis; white-space: nowrap; }
.${P}-sub { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 14px; font-weight: 400; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.${P}-stateGroup { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
.${P}-state { display: inline-flex; align-items: center; gap: 5px; color: var(--dsw-alias-label-primary); font-size: inherit; line-height: inherit; font-weight: 600; white-space: nowrap; }
.${P}-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-label-secondary); transition: background-color .22s ease; }
[data-phase='peak'] > .${P}-dot { background: var(--dsw-alias-state-warn-primary); }
[data-phase='offpeak'] > .${P}-dot { background: var(--dsw-alias-state-success-primary); }
.${P}-next { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 14px; font-weight: 400; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.${P}-muted { color: var(--dsw-alias-label-secondary); font-weight: 500; }
.${P}-strip { pointer-events: auto; position: relative; width: var(--${P}-strip-width, 100%); max-width: 100%; margin: 0 auto; padding: 5px 10px; container-type: inline-size; }
.${P}-stripGrid { display: grid; grid-template-columns: minmax(0, .7fr) minmax(0, 1fr) minmax(0, 1.85fr) minmax(0, 1.08fr) minmax(0, 1.08fr); column-gap: 0; margin: 0; padding: 0; }
.${P}-stripItem { box-sizing: border-box; display: flex; flex-direction: row; align-items: center; gap: 4px; min-width: 0; margin: 0; padding: 0 6px; border-left: 1px solid var(--dsw-alias-border-l1); }
.${P}-stripItem:first-child { padding-left: 0; border-left: 0; }
.${P}-stripItem:last-child { padding-right: 0; }
.${P}-stripLabel { flex: 0 1 auto; min-width: 0; overflow: hidden; margin: 0; color: var(--dsw-alias-label-secondary); font-size: inherit; line-height: inherit; font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.${P}-stripValue { flex: 0 1 auto; min-width: 0; margin: 0; overflow: hidden; color: var(--dsw-alias-label-primary); font-weight: 600; font-variant-numeric: tabular-nums; text-align: left; text-overflow: ellipsis; white-space: nowrap; }
.${P}-stripNote { flex: 0 1 auto; min-width: 0; margin: 0; overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 14px; font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.${P}-stripTime { display: flex; align-items: center; gap: 5px; min-width: 0; margin: 0; overflow: hidden; }
.${P}-stripPhase { display: inline-flex; align-items: center; gap: 5px; color: var(--dsw-alias-label-primary); font-weight: 600; white-space: nowrap; }
.${P}-anim { display: inline; animation: ${P}-value-in .22s ease both; }
.${P}-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
@keyframes ${P}-value-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes ${P}-appear { from { opacity: 0; } to { opacity: 1; } }
@container (max-width: 620px) { .${P}-stripGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 4px; } .${P}-stripItem:nth-child(odd) { padding-left: 0; border-left: 0; } .${P}-stripItem:nth-child(even) { padding-right: 0; } .${P}-stripItem:nth-child(n+3) { padding-top: 4px; border-top: 1px solid var(--dsw-alias-border-l1); } .${P}-stripItem:nth-child(5) { grid-column: 1 / -1; padding-left: 0; border-left: 0; } }
@media (prefers-reduced-motion: reduce) { .${P}-card, .${P}-strip { animation: none; transition: none; } .${P}-layer, .${P}-dot { transition: none; } .${P}-anim { animation: none; } }
`
    function formatCost(nano) {
      if (!Number.isFinite(nano) || nano <= 0) return '¥0.0000'
      const amount = nano / 1e9
      if (amount < 0.0001) return '<¥0.0001'
      return `¥${amount.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`
    }
    function costText(nano, pricedCalls, unpricedCalls, t) {
      if (pricedCalls === 0 && unpricedCalls > 0) return t('unpriced')
      const amount = formatCost(nano)
      return unpricedCalls > 0 ? t('partial', { amount }) : amount
    }
    function formatDurationCompact(diffMs, t) {
      const m = Math.max(1, Math.ceil(diffMs / 60000))
      const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mi = m % 60
      if (d > 0) return t('compactDaysHours', { days: d, hours: h })
      if (h > 0) return t('compactHoursMinutes', { hours: h, minutes: mi })
      return t('compactMinutes', { minutes: mi })
    }
    function parseDecimalToMicros(value) {
      if (typeof value !== 'string') return null
      const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim())
      if (match === null) return null
      const fraction = (match[3] || '').padEnd(6, '0').slice(0, 6)
      const micros = Number(match[2]) * 1e6 + Number(fraction)
      if (!Number.isSafeInteger(micros)) return null
      return match[1] === '-' ? -micros : micros
    }
    function symbolFor(currency) { return currency === 'CNY' ? '¥' : currency === 'USD' ? '$' : `${currency} ` }
    function formatMicros(micros, currency) {
      const sym = symbolFor(currency)
      if (micros === 0) return `${sym}0.00`
      const abs = Math.abs(micros)
      if (abs < 10000) return micros < 0 ? `-${sym}0.01` : `<${sym}0.01`
      const hundredths = Math.floor(abs / 10000)
      return `${micros < 0 ? '-' : ''}${sym}${Math.floor(hundredths / 100).toLocaleString('en-US')}.${String(hundredths % 100).padStart(2, '0')}`
    }
    function formatBalance(value, t) {
      if (value?.status !== 'ready') return null
      const buckets = new Map()
      const add = (list, field) => {
        for (const wallet of Array.isArray(list) ? list : []) {
          const micros = parseDecimalToMicros(wallet?.balance)
          if (micros === null || typeof wallet.currency !== 'string') return false
          const row = buckets.get(wallet.currency) || { currency: wallet.currency, normal: 0, bonus: 0 }
          row[field] += micros
          if (!Number.isSafeInteger(row[field])) return false
          buckets.set(wallet.currency, row)
        }
        return true
      }
      if (!add(value.value, 'normal') || !add(value.bonusWallets, 'bonus')) return null
      const rows = [...buckets.values()].map(row => ({ ...row, total: row.normal + row.bonus }))
      const pick = key => rows.length === 0 ? formatMicros(0, 'CNY') : rows.map(row => formatMicros(row[key], row.currency)).join(' · ')
      return { text: pick('total'), breakdown: t('balanceBreakdown', { normal: pick('normal'), bonus: pick('bonus') }) }
    }
    function useMinuteClock(enabled) {
      const [now, setNow] = React.useState(() => Date.now())
      React.useEffect(() => {
        if (!enabled) return undefined
        let timer
        const refresh = () => setNow(Date.now())
        const schedule = () => { timer = setTimeout(() => { refresh(); schedule() }, 60000 - (Date.now() % 60000) + 40) }
        const onVisibility = () => { if (document.visibilityState === 'visible') refresh() }
        refresh()
        schedule()
        document.addEventListener('visibilitychange', onVisibility)
        return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility) }
      }, [enabled])
      return now
    }
    // 余额是账号级数据；主栏与右侧栏的多个 CostPanel 共享同一次请求与 30 秒成功结果。
    // 失败/未登录结果不缓存、共享 in-flight 在结算后立即释放，重试仍由各面板原有逻辑驱动。
    function createBalanceRequester(fetchBalance, now = () => Date.now(), ttlMs = 30000) {
      let cached = null
      let inFlight = null
      return () => {
        if (cached !== null && now() - cached.at < ttlMs) return Promise.resolve(cached.result)
        if (inFlight !== null) return inFlight
        const tracked = Promise.resolve().then(fetchBalance).then(result => {
          if (result?.ok === true && result.value?.status === 'ready') {
            cached = { at: now(), result }
          }
          return result
        })
        inFlight = tracked
        const release = () => { if (inFlight === tracked) inFlight = null }
        tracked.then(release, release)
        return tracked
      }
    }
    function makePanel(ctx, remote, readClientMetadata) {
      const requestBalance = createBalanceRequester(() => remote.account.getBalance(readClientMetadata()))
      return function CostPanel({ useProjection, t, sessionId, useDocumentPortal, useSessions }) {
        const projection = useProjection('costMeter')
        const active = projection?.active === true
        const now = useMinuteClock(active)
        const [balance, setBalance] = React.useState({ status: 'loading', data: null })
        const [mode, setMode] = React.useState(null)
        const [expanded, setExpanded] = React.useState(false)
        const descId = `${P}-details-${React.useId()}`
        const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : null
        const slotRef = React.useRef(null), stageRef = React.useRef(null), buttonRef = React.useRef(null)
        const modeRef = React.useRef(null), aliveRef = React.useRef(true)
        const requestRef = React.useRef(0), inFlightRef = React.useRef(false), lastLoadedAtRef = React.useRef(0)
        const retryTimerRef = React.useRef(null), retryAttemptedRef = React.useRef(false)
        const closeTimerRef = React.useRef(null)
        const subagentRequestsRef = React.useRef({ sessionId: null, ids: new Set() })
        const previousActiveRef = React.useRef(active)
        const subSignature = useSessions(state => {
          const totals = subagentTotals(state, sessionId)
          return `${totals.costNano}:${totals.priced}:${totals.unpriced}|${missingSubagentIds(state, sessionId).join(',')}`
        })
        const [subTotalsPart, missingSubagentSignature = ''] = String(subSignature || '0:0:0|').split('|')
        const subParts = subTotalsPart.split(':').map(Number)
        const subCostNano = subParts[0] || 0, subPriced = subParts[1] || 0, subUnpriced = subParts[2] || 0
        // 只直接写 CSS 变量，避免侧栏动画期间每帧 setState/re-render；也不使用整页 ViewTransition 快照。
        React.useEffect(() => {
          const slot = slotRef.current
          if (!slot) return undefined
          const lastVars = Object.create(null)
          const setVar = (key, el, name, value) => {
            if (lastVars[key] === value) return
            lastVars[key] = value
            el.style.setProperty(name, value)
          }
          const seatEl = slot.closest('[data-composer-seat]')
          const contentEl = slot.closest('[data-conversation-content]')
          const findComposer = () => seatEl?.querySelector('[data-composer-card]')
            ?? slot.parentElement?.querySelector('[data-composer-card]')
          const measure = () => {
            const stage = stageRef.current
            if (!stage) return
            const phaseAttr = contentEl?.getAttribute('data-content-phase')
            if (phaseAttr !== null && phaseAttr !== undefined && phaseAttr !== 'active') {
              modeRef.current = null
              setMode(previous => previous === null ? previous : null)
              return
            }
            const composer = findComposer()
            if (!composer) return
            const cr = composer.getBoundingClientRect()
            const sr = seatEl?.getBoundingClientRect()
            const vw = document.documentElement.clientWidth || window.innerWidth
            const vh = document.documentElement.clientHeight || window.innerHeight
            const rightbar = slot.ownerDocument.querySelector('[data-rightbar-col]')
            const br = rightbar?.getBoundingClientRect()
            const rightbarOpen = Boolean(br && br.width >= 120 && !rightbar.parentElement?.hasAttribute('data-rightbar-collapsed'))
            const rightLimit = rightbarOpen ? Math.min(vw, Math.max(0, br.left)) : vw
            const gutter = Math.max(0, rightLimit - cr.right)
            const sidebarCollapsed = slot.closest('[data-sidebar-collapsed]') !== null
            const next = chooseLayout(gutter, sidebarCollapsed)
            setVar('tileRight', stage, '--dshcm-tile-right', `${Math.max(0, Math.round(vw - cr.right - CARD_GAP - next.width))}px`)
            setVar('tileBottom', stage, '--dshcm-tile-bottom', `${Math.max(0, Math.round(vh - cr.bottom))}px`)
            setVar('tileWidth', stage, '--dshcm-tile-width', `${next.width}px`)
            setVar('stripWidth', stage, '--dshcm-strip-width', `${Math.round(cr.width)}px`)
            setVar('stripWidthSlot', slot, '--dshcm-strip-width', `${Math.round(cr.width)}px`)
            setVar('stripBottom', stage, '--dshcm-strip-bottom', `${Math.max(0, Math.round(vh - (sr?.top ?? cr.top) + CARD_GAP))}px`)
            if (modeRef.current !== next.mode) {
              modeRef.current = next.mode
              setMode(next.mode)
            }
          }
          let raf = 0
          const schedule = () => { if (raf !== 0) return; raf = requestAnimationFrame(() => { raf = 0; measure() }) }
          let observer = null, mutations = null
          if (typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(schedule)
            const composer = findComposer()
            if (composer) observer.observe(composer)
            if (seatEl) observer.observe(seatEl)
          }
          const rightbarEl = slot.ownerDocument.querySelector('[data-rightbar-col]')
          const frameEl = rightbarEl?.parentElement ?? null
          if ((contentEl || frameEl) && typeof MutationObserver === 'function') {
            mutations = new MutationObserver(schedule)
            if (contentEl) mutations.observe(contentEl, { attributes: true, attributeFilter: ['data-content-phase'] })
            if (frameEl) mutations.observe(frameEl, { attributes: true, attributeFilter: ['data-sidebar-collapsed', 'data-rightbar-collapsed', 'data-rightbar-fullscreen'] })
          }
          window.addEventListener('resize', schedule)
          schedule()
          return () => {
            if (raf !== 0) cancelAnimationFrame(raf)
            if (observer) observer.disconnect()
            if (mutations) mutations.disconnect()
            window.removeEventListener('resize', schedule)
          }
        }, [])
        // DSH 0.4 keeps closed subagent catalog rows without their projection stores loaded.
        // Request each missing descendant's projections once; the list store then supplies costMeter.
        React.useEffect(() => {
          if (!missingSubagentSignature) return
          const track = subagentRequestsRef.current
          if (track.sessionId !== sessionId) { track.sessionId = sessionId; track.ids = new Set() }
          const controller = ctx?.sessions
          if (!controller || typeof controller.refreshProjections !== 'function') return
          for (const id of missingSubagentSignature.split(',')) {
            if (!id || track.ids.has(id)) continue
            track.ids.add(id)
            try { Promise.resolve(controller.refreshProjections(id)).catch(() => {}) } catch { /* stay with the available total */ }
          }
        }, [missingSubagentSignature, sessionId])
        const loadBalance = React.useCallback(() => {
          if (!aliveRef.current || inFlightRef.current) return
          if (retryTimerRef.current !== null) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null }
          inFlightRef.current = true
          const seq = ++requestRef.current
          const markError = () => {
            lastLoadedAtRef.current = Date.now()
            setBalance({ status: 'error', data: null })
            if (!retryAttemptedRef.current && document.visibilityState !== 'hidden') {
              retryAttemptedRef.current = true
              retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null
                if (aliveRef.current && document.visibilityState !== 'hidden') loadBalance()
              }, 30000)
            }
          }
          setBalance(previous => previous.status === 'ready' ? previous : { status: 'loading', data: null })
          requestBalance().then(result => {
            if (seq !== requestRef.current || !aliveRef.current) return
            lastLoadedAtRef.current = Date.now()
            if (!result.ok || (result.value !== null && result.value.status !== 'ready')) { markError(); return }
            retryAttemptedRef.current = false
            if (result.value === null) setBalance({ status: 'signedOut', data: null })
            else setBalance({ status: 'ready', data: result.value })
          }).catch(() => { if (seq === requestRef.current && aliveRef.current) markError() }).finally(() => { if (seq === requestRef.current) inFlightRef.current = false })
        }, [])
        React.useEffect(() => {
          aliveRef.current = true
          inFlightRef.current = false
          lastLoadedAtRef.current = 0
          retryAttemptedRef.current = false
          setBalance({ status: 'loading', data: null })
          setExpanded(false)
          const maybeLoad = () => {
            if (document.visibilityState === 'hidden') return
            if (Date.now() - lastLoadedAtRef.current < 30000) return
            retryAttemptedRef.current = false
            loadBalance()
          }
          if (document.visibilityState !== 'hidden') loadBalance()
          document.addEventListener('visibilitychange', maybeLoad)
          return () => {
            aliveRef.current = false
            requestRef.current += 1
            inFlightRef.current = false
            retryAttemptedRef.current = false
            if (retryTimerRef.current !== null) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null }
            if (closeTimerRef.current !== null) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null }
            document.removeEventListener('visibilitychange', maybeLoad)
          }
        }, [sessionId, loadBalance])
        React.useEffect(() => {
          const wasActive = previousActiveRef.current
          previousActiveRef.current = active
          if (!wasActive || active) return undefined
          const timer = setTimeout(() => { retryAttemptedRef.current = false; loadBalance() }, 1200)
          return () => clearTimeout(timer)
        }, [active, loadBalance])
        const clearCloseTimer = () => { if (closeTimerRef.current !== null) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null } }
        React.useEffect(() => {
          if (mode !== 'right') {
            clearCloseTimer()
            if (expanded) setExpanded(false)
          }
        }, [mode, expanded])
        React.useEffect(() => {
          if (!expanded) return undefined
          const onPointerDown = event => { if (!stageRef.current?.contains(event.target)) setExpanded(false) }
          const onKeyDown = event => {
            if (event.key !== 'Escape' || !stageRef.current?.contains(document.activeElement)) return
            setExpanded(false)
            buttonRef.current?.focus()
          }
          document.addEventListener('pointerdown', onPointerDown, true)
          document.addEventListener('keydown', onKeyDown)
          return () => { document.removeEventListener('pointerdown', onPointerDown, true); document.removeEventListener('keydown', onKeyDown) }
        }, [expanded])
        const openDetails = () => {
          clearCloseTimer()
          if (!expanded && Date.now() - lastLoadedAtRef.current > 30000) { retryAttemptedRef.current = false; loadBalance() }
          setExpanded(true)
        }
        const scheduleClose = () => {
          clearCloseTimer()
          closeTimerRef.current = setTimeout(() => { closeTimerRef.current = null; if (aliveRef.current) setExpanded(false) }, 160)
        }
        const onHoverEnter = event => { if (event.pointerType === 'mouse') openDetails() }
        const onHoverLeave = event => { if (event.pointerType === 'mouse') scheduleClose() }
        const onClick = () => {
          if (expanded) { clearCloseTimer(); setExpanded(false) } else openDetails()
        }
        const phase = classifyBeijingTime(now)
        const isPeak = phase === 'peak'
        const minuteStamp = Math.floor(now / 60000)
        const nextAt = React.useMemo(() => nextTransitionAt(minuteStamp * 60000), [minuteStamp])
        const rule = calendarCoversWindow(now, nextAt) ? t('rule') : `${t('rule')} · ${t('calendarStale')}`
        const remainingText = nextAt === null ? '' : t('remaining', { duration: formatDurationCompact(nextAt - now, t) })
        const phaseFull = t(isPeak ? 'peak' : 'offpeak')
        const phaseShort = t(isPeak ? 'statePeak' : 'stateOffpeak')
        const costReady = projection !== undefined
        const ownTotalNano = projection?.conversationCostNano ?? 0
        const ownPriced = projection?.pricedCalls ?? 0
        const ownUnpriced = projection?.unpricedCalls ?? 0
        const totalCostNano = ownTotalNano + subCostNano
        const totalPriced = ownPriced + subPriced
        const totalUnpriced = ownUnpriced + subUnpriced
        const totalValue = costReady ? costText(totalCostNano, totalPriced, totalUnpriced, t) : t('costPending')
        const turnValue = costReady ? costText(projection.turnCostNano, projection.turnPricedCalls, projection.turnUnpricedCalls, t) : t('costPending')
        const subagentNote = t('subagentNote', { amount: costText(subCostNano, subPriced, subUnpriced, t) })
        const subagentShortNote = t('subagentShort', { amount: costText(subCostNano, subPriced, subUnpriced, t) })
        const endsInText = nextAt === null ? '' : t('endsIn', { duration: formatDurationCompact(nextAt - now, t) })
        const balanceView = formatBalance(balance.data, t)
        let balanceText = t('balanceLoading'), balanceAria, balanceMuted = true
        if (balance.status === 'ready') {
          if (balanceView === null) balanceText = t('balanceUnavailable')
          else { balanceText = balanceView.text; balanceAria = t('balanceRowAria', { amount: balanceView.text, breakdown: balanceView.breakdown }); balanceMuted = false }
        } else if (balance.status === 'signedOut') balanceText = t('signedOut')
        else if (balance.status === 'error') balanceText = t('balanceUnavailable')
        const pendingAria = label => t('costPendingAria', { label, message: t('costPendingHint') })
        const compactAria = t('compactAria', { balance: balanceText, cost: totalValue, phase: phaseShort, action: t(expanded ? 'collapse' : 'expand') })
        const detailsAria = t('detailsAria', { balance: balanceText, cost: totalValue, subagents: subagentNote, turn: turnValue, turnOnly: t('turnOnly'), phase: phaseFull, remaining: remainingText, rule })
        const stateGroup = (full) => h('span', { className: `${P}-stateGroup` },
          h('span', { className: `${P}-state`, 'data-phase': phase }, h('span', { className: `${P}-dot`, 'aria-hidden': true }), h('span', { key: full ? phaseFull : phaseShort, className: `${P}-anim` }, full ? phaseFull : phaseShort)))
        const balanceValue = (extra = '') => h('span', { key: `b:${balanceText}`, className: `${P}-value${balanceMuted ? ` ${P}-muted` : ''} ${P}-anim${extra}`, 'aria-label': balanceAria, 'aria-live': 'polite' }, balanceText)
        const compact = h('span', { className: `${P}-layer ${P}-compact`, 'aria-hidden': expanded },
          h('span', { className: `${P}-row` }, h('span', { className: `${P}-label` }, t('balance')), balanceValue()),
          h('span', { className: `${P}-row` }, h('span', { className: `${P}-label` }, t('conversation')),
            h('span', { key: `c:${totalValue}`, className: `${P}-value${costReady ? '' : ` ${P}-muted`} ${P}-anim`, 'aria-label': costReady ? undefined : pendingAria(t('conversation')) }, totalValue)),
          h('span', { className: `${P}-row` }, h('span', { className: `${P}-label` }, t('rateTime')), stateGroup(false)))
        const detailed = h('span', { className: `${P}-layer ${P}-expanded`, 'aria-hidden': !expanded },
          h('span', { className: `${P}-row` }, h('span', { className: `${P}-label` }, t('balance')), balanceValue()),
          h('span', { className: `${P}-expandedBlock` },
            h('span', { className: `${P}-row` }, h('span', { className: `${P}-label` }, t('conversation')),
              h('span', { key: `c:${totalValue}`, className: `${P}-value${costReady ? '' : ` ${P}-muted`} ${P}-anim`, 'aria-label': costReady ? undefined : pendingAria(t('conversation')) }, totalValue)),
            h('span', { key: `s:${subagentNote}`, className: `${P}-sub ${P}-anim` }, subagentNote)),
          h('span', { className: `${P}-row` }, h('span', { className: `${P}-label` }, t('turn'), h('span', { className: `${P}-labelNote` }, ` ${t('turnOnly')}`)),
            h('span', { key: `t:${turnValue}`, className: `${P}-value${costReady ? '' : ` ${P}-muted`} ${P}-anim`, 'aria-label': costReady ? undefined : pendingAria(t('turn')) }, turnValue)),
          h('span', { className: `${P}-expandedBlock` },
            h('span', { className: `${P}-row` }, h('span', { className: `${P}-label` }, t('rateTime')), stateGroup(true)),
            h('span', { key: `r:${remainingText}`, className: `${P}-next ${P}-anim` }, remainingText)))
        const strip = h('div', { className: `${P}-strip`, role: 'region', 'aria-label': t('title') },
          h('dl', { className: `${P}-stripGrid` },
            h('div', { className: `${P}-stripItem` }, h('dt', { className: `${P}-stripLabel` }, t('balance')),
              h('dd', { key: balanceText, className: `${P}-stripValue${balanceMuted ? ` ${P}-muted` : ''} ${P}-anim`, 'aria-label': balanceAria }, balanceText)),
            h('div', { className: `${P}-stripItem` }, h('dt', { className: `${P}-stripLabel` }, t('turn')),
              h('dd', { key: `t:${turnValue}`, className: `${P}-stripValue${costReady ? '' : ` ${P}-muted`} ${P}-anim`, 'aria-label': costReady ? undefined : pendingAria(t('turn')) }, turnValue)),
            h('div', { className: `${P}-stripItem` }, h('dt', { className: `${P}-stripLabel` }, t('conversation')),
              h('dd', { key: `c:${totalValue}`, className: `${P}-stripValue${costReady ? '' : ` ${P}-muted`} ${P}-anim`, 'aria-label': costReady ? undefined : pendingAria(t('conversation')) }, totalValue),
              h('span', { key: `s:${subagentShortNote}`, className: `${P}-stripNote ${P}-anim` }, subagentShortNote)),
            h('div', { className: `${P}-stripItem` }, h('dt', { className: `${P}-stripLabel` }, t('rateTime')), h('dd', { className: `${P}-stripTime` },
              h('span', { className: `${P}-stripPhase`, 'data-phase': phase }, h('span', { className: `${P}-dot`, 'aria-hidden': true }), h('span', { key: phaseFull, className: `${P}-anim` }, phaseFull)))),
            h('div', { className: `${P}-stripItem` }, h('dt', { className: `${P}-stripLabel` }, t('remainingLabel')),
              h('dd', { key: `r:${endsInText}`, className: `${P}-stripValue ${P}-anim` }, endsInText))))
        const stage = h('div', { ref: stageRef, className: `${P}-stage` },
          mode === 'right' ? h(React.Fragment, null, h('button', {
            ref: buttonRef, type: 'button', className: `${P}-card`, 'data-expanded': expanded ? 'true' : 'false', 'aria-expanded': expanded,
            'aria-label': compactAria, 'aria-describedby': descId, onClick,
            onPointerEnter: onHoverEnter, onPointerLeave: onHoverLeave,
          }, compact, detailed), h('span', { id: descId, className: `${P}-sr` }, detailsAria)) : null)
        return h(React.Fragment, null,
          h('style', { key: 'style' }, CSS),
          h('div', { key: 'slot', ref: slotRef, className: `${P}-slot`, 'data-mode': mode ?? 'pending', 'data-dsh-cost-meter': '' },
            mode === 'strip' ? strip : null),
          Portal ? h(Portal, { key: 'portal' }, stage) : null)
      }
    }
    const plugin = {
      inject: ['slots', 'locale', 'remote', 'remote:account', 'sessions'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'cost-meter: dictionaries')
        const readClientMetadata = () => {
          let locale = 'zh-CN'
          try { locale = ctx.locale.getSnapshot().active } catch (_) { /* fallback */ }
          try {
            const accountUi = ctx.get('accountUi')
            if (accountUi && typeof accountUi.clientMetadata === 'function') return accountUi.clientMetadata(locale)
          } catch (_) { /* fallback */ }
          return { version: '0.4.0-rc.1', locale, timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60 }
        }
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ name: 'conversation.input.dock', id: 'cost-meter', order: 15, locale: NS }, makePanel(ctx, ctx.remote, readClientMetadata)))
      },
    }
    Object.defineProperty(plugin, '__test', {
      value: {
        NS, P, CSS, zh, en, HOLIDAYS, HOLIDAY_YEARS, classifyBeijingTime, nextTransitionAt, beijingParts, calendarCoversWindow,
        chooseLayout, subagentTotals, missingSubagentIds, createBalanceRequester, formatCost, costText, formatDurationCompact, formatBalance, parseDecimalToMicros, formatMicros,
        geometry: { CARD_MIN_WIDTH, CARD_MAX_WIDTH, CARD_GAP, CARD_EDGE_MARGIN, EMPTY_COMPOSER_HEIGHT, EXPANDED_WIDTH, EXPANDED_HEIGHT },
      },
    })
    return plugin
  },
})
