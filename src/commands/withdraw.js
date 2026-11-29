import { economyErrorMessage } from '../lib/economy.js'
import { handleWithdraw } from './bank.js'

export default {
  name: 'withdraw',
  aliases: ['wd', 'tarik'],
  category: 'Economy',
  description: 'Tarik saldo dari bank ke tunai',
  cooldown: 3,
  async run(ctx) {
    try {
      return await handleWithdraw(ctx, (ctx.args[0] || '').trim())
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal tarik saldo dari bank')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
