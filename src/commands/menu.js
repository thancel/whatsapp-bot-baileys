import { runtime } from '../lib/utils.js'

const CATEGORY_ORDER = ['Umum', 'Media', 'Utilitas', 'Economy', 'Game', 'Grup', 'Owner']

export default {
  name: 'menu',
  aliases: ['help', 'bantuan'],
  category: 'Umum',
  description: 'Tampilkan daftar perintah',
  async run(ctx) {
    const unique = [...new Set(ctx.commands.values())]
    const categories = new Map()

    for (const command of unique) {
      const category = command.category || 'Lainnya'
      if (!categories.has(category)) categories.set(category, [])
      categories.get(category).push(command)
    }

    const sortedCategories = [...categories.keys()].sort((a, b) => {
      const indexA = CATEGORY_ORDER.indexOf(a)
      const indexB = CATEGORY_ORDER.indexOf(b)
      return (indexA === -1 ? 99 : indexA) - (indexB === -1 ? 99 : indexB)
    })

    const prefixList = ctx.config.prefixes?.length ? ctx.config.prefixes.join(' ') : ctx.prefix
    const lines = [
      `╭━━〔 *${ctx.config.botName}* 〕━━⬣`,
      `┃ Halo! 👋`,
      `┃ Prefix  : *${prefixList}*`,
      `┃ Command : *${unique.length}*`,
      `╰━━━━━━━━━━━━━━━━━━⬣`,
    ]

    for (const category of sortedCategories) {
      lines.push('', `*${category.toUpperCase()}*`)
      for (const command of categories.get(category)) {
        lines.push(`  ${ctx.prefix}${command.name} — ${command.description || 'Tanpa deskripsi'}`)
      }
    }

    lines.push('', `⏱️ Uptime: ${runtime()}`)
    await ctx.reply(lines.join('\n'))
  },
}
