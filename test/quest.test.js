import assert from 'node:assert/strict'
import questCmd from '../src/commands/quest.js'

const progress = { period: 1, work: 1, fish: 1, game: 1, claimed: false }
const prevFetch = globalThis.fetch
const calls = []
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), body: JSON.parse(init.body) })
  const path = String(url)
  if (path.includes('get_economy_quest')) return new Response(JSON.stringify(progress), { status: 200 })
  if (path.includes('claim_economy_quest')) {
    const done = progress.work >= 1 && progress.fish >= 2 && progress.game >= 3
    return new Response(
      JSON.stringify(done ? { ok: true, reward: 75_000, balance: 175_000 } : { ok: false, reason: 'INCOMPLETE', balance: 100_000 }),
      { status: 200 },
    )
  }
  return new Response('Not found', { status: 404 })
}

const config = { supabaseUrl: 'https://sb.test', supabaseKey: 'k' }
const texts = []
const ctx = {
  config,
  args: [],
  prefix: '!',
  sender: '628111@s.whatsapp.net',
  senderNumber: '628111',
  msg: { pushName: 'Budi' },
  logger: { warn() {} },
  reply: async (content) => texts.push(typeof content === 'string' ? content : content.text),
}

try {
  await questCmd.run(ctx)
  assert.match(texts.at(-1), /\*1\/1\*/)
  assert.match(texts.at(-1), /\*1\/2\*/)

  ctx.args = ['claim']
  await questCmd.run(ctx)
  assert.match(texts.at(-1), /belum selesai/)

  progress.fish = 2
  progress.game = 3
  await questCmd.run(ctx)
  assert.match(texts.at(-1), /Rp75\.000/)
  assert.equal(calls.at(-1).body.p_reward, 75_000)
  assert.equal(calls.at(-1).body.p_fish_target, 2)
} finally {
  globalThis.fetch = prevFetch
}

console.log('quest ok')
