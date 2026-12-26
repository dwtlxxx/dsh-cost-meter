import test from 'node:test'
import assert from 'node:assert/strict'
import {
  HOLIDAYS, HOLIDAY_YEARS, OFFICIAL_PROVIDERS, PEAK_MULTIPLIER,
  beijingParts, calendarCoversYear, classifyBeijingTime, getModelFamily,
  nextTransitionAt, priceNormalizedUsage, priceUsageAt,
} from '../lib/pricing.js'

const at = text => Date.parse(text)
const beijing = (text, offset = '+08:00') => Date.parse(`${text}:00${offset}`)
const phase = text => classifyBeijingTime(at(text)).phase

test('holiday calendar has the published 2026 and 2027 ranges', () => {
  assert.deepEqual(HOLIDAY_YEARS, [2026, 2027])
  assert.equal(HOLIDAYS.size, 62)
  assert.equal(HOLIDAYS.has('2026-02-15'), true)
  assert.equal(HOLIDAYS.has('2026-02-23'), true)
  assert.equal(HOLIDAYS.has('2026-02-24'), false)
  assert.equal(HOLIDAYS.has('2027-02-13'), true)
  assert.equal(HOLIDAYS.has('2027-09-15'), true)
  assert.equal(calendarCoversYear(2026), true)
  assert.equal(calendarCoversYear(2028), false)
})

test('beijingParts always uses UTC+8, independent of the machine timezone', () => {
  assert.deepEqual(beijingParts(at('2026-12-26T16:30:00.000Z')), {
    year: 2026, date: '2026-12-27', weekday: 0, minutes: 30,
  })
  assert.equal(beijingParts(at('2026-12-28T01:00:00.000Z')).date, '2026-12-28')
})

test('weekday peak windows are left-closed and right-open in Beijing time', () => {
  assert.equal(phase('2026-12-28T08:59:59.999+08:00'), 'offpeak')
  assert.equal(phase('2026-12-28T09:00:00.000+08:00'), 'peak')
  assert.equal(phase('2026-12-28T11:59:59.999+08:00'), 'peak')
  assert.equal(phase('2026-12-28T12:00:00.000+08:00'), 'offpeak')
  assert.equal(phase('2026-12-28T13:59:59.999+08:00'), 'offpeak')
  assert.equal(phase('2026-12-28T14:00:00.000+08:00'), 'peak')
  assert.equal(phase('2026-12-28T17:59:59.999+08:00'), 'peak')
  assert.equal(phase('2026-12-28T18:00:00.000+08:00'), 'offpeak')
  assert.equal(classifyBeijingTime(at('2026-12-28T10:00:00+08:00')).reason, 'window')
})

test('weekends, legal holidays, and make-up working weekends are off-peak all day', () => {
  assert.equal(phase('2026-12-26T10:00:00+08:00'), 'offpeak') // Saturday
  assert.equal(classifyBeijingTime(at('2026-12-26T10:00:00+08:00')).reason, 'weekend')
  assert.equal(phase('2026-12-27T15:00:00+08:00'), 'offpeak') // Sunday
  assert.equal(classifyBeijingTime(at('2027-02-08T10:00:00+08:00')).reason, 'holiday') // Spring Festival Monday
  assert.equal(phase('2027-02-08T10:00:00+08:00'), 'offpeak')
  assert.equal(phase('2027-06-09T10:00:00+08:00'), 'offpeak') // Dragon Boat Wednesday
  assert.equal(phase('2027-06-08T10:00:00+08:00'), 'peak')
  assert.equal(phase('2027-09-15T10:00:00+08:00'), 'offpeak') // Mid-Autumn Wednesday
  assert.equal(phase('2027-09-16T10:00:00+08:00'), 'peak')
  assert.equal(phase('2026-10-10T10:00:00+08:00'), 'offpeak') // adjusted working Saturday
  assert.equal(classifyBeijingTime(at('2026-10-10T10:00:00+08:00')).reason, 'weekend')
  assert.equal(phase('2026-10-09T10:00:00+08:00'), 'peak')
})

test('next transition crosses off-hours, weekends, and holidays', () => {
  assert.equal(nextTransitionAt(at('2026-12-26T16:45:00+08:00')), at('2026-12-28T09:00:00+08:00'))
  assert.equal(nextTransitionAt(at('2026-12-28T10:00:00+08:00')), at('2026-12-28T12:00:00+08:00'))
  assert.equal(nextTransitionAt(at('2026-12-28T12:00:00+08:00')), at('2026-12-28T14:00:00+08:00'))
  assert.equal(nextTransitionAt(at('2026-12-28T17:59:59.999+08:00')), at('2026-12-28T18:00:00+08:00'))
  assert.equal(nextTransitionAt(at('2026-12-28T09:00:00+08:00')), at('2026-12-28T12:00:00+08:00'))
  assert.equal(nextTransitionAt(at('2027-02-05T10:00:00+08:00')), at('2027-02-15T09:00:00+08:00'))
  assert.equal(nextTransitionAt(at('2027-06-09T10:00:00+08:00')), at('2027-06-10T09:00:00+08:00'))
  assert.equal(nextTransitionAt(at('2026-12-25T18:01:00+08:00')), at('2026-12-28T09:00:00+08:00'))
})

