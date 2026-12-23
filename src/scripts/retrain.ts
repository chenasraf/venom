/**
 * Rebuilds the MegaHAL brain from the full message history of every channel the bot chats in.
 *
 * Usage: pnpm retrain [--refetch] [--order N] [--history FILE] [--out FILE]
 *
 * Messages are fetched once into the history file; later runs train from that file unless
 * `--refetch` is passed, so trying a different order doesn't hit Discord again. Stop the bot
 * first: it saves its in-memory brain on shutdown and would overwrite the new one.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import Discord, { ChannelType, Client, GatewayIntentBits, PermissionsBitField } from 'discord.js'
import MegaHAL from 'megahal.js'
import { COMMAND_TRIGGERS, DISCORD_TOKEN } from '@/env'
import { logger } from '@/core/logger'
import { chatInput } from '@/lib/chat-input'
import { MEGAHAL_OPTIONS } from '@/lib/megahal-options'
import { isWhitelisted } from '@/lib/whitelist'
import '@/lib/venom-personality'

type HistoryChannel = Discord.TextChannel | Discord.NewsChannel | Discord.AnyThreadChannel

const { values: args } = parseArgs({
  options: {
    refetch: { type: 'boolean', default: false },
    order: { type: 'string' },
    history: { type: 'string', default: path.resolve(process.cwd(), 'data', 'history.txt') },
    out: { type: 'string', default: path.resolve(process.cwd(), 'data', 'brain.dat') },
  },
})

async function exists(file: string) {
  return fs.access(file).then(
    () => true,
    () => false,
  )
}

function canRead(channel: HistoryChannel, me: Discord.GuildMember) {
  return channel
    .permissionsFor(me)
    ?.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.ReadMessageHistory])
}

async function listChannels(guild: Discord.Guild): Promise<HistoryChannel[]> {
  const channels = [...(await guild.channels.fetch()).values()].filter(
    (c): c is Discord.TextChannel | Discord.NewsChannel =>
      c?.type === ChannelType.GuildText || c?.type === ChannelType.GuildAnnouncement,
  )
  const threads: HistoryChannel[] = [
    ...(await guild.channels.fetchActiveThreads()).threads.values(),
  ]
  for (const channel of channels) {
    let before: string | undefined
    while (true) {
      const archived = await channel.threads
        .fetchArchived({ type: 'public', before, limit: 100 })
        .catch(() => null)
      if (!archived?.threads.size) break
      threads.push(...archived.threads.values())
      if (!archived.hasMore) break
      before = archived.threads.last()!.id
    }
  }
  return [...channels, ...threads]
}

function toLines(message: Discord.Message): string[] {
  if (message.author.bot || message.system) return []
  if (COMMAND_TRIGGERS.some((prefix) => message.content.startsWith(prefix))) return []
  return chatInput(message)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

async function fetchChannel(channel: HistoryChannel, out: fs.FileHandle): Promise<number> {
  let before: string | undefined
  let messages = 0
  while (true) {
    const batch = await channel.messages.fetch({ limit: 100, before, cache: false })
    if (!batch.size) break
    const lines: string[] = []
    for (const message of batch.values()) lines.push(...toLines(message))
    if (lines.length) await out.write(lines.join('\n') + '\n')
    messages += batch.size
    before = batch.lastKey()
    if (messages % 5000 === 0) logger.log(`  #${channel.name}: ${messages} messages so far`)
  }
  return messages
}

async function fetchHistory(file: string) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  })
  await client.login(DISCORD_TOKEN)
  await new Promise<void>((resolve) => client.once(Discord.Events.ClientReady, () => resolve()))

  await fs.mkdir(path.dirname(file), { recursive: true })
  const tmp = file + '.partial'
  const out = await fs.open(tmp, 'w')
  try {
    for (const guild of client.guilds.cache.values()) {
      const me = await guild.members.fetchMe()
      for (const channel of await listChannels(guild)) {
        if (!canRead(channel, me)) continue
        if (!(await isWhitelisted('chat', guild, channel))) continue
        logger.log(`Fetching ${guild.name} #${channel.name}`)
        const count = await fetchChannel(channel, out)
        logger.log(`  #${channel.name}: ${count} messages`)
      }
    }
  } finally {
    await out.close()
    await client.destroy()
  }
  await fs.rename(tmp, file)
}

async function run() {
  if (args.refetch || !(await exists(args.history!))) {
    await fetchHistory(args.history!)
  } else {
    logger.log('Using cached history from', args.history, '(pass --refetch to fetch again)')
  }

  const options = { ...MEGAHAL_OPTIONS, ...(args.order ? { order: Number(args.order) } : {}) }
  logger.log('Training with order', options.order)
  let start = Date.now()
  const megahal = new MegaHAL(options)
  await megahal.train(args.history!)
  logger.log(
    `Trained in ${Math.round((Date.now() - start) / 1000)}s:`,
    megahal.mapLength(megahal.dictionary),
    'symbols,',
    megahal.mapLength(megahal.brain),
    'contexts',
  )

  if (await exists(args.out!)) {
    const backup = `${args.out}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`
    await fs.copyFile(args.out!, backup)
    logger.log('Backed up previous brain to', backup)
  }

  start = Date.now()
  if (!(await megahal.save(args.out!))) throw new Error('Failed to save brain')
  logger.log('Saved brain to', args.out, `in ${Math.round((Date.now() - start) / 1000)}s`)

  megahal.learning = false
  for (const input of ['hello', 'what do you think about music?', 'who are you?']) {
    logger.log(`> ${input}\n  ${megahal.reply(input)}`)
  }
}

run()
  .then(() => process.exit(0))
  .catch((error) => {
    logger.error(error)
    process.exit(1)
  })
