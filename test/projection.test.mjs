import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'
import {
  COST_PROJECTION_KEY, assertCostView, costProjectionDefinition, costView,
  applyCostEvent, initialCostState,
} from '../lib/projection.js'

const at = text => Date.parse(text)
let seq = 0
function event(type, time, data = {}) {
  return { type, seq: ++seq, time: typeof time === 'number' ? time : at(time), data }
}
const usage = (inputTokens = 0, extra = {}) => ({ inputTokens, outputTokens: 0, ...extra })
const header = (time, provider = 'deepseek-account', model = 'deepseek-flash') =>
  event('request/header', time, { header: { config: { provider, model } } })
const message = (time, turn, step, model, body, provider = 'deepseek-account') =>
  event('assistant/message', time, {
    turn, step, usage: body, message: { role: 'assistant', source: { kind: 'model', provider, model } },
  })

function startStep(state, turn, step, time) {
  let next = applyCostEvent(state, event('turn/start', time, { turn }))
  next = applyCostEvent(next, event('step/start', time, { turn, step }))
  return applyCostEvent(next, header(time, 'deepseek-account', 'deepseek-flash'))
}

test('projection definition exposes costMeter with parse-compatible schemas', async () => {
  assert.equal(costProjectionDefinition.key, COST_PROJECTION_KEY)
  assert.equal(costProjectionDefinition.wire.summary, true)
  const initial = costProjectionDefinition.stateSchema.parse(initialCostState())
  assert.equal(costProjectionDefinition.wire.viewSchema.parse(costView(initial)).conversationCostNano, 0)
  assert.throws(() => costProjectionDefinition.stateSchema.parse({ ...initial, totalCostNano: -1 }))
  assert.throws(() => assertCostView({}))
  let registered
  await apply({ sessionProjections: { register: async definition => { registered = definition } } })
  assert.equal(registered, costProjectionDefinition)
})

test('a turn accumulates priced calls, preserves its total at turn/end, and a new turn resets only turn cost', () => {
  let state = initialCostState()
  state = startStep(state, 1, 1, '2026-12-28T10:00:00+08:00')
  state = applyCostEvent(state, message('2026-12-28T10:00:10+08:00', 1, 1, 'deepseek-flash', {
    inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000,
  }))
  let view = costView(state)
  assert.equal(view.active, true)
  assert.equal(view.turnCostNano, 10_040_000_000)
  assert.equal(view.conversationCostNano, 10_040_000_000)
  assert.equal(view.turnPricedCalls, 1)
  assert.equal(view.unpricedCalls, 0)

  state = applyCostEvent(state, event('step/end', '2026-12-28T10:00:11+08:00', { turn: 1, step: 1 }))
  state = applyCostEvent(state, event('step/start', '2026-12-29T10:00:00+08:00', { turn: 1, step: 2 }))
  state = applyCostEvent(state, header('2026-12-29T10:00:00+08:00'))
  // 2026-12-29 10:00 is a peak Tuesday.
  state = applyCostEvent(state, message('2026-12-29T10:00:03+08:00', 1, 2, 'deepseek-flash', usage(1_000_000)))
  view = costView(state)
  assert.equal(view.turnCostNano, 12_040_000_000)
  assert.equal(view.conversationCostNano, 12_040_000_000)
  assert.equal(view.turnPricedCalls, 2)

  state = applyCostEvent(state, event('turn/end', '2026-12-29T10:00:05+08:00', { turn: 1, reason: { kind: 'completed' } }))
  assert.equal(costView(state).active, false)
  assert.equal(costView(state).turnCostNano, 12_040_000_000)

  state = startStep(state, 2, 1, '2026-12-29T19:00:00+08:00') // off-peak Tuesday evening
  state = applyCostEvent(state, message('2026-12-29T19:00:04+08:00', 2, 1, 'deepseek-flash', usage(1_000_000)))
  view = costView(state)
  assert.equal(view.active, true)
  assert.equal(view.turnCostNano, 1_000_000_000)
  assert.equal(view.turnPricedCalls, 1)
  assert.equal(view.conversationCostNano, 13_040_000_000)
  assert.equal(view.pricedCalls, 3)
})

test('same turn/step samples replace instead of double-counting; retry-started opens a new billable attempt', () => {
  let state = initialCostState()
  const time = '2026-12-29T20:00:00+08:00'
  state = startStep(state, 1, 1, time)
  state = applyCostEvent(state, event('assistant/attempt', time, {
    turn: 1, step: 1, stream: [{ type: 'chunk', time: at(time), chunk: { type: 'usage', usage: usage(1_000_000) } }],
  }))
  state = applyCostEvent(state, message(time, 1, 1, 'deepseek-flash', usage(2_000_000)))
  assert.equal(costView(state).conversationCostNano, 2_000_000_000)
  assert.equal(costView(state).pricedCalls, 1)

  state = applyCostEvent(state, event('llm/retry-started', time, { turn: 1, step: 1, retry: 1 }))
  state = applyCostEvent(state, message(time, 1, 1, 'deepseek-flash', usage(1_500_000)))
  assert.equal(costView(state).conversationCostNano, 3_500_000_000)
  assert.equal(costView(state).pricedCalls, 2)
  assert.equal(costView(state).turnCostNano, 3_500_000_000)
})