test('official DeepSeek CNY rates: flash and pro, with peak exactly twice off-peak', () => {
  const millionEach = { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 1_000_000 }
  assert.equal(PEAK_MULTIPLIER, 2)
  assert.deepEqual(OFFICIAL_PROVIDERS, ['deepseek-account', 'deepseek-official'])
  assert.equal(priceNormalizedUsage('flash', millionEach, 'offpeak'), 5_020_000_000)
  assert.equal(priceNormalizedUsage('flash', millionEach, 'peak'), 10_040_000_000)
  assert.equal(priceNormalizedUsage('pro', millionEach, 'offpeak'), 18_150_000_000)
  assert.equal(priceNormalizedUsage('pro', millionEach, 'peak'), 36_300_000_000)
  assert.equal(priceNormalizedUsage('flash', millionEach, 'peak'), 2 * priceNormalizedUsage('flash', millionEach, 'offpeak'))
})

test('cache-hit, cache-miss, output, and cache-write buckets are priced separately', () => {
  assert.equal(priceNormalizedUsage('flash', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }, 'offpeak'), 20_000_000)
  assert.equal(priceNormalizedUsage('pro', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000 }, 'peak'), 300_000_000)
  assert.equal(priceNormalizedUsage('flash', { inputTokens: 1_000_000, outputTokens: 0 }, 'offpeak'), 1_000_000_000)
  assert.equal(priceNormalizedUsage('flash', { inputTokens: 0, outputTokens: 1_000_000 }, 'offpeak'), 4_000_000_000)
  // DeepSeek has no separate cache-write tier; it uses the cache-miss input rate here.
  assert.equal(priceNormalizedUsage('flash', { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 }, 'offpeak'), 1_000_000_000)
})

test('pricing uses the request start time, not the assistant message completion time', () => {
  const usage = { inputTokens: 1_000_000, outputTokens: 0 }
  assert.equal(priceUsageAt('deepseek-account', 'deepseek-flash', usage, at('2026-12-28T08:59:59.900+08:00')), 1_000_000_000)
  assert.equal(priceUsageAt('deepseek-official', 'deepseek-v4-pro', usage, at('2026-12-28T17:59:59.900+08:00')), 9_000_000_000)
  assert.equal(priceUsageAt('deepseek-official', 'deepseek-v4-pro', usage, at('2026-12-28T18:00:00.000+08:00')), 4_500_000_000)
})

test('only documented official routes are priced; third-party relays and unknown models are not guessed', () => {
  const usage = { inputTokens: 1_000_000, outputTokens: 0 }
  assert.equal(getModelFamily('deepseek-account', 'deepseek-flash'), 'flash')
  assert.equal(getModelFamily('deepseek-official', 'deepseek-v4-pro'), 'pro')
  assert.equal(getModelFamily('deepseek-official', 'deepseek-v4-flash'), 'flash')
  assert.equal(getModelFamily('deepseek-official', 'deepseek-v4-flash-vision-exp'), 'flash')
  assert.equal(getModelFamily('deepseek-official', 'DeepSeek-Flash'), 'flash')
  assert.equal(getModelFamily('aliyun300', 'deepseek-v4.1-flash-1214'), null)
  assert.equal(getModelFamily('deepseek-account', 'deepseek-next'), null)
  assert.equal(priceUsageAt('aliyun300', 'deepseek-v4.1-flash-1214', usage, at('2026-12-28T10:00:00+08:00')), null)
  assert.equal(priceUsageAt('deepseek-account', 'deepseek-next', usage, at('2026-12-28T10:00:00+08:00')), null)
})

test('invalid usage is rejected rather than producing a negative or unsafe amount', () => {
  assert.equal(priceNormalizedUsage('flash', { inputTokens: -1, outputTokens: 0 }, 'offpeak'), null)
  assert.equal(priceNormalizedUsage('flash', { inputTokens: 1.5, outputTokens: 0 }, 'offpeak'), null)
  assert.equal(priceNormalizedUsage('flash', { inputTokens: 1, outputTokens: 0, cacheReadTokens: NaN }, 'offpeak'), null)
  assert.equal(priceNormalizedUsage('flash', null, 'offpeak'), null)
  assert.equal(priceNormalizedUsage('unknown', { inputTokens: 1, outputTokens: 0 }, 'offpeak'), null)
})

test('a small test-only timezone sample still gives the same phases at UTC instants', () => {
  for (const instant of ['2026-12-28T00:59:59Z', '2026-12-28T01:00:00Z', '2026-12-28T04:00:00Z', '2026-12-28T06:00:00Z']) {
    const expected = instant === '2026-12-28T01:00:00Z' || instant === '2026-12-28T06:00:00Z' ? 'peak' : 'offpeak'
    assert.equal(classifyBeijingTime(Date.parse(instant)).phase, expected)
  }
})
