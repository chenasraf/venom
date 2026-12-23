import type { MegaHALOptions } from 'megahal.js/megahal'

/**
 * Options shared by the live bot and the retrain script. `order` is baked into a trained brain, so
 * changing it only takes effect after retraining; the live bot adopts whatever order the loaded
 * brain was trained with.
 */
export const MEGAHAL_OPTIONS: MegaHALOptions = {
  personality: 'venom',
  order: 3,
  scoring: 'c',
  // reply() blocks the event loop for this long, so it only runs when the bot is about to answer.
  timeout: 500,
}
