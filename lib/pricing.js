/**
 * DeepSeek 官方 CNY 牌价、峰谷时段和法定节假日表。
 *
 * 牌价快照：2026-12-26，https://api-docs.deepseek.com/zh-cn/quick_start/pricing
 * 节假日表：国务院办公厅 2026 年、2027 年部分节假日安排通知中的放假日。
 *
 * 金额统一用“纳元”（1 CNY = 1e9 nano-CNY）整数保存，避免浮点累加误差。
 */

export const PRICING_SNAPSHOT = '2026-12-26'
export const BEIJING_UTC_OFFSET_MS = 8 * 60 * 60 * 1000
export const PEAK_MULTIPLIER = 2
export const OFFICIAL_PROVIDERS = Object.freeze(['deepseek-account', 'deepseek-official'])

/** 空闲时段的官方牌价，单位：CNY / 百万 tokens。高峰时段全部乘 2。 */
export const OFF_PEAK_RATES_CNY_PER_MILLION = Object.freeze({
  flash: Object.freeze({ cacheHit: 0.02, cacheMiss: 1, output: 4 }),
  pro: Object.freeze({ cacheHit: 0.15, cacheMiss: 4.5, output: 13.5 }),
})

/** 官方文档明确列出、可安全套用上述价格的模型 id（不猜未列出的新模型）。 */
export const MODEL_FAMILIES = Object.freeze({
  'deepseek-flash': 'flash',
  'deepseek-v4-flash': 'flash',
  'deepseek-v4-flash-vision-exp': 'flash',
  'deepseek-v4-pro': 'pro',
})

export const HOLIDAY_RANGES = Object.freeze([
  // 2026 年，国办发明电〔2025〕7 号
  ['2026-01-01', '2026-01-03'],
  ['2026-02-15', '2026-02-23'],
  ['2026-04-04', '2026-04-06'],
  ['2026-05-01', '2026-05-05'],
  ['2026-06-19', '2026-06-21'],
  ['2026-09-25', '2026-09-27'],
  ['2026-10-01', '2026-10-07'],
  // 2027 年，国办发明电〔2026〕10 号
  ['2027-01-01', '2027-01-03'],
  ['2027-02-05', '2027-02-13'],
  ['2027-04-03', '2027-04-05'],
  ['2027-05-01', '2027-05-05'],
  ['2027-06-09', '2027-06-09'],
  ['2027-09-15', '2027-09-15'],
  ['2027-10-01', '2027-10-07'],
])

function expandRanges(ranges) {
  const dates = new Set()
  for (const [start, end] of ranges) {
    const [year, month, day] = start.split('-').map(Number)
    const cursor = new Date(Date.UTC(year, month - 1, day))
    const last = Date.UTC(...end.split('-').map((part, index) => index === 1 ? Number(part) - 1 : Number(part)))
    while (cursor.getTime() <= last) {
      dates.add(cursor.toISOString().slice(0, 10))
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }
  }
  return dates
}

export const HOLIDAYS = expandRanges(HOLIDAY_RANGES)
export const HOLIDAY_YEARS = Object.freeze([...new Set([...HOLIDAYS].map(date => Number(date.slice(0, 4))))])

const beijingDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})

/**
 * @param {number} atMs epoch milliseconds.
 * @returns {{year:number,date:string,weekday:number,minutes:number}}
 */
