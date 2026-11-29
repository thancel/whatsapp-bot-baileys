import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Muat semua file di folder commands.
 * Setiap file mengekspor default objek command:
 * { name, aliases, category, description, groupOnly, ownerOnly, adminOnly, botAdminRequired, run }
 */
export async function loadCommands(dir, logger) {
  const commands = new Map()

  if (!fs.existsSync(dir)) {
    logger?.warn(`Folder command tidak ditemukan: ${dir}`)
    return commands
  }

  const files = fs.readdirSync(dir).filter((file) => file.endsWith('.js')).sort()

  for (const file of files) {
    try {
      const module = await import(pathToFileURL(path.join(dir, file)).href)
      const command = module.default

      if (!command?.name || typeof command.run !== 'function') {
        logger?.warn(`Lewati ${file}: tidak mengekspor default { name, run }`)
        continue
      }

      for (const name of [command.name, ...(command.aliases || [])]) {
        const key = String(name).toLowerCase()
        if (commands.has(key)) {
          logger?.warn(`Alias "${key}" di ${file} sudah dipakai, dilewati`)
          continue
        }
        commands.set(key, command)
      }
    } catch (error) {
      logger?.error(`Gagal memuat command ${file}: ${error.message}`)
    }
  }

  return commands
}