test('assistant/message without usage may take the last usage chunk from its stream', () => {
  let state = initialCostState()
  const time = '2026-12-29T20:00:00+08:00'
  state = startStep(state, 1, 1, time)
  state = applyCostEvent(state, event('assistant/message', time, {
    turn: 1, step: 1, message: { source: { provider: 'deepseek-account', model: 'deepseek-flash' } },
    stream: [
      { type: 'chunk', chunk: { type: 'usage', usage: usage(9_000_000) } },
      { type: 'chunk', chunk: { type: 'usage', usage: usage(1_000_000) } },
    ],
  }))
  assert.equal(costView(state).conversationCostNano, 1_000_000_000)
})

test('request receipt time controls the price even when the assistant message lands in the next period', () => {
  let state = initialCostState()
  const turnStart = at('2026-12-28T11:59:59+08:00')
  state = applyCostEvent(state, event('turn/start', turnStart, { turn: 1 }))
  state = applyCostEvent(state, event('step/start', at('2026-12-28T11:59:59.950+08:00'), { turn: 1, step: 1 }))
  state = applyCostEvent(state, header(at('2026-12-28T11:59:59.980+08:00')))
  state = applyCostEvent(state, message('2026-12-28T13:00:01+08:00', 1, 1, 'deepseek-flash', usage(1_000_000)))
  assert.equal(costView(state).turnCostNano, 2_000_000_000) // noon peak request, not 13:00 off-peak completion

  let offPeak = initialCostState()
  offPeak = startStep(offPeak, 1, 1, '2026-12-28T12:00:00+08:00')
  offPeak = applyCostEvent(offPeak, message('2026-12-28T12:00:04+08:00', 1, 1, 'deepseek-flash', usage(1_000_000)))
  assert.equal(costView(offPeak).turnCostNano, 1_000_000_000)
})

test('unpriced routes count as calls without inventing an amount; a later priced call is a lower bound', () => {
  let state = initialCostState()
  const time = '2026-12-29T20:00:00+08:00'
  state = applyCostEvent(state, event('turn/start', time, { turn: 1 }))
  state = applyCostEvent(state, event('step/start', time, { turn: 1, step: 1 }))
  state = applyCostEvent(state, header(time, 'aliyun300', 'qwen3.8-max'))
  state = applyCostEvent(state, message(time, 1, 1, 'qwen3.8-max', usage(1_000_000), 'aliyun300'))
  let view = costView(state)
  assert.equal(view.pricedCalls, 0)
  assert.equal(view.unpricedCalls, 1)
  assert.equal(view.turnUnpricedCalls, 1)
  assert.equal(view.turnCostNano, 0)

  state = applyCostEvent(state, event('step/end', time, { turn: 1, step: 1 }))
  state = applyCostEvent(state, event('step/start', time, { turn: 1, step: 2 }))
  state = applyCostEvent(state, header(time))
  state = applyCostEvent(state, message(time, 1, 2, 'deepseek-flash', usage(2_000_000)))
  view = costView(state)
  assert.equal(view.pricedCalls, 1)
  assert.equal(view.unpricedCalls, 1)
  assert.equal(view.turnPricedCalls, 1)
  assert.equal(view.turnUnpricedCalls, 1)
  assert.equal(view.turnCostNano, 2_000_000_000)
  assert.equal(view.conversationCostNano, 2_000_000_000)
})

test('an official model id that is not in the bundled table is unpriced and remains visible as such', () => {
  let state = initialCostState()
  const time = '2026-12-29T20:00:00+08:00'
  state = startStep(state, 1, 1, time)
  state = applyCostEvent(state, message(time, 1, 1, 'deepseek-future', usage(1_000_000)))
  const view = costView(state)
  assert.equal(view.pricedCalls, 0)
  assert.equal(view.unpricedCalls, 1)
  assert.equal(view.conversationCostNano, 0)
})

test('assistant/message can self-attribute a route after replay without a request/header', () => {
  let state = initialCostState()
  const time = '2026-12-29T20:00:00+08:00'
  state = applyCostEvent(state, event('turn/start', time, { turn: 1 }))
  state = applyCostEvent(state, event('step/start', time, { turn: 1, step: 1 }))
  state = applyCostEvent(state, message(time, 1, 1, 'deepseek-flash', usage(1_000_000)))
  assert.equal(costView(state).conversationCostNano, 1_000_000_000)
})

test('ignored events keep the same state reference and applying never mutates the previous state', () => {
  const initial = initialCostState()
  const same = applyCostEvent(initial, event('tool/call', Date.now(), { turn: 1, step: 1 }))
  assert.equal(same, initial)
  let state = startStep(initial, 1, 1, '2026-12-29T20:00:00+08:00')
  assert.equal(initial.activeTurn, null)
  assert.deepEqual(initial.turns, {})
  const before = JSON.stringify(state)
  state = applyCostEvent(state, message('2026-12-29T20:00:01+08:00', 1, 1, 'deepseek-flash', usage(1_000_000)))
  assert.notEqual(JSON.stringify(state), before)
  assert.equal(JSON.parse(before).totalCostNano, 0)
  assert.equal(state.totalCostNano, 1_000_000_000)
  assert.equal(applyCostEvent(state, event('step/end', Date.now(), { turn: 1, step: 1 })).totalCostNano, state.totalCostNano)
})
