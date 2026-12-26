/**
 * Host 半部：只注册可从会话日志重放的费用投影。
 * 余额由 Client 通过现有的账号 Remote 读取，本插件不接触凭据。
 */

import { costProjectionDefinition } from './lib/projection.js'

export const inject = ['sessionProjections']

export async function apply(ctx) {
  await ctx.sessionProjections.register(costProjectionDefinition)
}
