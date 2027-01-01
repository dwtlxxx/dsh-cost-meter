import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  HOLIDAYS as HOST_HOLIDAYS, HOLIDAY_YEARS as HOST_HOLIDAY_YEARS,
  classifyBeijingTime as hostPhase, nextTransitionAt as hostNext,
} from '../lib/pricing.js'

let definition
globalThis.window = { __ModuleLoader__: { load(value) { definition = value } } }
await import(pathToFileURL(new URL('../client.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')).href)
assert.ok(definition, 'client module registered itself with the loader')
const plugin = definition.factory(() => ({ createElement() { return null } }))
const x = plugin.__test
const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const compactBlock = source.slice(source.indexOf('const compact = h('), source.indexOf('const detailed = h('))
const detailedBlock = source.slice(source.indexOf('const detailed = h('), source.indexOf('const strip = h('))

function translate(dictionary) {
  return (key, params = {}) => {
    const template = dictionary[key]
    if (typeof template !== 'string') throw new Error(`missing locale key ${key}`)
    return template.replace(/\{(\w+)\}/g, (_whole, name) => String(params[name]))
  }
}
const tZh = translate(x.zh)
const tEn = translate(x.en)

test('client registers with access to session summaries and no polling refresh', () => {
  assert.equal(definition.id, '@local/dsh-cost-meter')
  assert.equal(x.NS, 'dsh-cost-meter')
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'remote', 'remote:account', 'sessions'])
  const manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(manifest.version, '0.2.0')
  assert.equal(manifest.engines.dsh, '^0.4.0-rc.1')
  assert.equal(source.includes('setInterval'), false)
  assert.equal(source.includes("addEventListener('focus'"), false)
  assert.equal('refresh' in x.zh, false)
  assert.equal('estimate' in x.zh, false)
})

