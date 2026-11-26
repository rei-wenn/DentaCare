// Dr. Quack's live faces: the moods and voice states they show, and the poke
// a click gets back. The face itself is the tooth orb (dr-quack-orb.js),
// drawn once per slot; mood and voice only set data attributes on the slot,
// which dr-quack.css turns into faster light or the amber "needs you" ring.
//
// Moods (data-mood): idle | thinking | working | awaiting_approval | celebrating | alert
// Voice (data-voice, independent of mood): listening | speaking

export const DR_QUACK_MOODS = Object.freeze([
  'idle',
  'thinking',
  'working',
  'awaiting_approval',
  'celebrating',
  'alert',
]);

export const DR_QUACK_VOICE_STATES = Object.freeze(['listening', 'speaking']);

const POKE_CLASS = 'is-poked';
const POKE_MS = 700;

/**
 * Plays the poke once on a face's slot: it squashes and springs, and a
 * ripple rings out. Restarts if clicked again mid-animation.
 */
export function pokeAvatar(target) {
  if (!target?.classList) return;
  target.classList.remove(POKE_CLASS);
  // Force a reflow so a second click restarts the animation.
  void target.offsetWidth;
  target.classList.add(POKE_CLASS);
  clearTimeout(target._dqPokeTimer);
  target._dqPokeTimer = setTimeout(() => target.classList.remove(POKE_CLASS), POKE_MS);
}

/**
 * Sets the voice state ('listening' | 'speaking' | '') on a face's slot;
 * anything else clears it.
 */
export function setAvatarVoiceState(target, voiceState) {
  if (!target?.dataset) return;
  target.dataset.voice = DR_QUACK_VOICE_STATES.includes(voiceState) ? voiceState : '';
}