export function beijingParts(atMs) {
  if (!Number.isFinite(atMs)) throw new TypeError('atMs must be a finite number')
  const shifted = new Date(atMs + BEIJING_UTC_OFFSET_MS)
  return {
    year: shifted.getUTCFullYear(),
    date: `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`,
    weekday: shifted.getUTCDay(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
  }
}

/** 与 beijingParts 的 en-CA Intl 格式完全一致，保留给需要日期字符串的调用方。 */
export function beijingDate(atMs) {
  if (!Number.isFinite(atMs)) throw new TypeError('atMs must be a finite number')
  return beijingDateFormatter.format(new Date(atMs))
}

/**
 * 周一至周五（不含法定节假日）09:00–12:00、14:00–18:00 为高峰。
 * 调休上班的周末仍按周末计，全天空闲。
 * @returns {{phase:'peak'|'offpeak',reason:'window'|'weekend'|'holiday'|'offhours'}}
 */
export function classifyBeijingTime(atMs) {
  const { weekday, date, minutes } = beijingParts(atMs)
  if (weekday === 0 || weekday === 6) return { phase: 'offpeak', reason: 'weekend' }
  if (HOLIDAYS.has(date)) return { phase: 'offpeak', reason: 'holiday' }
  if ((minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60)) {
    return { phase: 'peak', reason: 'window' }
  }
  return { phase: 'offpeak', reason: 'offhours' }
}

/** 当前时段结束后的第一个切换点（毫秒）；以北京时间的分钟边界判断。 */
export function nextTransitionAt(atMs) {
  if (!Number.isFinite(atMs)) throw new TypeError('atMs must be a finite number')
  const phase = classifyBeijingTime(atMs).phase
  let cursor = Math.floor(atMs / 60_000) * 60_000
  // 最长春假 9 天，40 天足以跨过任何一次连续假期。
  for (let minute = 0; minute < 40 * 24 * 60; minute += 1) {
    cursor += 60_000
    if (classifyBeijingTime(cursor).phase !== phase) return cursor
  }
  return null
}

export function isCount(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** 只接受非负安全整数的用量字段；缺失的可选桶按 0，不推断未提供的值。 */
export function normalizeTokenUsage(usage) {
  if (usage === null || typeof usage !== 'object') return null
  if (!isCount(usage.inputTokens) || !isCount(usage.outputTokens)) return null
  const cacheReadTokens = usage.cacheReadTokens ?? 0
  const cacheWriteTokens = usage.cacheWriteTokens ?? 0
  if (!isCount(cacheReadTokens) || !isCount(cacheWriteTokens)) return null
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
  }
}

/**
 * 官方直连路由的模型族；第三方中转、未知供应商或未知模型一律返回 null。
 * `deepseek-account` 和 `deepseek-official` 使用同一份官方牌价。
 */
export function getModelFamily(provider, model) {
  if (!OFFICIAL_PROVIDERS.includes(provider) || typeof model !== 'string') return null
  return MODEL_FAMILIES[model.trim().toLowerCase()] ?? null
}

/**
 * @param {'flash'|'pro'} family
 * @param {{inputTokens:number,outputTokens:number,cacheReadTokens?:number,cacheWriteTokens?:number}} usage
 * @param {'peak'|'offpeak'} phase
 * @returns {number|null} nano-CNY 整数；无法安全计价时返回 null。
 */
export function priceNormalizedUsage(family, usage, phase) {
  const rates = OFF_PEAK_RATES_CNY_PER_MILLION[family]
  if (rates === undefined) return null
  const tokens = normalizeTokenUsage(usage)
  if (tokens === null) return null
  const multiplier = phase === 'peak' ? PEAK_MULTIPLIER : 1
  // rate (CNY/1M) × 1000 = nano-CNY per token。表中所有费率都能得到整数。
  const perToken = name => Math.round(rates[name] * 1000 * multiplier)
  // DeepSeek 没有单独的缓存写入档，按缓存未命中的输入价计。
  const total = tokens.inputTokens * perToken('cacheMiss')
    + tokens.cacheWriteTokens * perToken('cacheMiss')
    + tokens.cacheReadTokens * perToken('cacheHit')
    + tokens.outputTokens * perToken('output')
  return Number.isSafeInteger(total) ? total : null
}

/**
 * 按请求发起时刻的北京时间档位，给一次提供方报告的用量计价。
 * @returns {number|null} nano-CNY，或无法定价时的 null。
 */
export function priceUsageAt(provider, model, usage, atMs) {
  const family = getModelFamily(provider, model)
  if (family === null) return null
  const phase = classifyBeijingTime(atMs).phase
  return priceNormalizedUsage(family, usage, phase)
}

export function calendarCoversYear(year) {
  return HOLIDAY_YEARS.includes(year)
}
