/**
 * 会话费用投影：每次计费用量在请求发起时按时段定价。
 *
 * 不新增会话事件，不调用模型；只把已提交的 assistant/message、
 * assistant/attempt 及其提供方用量折叠为可重放的整数金额。
 */

import {
  classifyBeijingTime,
  getModelFamily,
  isCount,
  normalizeTokenUsage,
  priceNormalizedUsage,
} from './pricing.js'

export const COST_PROJECTION_KEY = 'costMeter'
export const COST_PROJECTION_VERSION = 1

const zeroTurn = () => ({ costNano: 0, priced: 0, unpriced: 0 })

/** 全新的投影状态。 */
export function initialCostState() {
  return {
    v: COST_PROJECTION_VERSION,
    activeTurn: null,
    currentTurn: null,
    turns: {},
    totalCostNano: 0,
    pricedCalls: 0,
    unpricedCalls: 0,
    // 上一次计入的尝试，用于同一 turn/step 的流式样本替换而非重复累加。
    last: null,
    // 最近一次 request/header 的官方路由；assistant/attempt 没有 message.source。
    route: null,
    // 本次尝试的发起时刻，优先用紧接着的 request/header 时间。
    attemptStartedAt: null,
  }
}

function streamUsage(stream) {
  if (!Array.isArray(stream)) return undefined
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    const record = stream[index]
    if (record?.type === 'chunk' && record.chunk?.type === 'usage') return record.chunk.usage
  }
  return undefined
}

function messageRoute(event, fallback) {
  const source = event?.data?.message?.source
  if (typeof source?.provider === 'string' && typeof source?.model === 'string'
    && source.provider !== '' && source.model !== '') {
    return { provider: source.provider, model: source.model }
  }
  return fallback
}

function sameLast(last, turn, step) {
  return last !== null && last.turn === turn && last.step === step
}

function isTurnBucket(value) {
  return value !== null && typeof value === 'object'
    && isCount(value.costNano) && isCount(value.priced) && isCount(value.unpriced)
}

/** 投影状态必须是可无损 JSON 往返的普通对象。 */
export function assertCostState(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('costMeter: state must be an object')
  if (value.v !== COST_PROJECTION_VERSION) throw new TypeError('costMeter: unknown state version')
  if (!(value.activeTurn === null || isCount(value.activeTurn))) throw new TypeError('costMeter: activeTurn')
  if (!(value.currentTurn === null || isCount(value.currentTurn))) throw new TypeError('costMeter: currentTurn')
  if (!isCount(value.totalCostNano) || !isCount(value.pricedCalls) || !isCount(value.unpricedCalls)) throw new TypeError('costMeter: totals')
  if (value.turns === null || typeof value.turns !== 'object' || Array.isArray(value.turns)) throw new TypeError('costMeter: turns')
  for (const [key, bucket] of Object.entries(value.turns)) {
    if (!/^(0|[1-9][0-9]*)$/.test(key) || !isTurnBucket(bucket)) throw new TypeError('costMeter: turn bucket')
  }
  if (value.last !== null) {
    if (typeof value.last !== 'object' || !isCount(value.last.turn) || !isCount(value.last.step)
      || !isCount(value.last.costNano) || typeof value.last.priced !== 'boolean') throw new TypeError('costMeter: last')
  }
  if (value.route !== null) {
    if (typeof value.route !== 'object' || typeof value.route.provider !== 'string'
      || typeof value.route.model !== 'string') throw new TypeError('costMeter: route')
  }
  if (!(value.attemptStartedAt === null || (typeof value.attemptStartedAt === 'number' && Number.isFinite(value.attemptStartedAt)))) {
    throw new TypeError('costMeter: attemptStartedAt')
  }
  return value
}

function addToTurn(turns, turn, deltaCost, deltaPriced, deltaUnpriced) {
  const key = String(turn)
  const current = isTurnBucket(turns[key]) ? turns[key] : zeroTurn()
  const next = {
    costNano: current.costNano + deltaCost,
    priced: current.priced + deltaPriced,
    unpriced: current.unpriced + deltaUnpriced,
  }
  if (!isCount(next.costNano) || !isCount(next.priced) || !isCount(next.unpriced)) return null
  const copy = { ...turns }
  if (next.costNano === 0 && next.priced === 0 && next.unpriced === 0) delete copy[key]
  else copy[key] = next
  return copy
}

