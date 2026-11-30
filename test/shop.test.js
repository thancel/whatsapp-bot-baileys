import assert from 'node:assert/strict'

let luckUses = 0
const prevFetch = globalThis.fetch
globalThis.fetch = async (url, init) => {
  const s = String(url)
  if (s.includes('/rpc/use_economy_item')) {
    const body = JSON.parse(init.body)
    if (body.p_item_id === 'boost_loan') {
      return new Response(JSON.stringify({ ok: true, item_id: 'boost_loan', loan_boost: 0, loan_boost_active: true }), { status: 200 })
    }
    luckUses += 8
    return new Response(JSON.stringify({ ok: true, item_id: 'boost_luck', luck_charges: 19, luck_active_uses: luckUses }), { status: 200 })
  }
  if (s.includes('economy?player_id=')) {
    return new Response(
      JSON.stringify([{ player_id: '628111', balance: 500_000, bank_balance: 0, loan_boost: 1, luck_charges: 20, rod_tier: 1, padlocks: 0 }]),
      { status: 200 },
    )
  }
  return new Response('[]', { status: 200 })
}

const { SHOP_ITEMS, findShopItem, LUCK_WIN_PCT, LOAN_BOOST_MULT } = await import('../src/lib/economy.js')
const shopCmd = (await import('../src/commands/shop.js')).default
const useCmd = (await import('../src/commands/use.js')).default

const texts = []
const ctx = (args = []) => ({
  config: { supabaseUrl: 'https://sb.test', supabaseKey: 'k' },
  args,
  prefix: '!',
  sender: '628111@s.whatsapp.net',
  senderNumber: '628111',
  msg: { pushName: 'Budi' },
  logger: { warn() {} },
  reply: async (c) => texts.push(typeof c === 'string' ? c : c.text),
})

try {
  const loan = findShopItem('loan')
  const luck = findShopItem('luck')
  assert.equal(loan.id, 'boost_loan')
  assert.equal(loan.price, 250_000)
  assert.equal(luck.id, 'boost_luck')
  assert.equal(luck.price, 100_000)
  assert.equal(SHOP_ITEMS.find((i) => i.id === 'padlock').price, 55_000)
  assert.equal(SHOP_ITEMS.find((i) => i.id === 'rod_3').price, 487_500)

  await shopCmd.run(ctx())
  assert.match(texts.at(-1), /TOKO ELIT/)
  assert.match(texts.at(-1), /!use loan/)

  await useCmd.run(ctx(['loan']))
  assert.match(texts.at(-1), /BOOST PINJAMAN AKTIF/)
  assert.match(texts.at(-1), /Rp472\.500/)

  assert.equal(LUCK_WIN_PCT, 54.6)
  assert.equal(LOAN_BOOST_MULT, 1.89)

  // Stacking: tiap !use luck nambah 8x main, bukan numpuk persen
  await useCmd.run(ctx(['luck']))
  assert.match(texts.at(-1), /BOOST LUCK AKTIF/)
  assert.match(texts.at(-1), /54\.6%/)
  assert.match(texts.at(-1), /total sisa \*8x\*/)
  await useCmd.run(ctx(['luck']))
  assert.match(texts.at(-1), /total sisa \*16x\*/)
} finally {
  globalThis.fetch = prevFetch
}

console.log('shop ok')
