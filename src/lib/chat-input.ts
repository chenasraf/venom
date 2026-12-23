import Discord from 'discord.js'
import { CHAT_TRIGGERS } from '@/env'
import { replaceUserMentions } from '@/utils/discord_utils'

const URL_REGEX = /\bhttps?:\/\/\S+/gi
const CUSTOM_EMOJI_REGEX = /<a?:(\w+):\d+>/g
const CHANNEL_MENTION_REGEX = /<#\d+>/g

/**
 * Turns a Discord message into the text MegaHAL learns from: chat triggers stripped, user mentions
 * replaced by names, and links, channel mentions and emoji IDs removed so they don't end up as
 * words in the brain.
 */
export function chatInput(message: Discord.Message): string {
  const unprefixed = CHAT_TRIGGERS.reduce(
    (msg, trigger) =>
      msg.toLowerCase().startsWith(trigger.toLowerCase()) ? msg.substring(trigger.length) : msg,
    message.content,
  )
  return replaceUserMentions(message, unprefixed)
    .replace(URL_REGEX, '')
    .replace(CHANNEL_MENTION_REGEX, '')
    .replace(CUSTOM_EMOJI_REGEX, ':$1:')
    .trim()
}
