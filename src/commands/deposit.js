import { economyErrorMessage } from '../lib/economy.js'
import { handleDeposit } from './bank.js'

export default {
  name: 'deposit',
  aliases: ['depo', 'setor', 'simpan'],
  category: 'Economy',
  description: 'Simpan saldo tunai ke bank agar aman dari !rob',
  cooldown: 3,
  async run(ctx) {
    try {
      return await handleDeposit(ctx, (ctx.args[0] || '').trim())
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal deposit ke bank')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
