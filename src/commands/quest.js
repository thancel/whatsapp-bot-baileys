import {
  claimQuest,
  economyErrorMessage,
  formatRupiah,
  getQuest,
  QUEST_REWARD,
  QUEST_TARGETS,
} from '../lib/economy.js'

const TASKS = [
  { key: 'work', label: 'Kerja 1x', icon: '💼', cmd: 'work' },
  { key: 'fish', label: 'Mancing 2x', icon: '🎣', cmd: 'fish' },
  { key: 'game', label: 'Menang minigame 3x', icon: '🎮', cmd: 'trivia' },
]

function taskLine(task, done, count) {
  return `${done ? '✅' : '⬜'} ${task.icon} ${task.label} — *${Math.min(count, QUEST_TARGETS[task.key])}/${QUEST_TARGETS[task.key]}*`
}

export default {
  name: 'quest',
  aliases: ['misi', 'quests'],
  category: 'Economy',
  description: 'Misi harian: kerja 1x, mancing 2x, menang 3x game → Rp75.000',
  cooldown: 3,
  async run(ctx) {
    const sub = (ctx.args[0] || '').trim().toLowerCase()

    try {
      if (sub === 'claim' || sub === 'klaim' || sub === 'ambil') {
        const res = await claimQuest(ctx)
        if (res.ok) {
          return ctx.reply(
            `🎉 *MISI HARIAN SELESAI!*\n\n➕ Hadiah : *+${formatRupiah(res.reward || QUEST_REWARD)}*\n💵 Saldo  : *${formatRupiah(res.balance)}*`,
          )
        }
        const reason = {
          ALREADY_CLAIMED: 'Hadiah misi hari ini sudah kamu klaim.',
          INCOMPLETE: 'Masih ada misi yang belum selesai.',
          NO_PROGRESS: 'Belum ada progres misi hari ini.',
        }[res.reason]
        return ctx.reply(`❌ ${reason || 'Gagal klaim misi.'}\n💵 Saldo: *${formatRupiah(res.balance)}*`)
      }

      const q = await getQuest(ctx)
      const counts = {
        work: Number(q?.work) || 0,
        fish: Number(q?.fish) || 0,
        game: Number(q?.game) || 0,
      }
      const done = TASKS.every((t) => counts[t.key] >= QUEST_TARGETS[t.key])
      const claimed = Boolean(q?.claimed)

      await ctx.reply(
        [
          '📜 *MISI HARIAN* _(reset 12:00 WIB)_',
          '',
          ...TASKS.map((t) => taskLine(t, counts[t.key] >= QUEST_TARGETS[t.key], counts[t.key])),
          '',
          `🎁 Hadiah : *${formatRupiah(QUEST_REWARD)}*`,
          claimed
            ? '✅ Hadiah hari ini sudah diklaim.'
            : done
              ? `Ketik *${ctx.prefix}quest claim* untuk ambil hadiah.`
              : `Selesaikan semua misi lalu *${ctx.prefix}quest claim*.`,
        ].join('\n'),
      )
    } catch (error) {
      ctx.logger?.warn?.({ err: error }, 'Gagal mengakses quest')
      await ctx.reply(economyErrorMessage(error))
      return 'skip-cooldown'
    }
  },
}