test('registration sits at order 15 and the slot remains zero-height for layout stability', () => {
  let registration
  const ctx = {
    effect(callback) { callback() },
    locale: { register() { return () => {} }, getSnapshot() { return { active: 'zh-CN' } } },
    slots: {
      inject(name, callback) { assert.equal(name, 'conversation.input.dock'); callback() },
      register(options, component) { registration = { options, component }; return () => {} },
    },
    get() { return undefined },
    remote: { account: { async getBalance() { return { ok: true, value: null } } } },
  }
  plugin.apply(ctx)
  assert.equal(registration.options.name, 'conversation.input.dock')
  assert.equal(registration.options.id, 'cost-meter')
  assert.equal(registration.options.order, 15)
  assert.equal(registration.options.locale, 'dsh-cost-meter')
  assert.match(x.CSS, /\.dshcm-slot \{[^}]*height: 0;[^}]*margin: 0 0 calc\(0px - var\(--dsh-composer-stack-gap, 6px\)\)/)
  assert.match(x.CSS, /\.dshcm-stage \{ position: fixed; inset: 0; z-index: 20; pointer-events: none; \}/)
  assert.match(source, /setVar\('tileRight', stage, '--dshcm-tile-right'/)
  assert.match(source, /setVar\('stripBottom', stage, '--dshcm-strip-bottom'/)
})

test('performance guard: no View Transition snapshot, no secondary panel, CSS variables instead of per-frame React state', () => {
  assert.equal(source.includes('startViewTransition'), false)
  assert.equal(source.includes('view-transition'), false)
  assert.equal(x.CSS.includes('dshcm-panel'), false)
  assert.equal(source.includes('setPanel'), false)
  assert.equal(source.includes('JSON.stringify(previous)'), false)
  assert.match(source, /raf = requestAnimationFrame\(\(\) => \{ raf = 0; measure\(\) \}\)/)
  assert.match(source, /ResizeObserver\(schedule\)/)
  assert.match(source, /const nextAt = React\.useMemo\(\(\) => nextTransitionAt\(minuteStamp \* 60000\), \[minuteStamp\]\)/)
  assert.match(source, /const lastVars = Object\.create\(null\)/)
  assert.match(source, /if \(lastVars\[key\] === value\) return/)
  assert.match(source, /const now = useMinuteClock\(active\)/)
  assert.match(source, /controller\.refreshProjections\(id\)/)
  assert.match(source, /missingSubagentIds\(state, sessionId\)/)
  assert.equal((source.match(/useSessions\(state =>/g) || []).length, 1)
  assert.match(source, /createBalanceRequester/)
  assert.equal(/formatDuration\b|formatAt\b|costTitle\b|balanceHint\b|balanceNote\b/.test(source), false)
})

test('single card uses the composer surface tokens, fixed empty height and bottom-right CSS variables', () => {
  assert.match(x.CSS, /\.dshcm-card, \.dshcm-strip \{[^}]*--dsw-elevation-stroke-color: var\(--dsw-alias-border-l2\);[^}]*background: var\(--dsw-specific-input-major/)
  assert.match(x.CSS, /border-radius: var\(--dsw-radius-panel/)
  assert.match(x.CSS, /box-shadow: var\(--dsw-elevation-soft/)
  assert.match(x.CSS, /\.dshcm-card \{[^}]*right: var\(--dshcm-tile-right, 0px\); bottom: var\(--dshcm-tile-bottom, 0px\);[^}]*width: var\(--dshcm-tile-width, 132px\); height: 100px;/)
  assert.match(source, /vw - cr\.right - CARD_GAP - next\.width/)
  assert.match(source, /vh - cr\.bottom/)
})

test('hover expands the same card up and left (264×160) instead of opening a second menu', () => {
  assert.match(x.CSS, /\.dshcm-card\[data-expanded='true'\] \{ width: 264px; height: 160px; bottom: var\(--dshcm-strip-bottom, var\(--dshcm-tile-bottom, 0px\)\); \}/)
  assert.match(x.CSS, /transition: width \.26s cubic-bezier\(\.2, \.8, \.2, 1\), height \.26s cubic-bezier\(\.2, \.8, \.2, 1\), bottom \.26s cubic-bezier\(\.2, \.8, \.2, 1\);/)
  assert.equal(/transition:[^;}]*\.08s/.test(x.CSS), false, 'right-card growth must be one uninterrupted motion, with no staged .08s kick')
  assert.match(x.CSS, /\.dshcm-card\[data-expanded='true'\]::after \{[^}]*position: fixed;[^}]*right: var\(--dshcm-tile-right, 0px\); bottom: var\(--dshcm-tile-bottom, 0px\);[^}]*height: calc\(var\(--dshcm-strip-bottom, 0px\) - var\(--dshcm-tile-bottom, 0px\)\);[^}]*pointer-events: auto;/)
  assert.match(source, /setVar\('stripBottom', stage, '--dshcm-strip-bottom',/)
  assert.match(x.CSS, /\.dshcm-layer \{ position: absolute; inset: 0;/)
  assert.match(x.CSS, /\.dshcm-card\[data-expanded='true'\] \.dshcm-expanded \{ opacity: 1; visibility: visible;/)
  assert.match(x.CSS, /\.dshcm-card\[data-expanded='true'\] \.dshcm-compact \{ opacity: 0; visibility: hidden;/)
  assert.equal(x.CSS.includes('chevron'), false)
  assert.equal(source.includes('ChevronIcon'), false)
  assert.equal(source.includes('dshcm-panel'), false)
  assert.match(source, /'aria-expanded': expanded/)
  assert.match(source, /onPointerEnter: onHoverEnter/)
  assert.match(source, /onPointerLeave: onHoverLeave/)
  assert.match(source, /event\.pointerType === 'mouse'/)
  assert.match(source, /event\.key !== 'Escape' \|\| !stageRef\.current\?\.contains\(document\.activeElement\)/)
  assert.match(source, /const onClick = \(\) => \{[\s\S]*?if \(expanded\) \{ clearCloseTimer\(\); setExpanded\(false\) \} else openDetails\(\)/)
  assert.equal(source.includes('pointerTypeRef'), false)
})

test('default compact shows only balance, chat cost and price period; no remaining and no turn cost', () => {
  assert.match(x.CSS, /\.dshcm-compact \{[^}]*display: grid; grid-template-rows: repeat\(3, minmax\(0, 1fr\)\);/)
  assert.match(compactBlock, /t\('balance'\)/)
  assert.match(compactBlock, /t\('conversation'\)/)
  assert.match(compactBlock, /t\('rateTime'\)/)
  assert.equal(compactBlock.includes("t('turn')"), false)
  assert.equal(compactBlock.includes('remainingText'), false)
  assert.equal(compactBlock.includes('subagentNote'), false)
  assert.match(compactBlock, /stateGroup\(false\)/)
})

test('expanded same card shows balance, chat cost with subagent note, this turn, price period and remaining', () => {
  assert.match(detailedBlock, /t\('balance'\)/)
  assert.match(detailedBlock, /t\('conversation'\)/)
  assert.match(detailedBlock, /subagentNote/)
  assert.match(detailedBlock, /t\('turn'\)/)
  assert.match(detailedBlock, /t\('turnOnly'\)/)
  assert.match(detailedBlock, /stateGroup\(true\)/)
  assert.match(detailedBlock, /remainingText/)
  assert.match(source, /const subSignature = useSessions\(state => \{/)
  assert.match(source, /subagentTotals\(state, sessionId\)/)
  assert.match(source, /projectionValues\?\.costMeter/)
})

test('strip is a slim full-information single row: balance, turn, chat+subagents, period, remaining', () => {
  assert.match(x.CSS, /\.dshcm-strip \{[^}]*padding: 5px 10px;[^}]*container-type: inline-size;/)
  assert.match(x.CSS, /\.dshcm-stripGrid \{ display: grid; grid-template-columns: minmax\(0, \.7fr\) minmax\(0, 1fr\) minmax\(0, 1\.85fr\) minmax\(0, 1\.08fr\) minmax\(0, 1\.08fr\);/)
  assert.match(x.CSS, /@container \(max-width: 620px\) \{ \.dshcm-stripGrid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
  assert.match(x.CSS, /\.dshcm-stripNote \{ flex: 0 1 auto;/)
  assert.equal(x.CSS.includes('stripNext'), false)
  assert.equal(source.includes('stripNext'), false)
  const stripBlock = source.slice(source.indexOf('const strip = h('), source.indexOf('const stage = h('))
  assert.match(stripBlock, /t\('balance'\)/)
  assert.match(stripBlock, /t\('turn'\)/)
  assert.match(stripBlock, /t\('conversation'\)/)
  assert.match(stripBlock, /t\('rateTime'\)/)
  assert.match(stripBlock, /t\('remainingLabel'\)/)
  assert.match(stripBlock, /subagentShortNote/)
  assert.match(stripBlock, /endsInText/)
  assert.equal(stripBlock.includes('t(\'turnOnly\')'), false)
})

test('every literal and conditional translation key used by the panel exists in both locales', () => {
  const used = new Set([...source.matchAll(/\bt\('([^']+)'/g)].map(match => match[1]))
  for (const key of ['remaining', 'peak', 'offpeak', 'statePeak', 'stateOffpeak', 'expand', 'collapse', 'compactAria', 'turnOnly', 'detailsAria']) used.add(key)
  for (const key of used) {
    assert.equal(typeof x.zh[key], 'string', `zh is missing ${key}`)
    assert.equal(typeof x.en[key], 'string', `en is missing ${key}`)
  }
  assert.deepEqual(Object.keys(x.zh).sort(), Object.keys(x.en).sort())
  for (const value of [...Object.values(x.zh), ...Object.values(x.en)]) assert.equal(typeof value, 'string')
})

test('client and host holiday sets and peak/off-peak decisions agree', () => {
  assert.deepEqual([...x.HOLIDAYS].sort(), [...HOST_HOLIDAYS].sort())
  assert.deepEqual(x.HOLIDAY_YEARS, HOST_HOLIDAY_YEARS)
  const start = Date.parse('2026-01-01T00:00:00+08:00'), end = Date.parse('2028-01-01T00:00:00+08:00')
  let checked = 0
  for (let now = start; now < end; now += 7 * 60 * 1000 + 13 * 1000) {
    assert.equal(x.classifyBeijingTime(now), hostPhase(now).phase, new Date(now).toISOString())
    checked += 1
  }
  assert.ok(checked > 100_000)
  for (const iso of ['2026-12-26T16:45:00+08:00', '2026-12-28T09:00:00+08:00', '2027-02-08T10:00:00+08:00', '2027-09-15T10:00:00+08:00']) {
    assert.equal(x.nextTransitionAt(Date.parse(iso)), hostNext(Date.parse(iso)))
  }
  assert.equal(x.calendarCoversWindow(Date.parse('2027-12-31T23:59:00+08:00'), Date.parse('2028-01-01T09:00:00+08:00')), false)
})

test('costs and remaining time use four decimals and never misrepresent unpriced calls', () => {
  assert.equal(x.formatCost(0), '¥0.0000')
  assert.equal(x.formatCost(10_040_000_000), '¥10.0400')
  assert.equal(x.formatCost(50_000), '<¥0.0001')
  assert.equal(x.costText(0, 0, 2, tZh), '未定价')
  assert.equal(x.costText(1_000_000_000, 1, 1, tZh), '≥ ¥1.0000')
  const now = Date.parse('2026-12-26T16:45:00+08:00')
  const next = x.nextTransitionAt(now)
  assert.equal(x.formatDurationCompact(next - now, tZh), '1天16时')
  assert.equal(tZh('remaining', { duration: '1天16时' }), '剩余 1天16时 结束')
  assert.equal(tEn('remaining', { duration: '1d16h' }), 'Ends in 1d16h')
  assert.equal(tZh('subagentNote', { amount: '¥0.1234' }), '含子代理 ¥0.1234')
  assert.equal(tEn('subagentNote', { amount: '¥0.1234' }), 'incl. subagents ¥0.1234')
  assert.equal(tZh('subagentShort', { amount: '¥0.1234' }), '子代理 ¥0.1234')
  assert.equal(tZh('endsIn', { duration: '1天16时' }), '1天16时 结束')
  assert.equal(tEn('endsIn', { duration: '1d16h' }), 'ends in 1d16h')
})

test('subagentTotals sums every descendant subagent cost/priced/unpriced but not forks or unrelated sessions', () => {
  const state = {
    byId: {
      root: { id: 'root', origin: 'ui' },
      one: { id: 'one', parentId: 'root', origin: 'subagent', projectionValues: { costMeter: { conversationCostNano: 100, pricedCalls: 2, unpricedCalls: 1 } } },
      two: { id: 'two', parentId: 'one', origin: 'subagent', projectionValues: { costMeter: { conversationCostNano: 40, pricedCalls: 1, unpricedCalls: 0 } } },
      fork: { id: 'fork', parentId: 'root', origin: 'fork', projectionValues: { costMeter: { conversationCostNano: 999, pricedCalls: 9, unpricedCalls: 9 } } },
      other: { id: 'other', parentId: 'someone-else', origin: 'subagent', projectionValues: { costMeter: { conversationCostNano: 500, pricedCalls: 5, unpricedCalls: 0 } } },
    },
  }
  assert.deepEqual(x.subagentTotals(state, 'root'), { costNano: 140, priced: 3, unpriced: 1 })
  assert.deepEqual(x.missingSubagentIds(state, 'root'), [])
  const lazyState = {
    byId: {
      root: { id: 'root' },
      missing: { id: 'missing', parentId: 'root', origin: 'subagent' },
      paid: { id: 'paid', parentId: 'root', origin: 'subagent', projectionValues: { costMeter: { conversationCostNano: 7, pricedCalls: 1, unpricedCalls: 0 } } },
    },
    projectionsBySession: { root: { values: { subagentCatalog: [{ id: 'missing' }, { id: 'paid' }] } } },
  }
  assert.deepEqual(x.missingSubagentIds(lazyState, 'root'), ['missing'])
  assert.deepEqual(x.subagentTotals(lazyState, 'root'), { costNano: 7, priced: 1, unpriced: 0 })
  assert.deepEqual(x.subagentTotals({
    byId: { root: { id: 'root' }, stray: { id: 'stray', parentId: 'root', origin: 'subagent', projectionValues: { costMeter: { conversationCostNano: 500, pricedCalls: 5, unpricedCalls: 0 } } } },
    projectionsBySession: { root: { values: { subagentCatalog: [] } } },
  }, 'root'), { costNano: 0, priced: 0, unpriced: 0 })
  assert.deepEqual(x.subagentTotals({ byId: {} }, 'root'), { costNano: 0, priced: 0, unpriced: 0 })
  assert.deepEqual(x.subagentTotals(state, 'missing'), { costNano: 0, priced: 0, unpriced: 0 })
})

test('subagent scans are cached per sessions snapshot and balance requests are single-flight', async () => {
  const state = {
    byId: {
      root: { id: 'root' },
      paid: { id: 'paid', parentId: 'root', origin: 'subagent', projectionValues: { costMeter: { conversationCostNano: 7, pricedCalls: 1, unpricedCalls: 0 } } },
      missing: { id: 'missing', parentId: 'root', origin: 'subagent' },
    },
    projectionsBySession: { root: { values: { subagentCatalog: [{ id: 'paid' }, { id: 'missing' }] } } },
  }
  const totals = x.subagentTotals(state, 'root')
  assert.deepEqual(totals, { costNano: 7, priced: 1, unpriced: 0 })
  assert.deepEqual(x.missingSubagentIds(state, 'root'), ['missing'])
  assert.equal(x.subagentTotals(state, 'root'), totals)
  assert.equal(x.missingSubagentIds(state, 'root'), x.missingSubagentIds(state, 'root'))
  const next = {
    ...state,
    byId: {
      ...state.byId,
      missing: { id: 'missing', parentId: 'root', origin: 'subagent', projectionValues: { costMeter: { conversationCostNano: 5, pricedCalls: 1, unpricedCalls: 0 } } },
    },
  }
  assert.deepEqual(x.subagentTotals(next, 'root'), { costNano: 12, priced: 2, unpriced: 0 })
  assert.deepEqual(x.missingSubagentIds(next, 'root'), [])

  let calls = 0
  let clock = 1000
  const ready = { ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: '1.00' }], bonusWallets: [] } }
  const request = x.createBalanceRequester(async () => { calls += 1; return ready }, () => clock)
  const [first, second] = await Promise.all([request(), request()])
  assert.equal(calls, 1)
  assert.equal(first, ready)
  assert.equal(second, ready)
  await request()
  assert.equal(calls, 1)
  clock += 30001
  await request()
  assert.equal(calls, 2)

  let failures = 0
  const failing = x.createBalanceRequester(async () => {
    failures += 1
    if (failures === 1) throw new Error('boom')
    return ready
  }, () => clock)
  await assert.rejects(failing(), /boom/)
  await failing()
  assert.equal(failures, 2)

  let signedOutCalls = 0
  const signedOut = x.createBalanceRequester(async () => { signedOutCalls += 1; return { ok: true, value: null } }, () => clock)
  await signedOut()
  await signedOut()
  assert.equal(signedOutCalls, 2)
})

test('optimized nextTransitionAt matches the host reference around every daily boundary', () => {
  const start = Date.parse('2026-01-01T00:00:00+08:00')
  const end = Date.parse('2028-01-01T00:00:00+08:00')
  let checked = 0
  for (let day = start; day < end; day += 86400000) {
    for (const minute of [0, 539.5, 540, 719.5, 720, 839.5, 840, 1079.5, 1080, 1439.5]) {
      const at = day + Math.round(minute * 60000)
      assert.equal(x.nextTransitionAt(at), hostNext(at), new Date(at).toISOString())
      checked += 1
    }
  }
  assert.ok(checked > 7000)
  assert.throws(() => x.nextTransitionAt(Number.NaN), TypeError)
})

test('expanded sidebar keeps the right card; collapsed sidebar (or squeezed gutter) triggers the top strip', () => {
  assert.deepEqual(x.chooseLayout(244, false), { mode: 'right', width: 156 })
  assert.deepEqual(x.chooseLayout(180, false), { mode: 'right', width: 156 })
  assert.deepEqual(x.chooseLayout(160, false), { mode: 'right', width: 146 })
  assert.deepEqual(x.chooseLayout(146.677, false), { mode: 'right', width: 132 })
  assert.deepEqual(x.chooseLayout(146, false), { mode: 'right', width: 132 })
  assert.deepEqual(x.chooseLayout(145.9, false), { mode: 'strip', width: 0 })
  assert.deepEqual(x.chooseLayout(400, false), { mode: 'right', width: 156 })
  assert.deepEqual(x.chooseLayout(400, true), { mode: 'strip', width: 0 })
  assert.match(source, /slot\.closest\('\[data-sidebar-collapsed\]'\) !== null/)
  assert.match(source, /chooseLayout\(gutter, sidebarCollapsed\)/)
  assert.deepEqual(x.geometry, {
    CARD_MIN_WIDTH: 132, CARD_MAX_WIDTH: 156, CARD_GAP: 6, CARD_EDGE_MARGIN: 8,
    EMPTY_COMPOSER_HEIGHT: 100, EXPANDED_WIDTH: 264, EXPANDED_HEIGHT: 160,
  })
})

test('rightbar-aware gutter triggers the top strip; hover never emits a native title tooltip', () => {
  assert.match(source, /const rightbar = slot\.ownerDocument\.querySelector\('\[data-rightbar-col\]'\)/)
  assert.match(source, /const rightbarOpen = Boolean\(br && br\.width >= 120 && !rightbar\.parentElement\?\.hasAttribute\('data-rightbar-collapsed'\)\)/)
  assert.match(source, /const rightLimit = rightbarOpen \? Math\.min\(vw, Math\.max\(0, br\.left\)\) : vw/)
  assert.match(source, /const gutter = Math\.max\(0, rightLimit - cr\.right\)/)
  assert.match(source, /attributeFilter: \['data-sidebar-collapsed', 'data-rightbar-collapsed', 'data-rightbar-fullscreen'\]/)
  const renderBlock = source.slice(source.indexOf('const stateGroup'), source.indexOf('const stage = h('))
  assert.equal(/\btitle\s*:/.test(renderBlock), false, 'no title= attributes in rendered card/strip nodes')
  assert.equal(/h\('title'|h\("title"/.test(renderBlock), false)
})

test('top strip sits in normal flow between transcript and composer, covering nothing', () => {
  assert.equal(source.includes('data-chat-running'), false)
  assert.match(x.CSS, /\.dshcm-slot\[data-mode='strip'\] \{ height: auto; margin-bottom: 0; pointer-events: auto; \}/)
  assert.match(x.CSS, /\.dshcm-strip \{ pointer-events: auto; position: relative; width: var\(--dshcm-strip-width, 100%\); max-width: 100%; margin: 0 auto;/)
  assert.equal(/\.dshcm-strip \{[^}]*position: absolute/.test(x.CSS), false)
  assert.match(source, /'data-mode': mode \?\? 'pending'/)
  assert.match(source, /mode === 'strip' \? strip : null/)
  assert.match(source, /mode === 'right' \? h\(React\.Fragment, null, h\('button'/)
  assert.match(source, /setVar\('stripWidthSlot', slot, '--dshcm-strip-width'/)
  assert.match(source, /setVar\('stripBottom', stage, '--dshcm-strip-bottom', `\$\{Math\.max\(0, Math\.round\(vh - \(sr\?\.top \?\? cr\.top\) \+ CARD_GAP\)\)\}px`\)/)
  assert.equal(source.includes('--dshcm-strip-left'), false)
})

test('text changes animate and the card uses appearance/keyframes without height animations elsewhere', () => {
  assert.match(x.CSS, /@keyframes dshcm-value-in/)
  assert.match(x.CSS, /@keyframes dshcm-appear/)
  assert.match(x.CSS, /\.dshcm-anim \{ display: inline; animation: dshcm-value-in \.22s ease both; \}/)
  assert.match(x.CSS, /\.dshcm-card\[data-expanded='true'\] \{ width: 264px; height: 160px;/)
  assert.match(source, /key: `c:\$\{totalValue\}`/)
  assert.match(source, /key: `r:\$\{remainingText\}`/)
})

test('all card/strip text shares one type scale and alignment; value changes fade without vertical wobble', () => {
  assert.match(x.CSS, /\.dshcm-card, \.dshcm-strip \{[^}]*font-size: 11\.5px; line-height: 18px; letter-spacing: 0; font-variant-numeric: tabular-nums;/)
  assert.match(x.CSS, /\.dshcm-label \{[^}]*font-size: inherit; line-height: inherit; font-weight: 400;/)
  assert.match(x.CSS, /\.dshcm-value \{[^}]*font-size: inherit; line-height: inherit; font-weight: 600;/)
  assert.match(x.CSS, /\.dshcm-state \{[^}]*font-size: inherit; line-height: inherit; font-weight: 600;/)
  assert.equal(x.CSS.includes('.dshcm-compact .dshcm-value { font-size'), false)
  assert.equal(x.CSS.includes('.dshcm-expanded .dshcm-value { font-size'), false)
  assert.equal(x.CSS.includes('.dshcm-compact .dshcm-state { font-size'), false)
  assert.match(x.CSS, /\.dshcm-labelNote \{[^}]*font-size: 11px;/)
  assert.match(x.CSS, /\.dshcm-sub \{[^}]*font-size: 11px; line-height: 14px;/)
  assert.match(x.CSS, /\.dshcm-next \{[^}]*font-size: 11px; line-height: 14px;/)
  assert.match(x.CSS, /\.dshcm-stripItem \{[^}]*align-items: center;/)
  assert.match(x.CSS, /@keyframes dshcm-value-in \{ from \{ opacity: 0; \} to \{ opacity: 1; \} \}/)
  assert.equal(/translateY/.test(x.CSS), false)
  assert.equal(x.CSS.includes('display: inline-block'), false)
})

test('balance display totals top-up and bonus wallets and keeps the breakdown', () => {
  const value = {
    status: 'ready',
    value: [{ currency: 'CNY', balance: '12.34' }],
    bonusWallets: [{ currency: 'CNY', balance: '1.23' }, { currency: 'CNY', balance: '0.005' }],
  }
  const balance = x.formatBalance(value, tZh)
  assert.equal(balance.text, '¥13.57')
  assert.equal(balance.breakdown, '充值 ¥12.34 · 赠金 ¥1.23')
  assert.equal(x.formatBalance({ status: 'ready', value: [], bonusWallets: [] }, tZh).text, '¥0.00')
  assert.equal(x.formatBalance({ status: 'ready', value: [{ currency: 'CNY', balance: '0.005' }], bonusWallets: [] }, tZh).text, '<¥0.01')
  assert.equal(x.formatBalance({ status: 'ready', value: [{ currency: 'USD', balance: '3.10' }], bonusWallets: [] }, tZh).text, '$3.10')
  assert.equal(x.formatBalance({ status: 'failed' }, tZh), null)
  assert.equal(x.formatMicros(1234567890, 'CNY'), '¥1,234.56')
  assert.equal(x.parseDecimalToMicros('12.34'), 12_340_000)
})

test('screen readers get full expanded details and labels carry the main-session turn scope', () => {
  assert.match(source, /'aria-describedby': descId/)
  assert.match(source, /const descId = `\$\{P\}-details-\$\{React\.useId\(\)\}`/)
  assert.match(source, /const detailsAria = t\('detailsAria'/)
  assert.match(source, /h\('span', \{ id: descId, className: `\$\{P\}-sr` \}, detailsAria\)/)
  assert.match(x.CSS, /\.dshcm-sr \{ position: absolute; width: 1px; height: 1px;[^}]*clip-path: inset\(50%\);/)
  assert.match(x.CSS, /\.dshcm-labelNote \{/)
  assert.match(x.zh.detailsAria, /本对话花费 \{cost\}，\{subagents\}/)
  assert.match(x.zh.detailsAria, /本轮花费 \{turn\}（\{turnOnly\}）/)
  assert.match(x.zh.detailsAria, /峰谷时间 \{phase\}，\{remaining\}/)
  assert.match(x.en.detailsAria, /chat cost \{cost\}, \{subagents\}/)
  assert.match(x.en.detailsAria, /this turn \{turn\} \(\{turnOnly\}\)/)
  assert.equal(tZh('detailsAria', { balance: '¥32.89', cost: '¥8.66', subagents: '含子代理 ¥1.54', turn: '¥1.51', turnOnly: '仅主会话', phase: '空闲 5 折', remaining: '剩余 1天14时 结束', rule: '规则' }), '详情：余额 ¥32.89；本对话花费 ¥8.66，含子代理 ¥1.54；本轮花费 ¥1.51（仅主会话）；峰谷时间 空闲 5 折，剩余 1天14时 结束。规则')
})