/** 纯同步折叠，供 sessionProjections 在每次已提交事件之后调用。 */
export function applyCostEvent(state, event) {
  if (event === null || typeof event !== 'object') return state
  switch (event.type) {
    case 'turn/start': {
      const turn = event.data?.turn
      if (!isCount(turn)) return state
      if (state.activeTurn === turn && state.currentTurn === turn) return state
      return { ...state, activeTurn: turn, currentTurn: turn }
    }
    case 'turn/end': {
      const turn = event.data?.turn
      if (state.activeTurn !== turn) return state
      return { ...state, activeTurn: null, attemptStartedAt: null }
    }
    case 'step/start': {
      if (typeof event.time !== 'number' || !Number.isFinite(event.time)) return state
      return { ...state, attemptStartedAt: event.time }
    }
    case 'step/end':
      return state.attemptStartedAt === null ? state : { ...state, attemptStartedAt: null }
    case 'request/header': {
      const config = event.data?.header?.config
      const provider = config?.provider
      const model = config?.model
      if (typeof provider !== 'string' || typeof model !== 'string') return state
      const startedAt = state.attemptStartedAt === null ? null : event.time
      if (state.route?.provider === provider && state.route?.model === model
        && startedAt === state.attemptStartedAt) return state
      return {
        ...state,
        route: { provider, model },
        attemptStartedAt: typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : state.attemptStartedAt,
      }
    }
    case 'llm/retry-started': {
      const turn = event.data?.turn
      const step = event.data?.step
      const clearLast = sameLast(state.last, turn, step) ? null : state.last
      return {
        ...state,
        last: clearLast,
        attemptStartedAt: typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : state.attemptStartedAt,
      }
    }
    case 'assistant/attempt':
    case 'assistant/message': {
      const turn = event.data?.turn
      const step = event.data?.step
      if (!isCount(turn) || !isCount(step)) return state
      const rawUsage = event.type === 'assistant/message'
        ? (event.data?.usage ?? streamUsage(event.data?.stream))
        : streamUsage(event.data?.stream)
      const usage = normalizeTokenUsage(rawUsage)
      if (usage === null) return state
      const route = event.type === 'assistant/message'
        ? messageRoute(event, state.route)
        : state.route
      const family = route === null ? null : getModelFamily(route.provider, route.model)
      const startedAt = state.attemptStartedAt ?? event.time
      const priced = family !== null && Number.isFinite(startedAt)
      const costNano = priced
        ? priceNormalizedUsage(family, usage, classifyBeijingTime(startedAt).phase)
        : null
      if (costNano === null) {
        // 路由或用量不可计价：仍计入 unpriced 调用数，金额只累加已定价部分。
        const previous = sameLast(state.last, turn, step) ? state.last : null
        if (previous !== null && !previous.priced) return state
        let nextTurns = state.turns
        let total = state.totalCostNano
        let pricedCount = state.pricedCalls
        let unpricedCount = state.unpricedCalls
        if (previous !== null) {
          nextTurns = addToTurn(nextTurns, turn, -previous.costNano, -1, 0)
          total -= previous.costNano
          pricedCount -= 1
        }
        nextTurns = addToTurn(nextTurns, turn, 0, 0, 1)
        if (nextTurns === null || !isCount(total) || !isCount(pricedCount) || !isCount(unpricedCount + 1)) return state
        return {
          ...state,
          turns: nextTurns,
          totalCostNano: total,
          pricedCalls: pricedCount,
          unpricedCalls: unpricedCount + 1,
          currentTurn: state.currentTurn ?? turn,
          last: { turn, step, costNano: 0, priced: false },
        }
      }

      const previous = sameLast(state.last, turn, step) ? state.last : null
      if (previous !== null && previous.priced && previous.costNano === costNano) return state
      let turns = state.turns
      let total = state.totalCostNano
      let pricedCalls = state.pricedCalls
      let unpricedCalls = state.unpricedCalls
      if (previous !== null) {
        turns = addToTurn(turns, turn, -previous.costNano, previous.priced ? -1 : 0, previous.priced ? 0 : -1)
        total -= previous.costNano
        if (previous.priced) pricedCalls -= 1
        else unpricedCalls -= 1
      }
      turns = addToTurn(turns, turn, costNano, 1, 0)
      total += costNano
      pricedCalls += 1
      if (turns === null || !isCount(total) || !isCount(pricedCalls) || !isCount(unpricedCalls)) return state
      return {
        ...state,
        turns,
        totalCostNano: total,
        pricedCalls,
        unpricedCalls,
        currentTurn: state.currentTurn ?? turn,
        last: { turn, step, costNano, priced: true },
      }
    }
    default:
      return state
  }
}

/** 去掉了 last/route 等内部字段的客户端视图。 */
export function costView(state) {
  const currentBucket = state.currentTurn === null ? undefined : state.turns[String(state.currentTurn)]
  return {
    active: state.activeTurn !== null,
    turnCostNano: currentBucket?.costNano ?? 0,
    turnPricedCalls: currentBucket?.priced ?? 0,
    turnUnpricedCalls: currentBucket?.unpriced ?? 0,
    conversationCostNano: state.totalCostNano,
    pricedCalls: state.pricedCalls,
    unpricedCalls: state.unpricedCalls,
  }
}

/** 最小 Zod 兼容 schema：runtime 只调用 parse；避免为校验引入额外依赖。 */
const schema = validate => ({ parse(value) { return validate(value) } })

export function assertCostView(value) {
  if (value === null || typeof value !== 'object') throw new TypeError('costMeter: view')
  if (typeof value.active !== 'boolean') throw new TypeError('costMeter: view.active')
  for (const key of ['turnCostNano', 'turnPricedCalls', 'turnUnpricedCalls', 'conversationCostNano', 'pricedCalls', 'unpricedCalls']) {
    if (!isCount(value[key])) throw new TypeError(`costMeter: view.${key}`)
  }
  return value
}

export const costProjectionDefinition = {
  key: COST_PROJECTION_KEY,
  stateVersion: COST_PROJECTION_VERSION,
  stateSchema: schema(assertCostState),
  init: initialCostState,
  apply: applyCostEvent,
  wire: {
    viewSchema: schema(assertCostView),
    view: costView,
    // Child sessions must expose their cost in session-list summaries so the parent can
    // include subagent usage in "this conversation".
    summary: true,
  },
}
