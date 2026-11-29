import 'dotenv/config'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export const rootDir = path.resolve(__dirname, '..')

const ownerNumbers = (process.env.OWNER_NUMBER || '')
  .split(',')
  .map((value) => value.replace(/\D/g, ''))
  .filter(Boolean)

const prefixes = (process.env.PREFIX || '!,.,/')
  .split(/[\s,]+/)
  .filter(Boolean)

export const config = {
  botName: process.env.BOT_NAME || 'Bot WA',
  prefix: prefixes[0] || '!',
  prefixes: prefixes.length ? prefixes : ['!'],
  ownerNumbers,
  pairingNumber: (process.env.PAIRING_NUMBER || '').replace(/\D/g, ''),
  sessionDir: path.resolve(rootDir, process.env.SESSION_DIR || 'session'),
  commandDir: path.join(rootDir, 'src', 'commands'),
  readMessages: process.env.READ_MESSAGES !== 'false',
  markOnline: process.env.MARK_ONLINE === 'true',
  logLevel: process.env.LOG_LEVEL || 'info',
  aiApiUrl: (process.env.AI_API_URL ?? 'http://192.168.1.254:20128/v1').trim().replace(/\/+$/, ''),
  aiApiKey: (process.env.AI_API_KEY || '').trim(),
  aiModel: (process.env.AI_MODEL || 'bot-tools').trim(),
  supabaseUrl: (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, ''),
  supabaseKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim(),
}
