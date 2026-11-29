import { jidToNumber } from '../lib/utils.js'

export default {
  name: 'owner',
  aliases: ['creator'],
  category: 'Umum',
  description: 'Tampilkan kontak owner bot',
  async run(ctx) {
    const numbers = ctx.config.ownerNumbers.length
      ? ctx.config.ownerNumbers
      : [jidToNumber(ctx.botJid)]

    const contacts = numbers.map((number, index) => ({
      vcard: [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `FN:Owner ${numbers.length > 1 ? index + 1 : 'Bot'}`,
        `TEL;type=CELL;type=VOICE;waid=${number}:+${number}`,
        'END:VCARD',
      ].join('\n'),
    }))

    await ctx.sock.sendMessage(
      ctx.chat,
      { contacts: { displayName: 'Owner Bot', contacts } },
      { quoted: ctx.msg },
    )
  },
}
