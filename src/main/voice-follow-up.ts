import type { AudioSource } from '../shared/conversation'

/**
 * 语音自动追问: when what the other side said becomes a follow-up. It only
 * decides; the words stay in the transcript until an answer to them shows, and
 * shortcuts.ts sends them. One flag is all it remembers: whether something
 * worth answering is still waiting.
 */
export interface VoiceFollowUpHost {
  /** Whether a sentence of the other side asks for an answer, the switch being on */
  worthAnswering(text: string): boolean
  /**
   * Whether a follow-up may go out now: not while an answer streams or a
   * screenshot is on its way, unless the stream is a follow-up of ours that has
   * shown nothing yet
   */
  canSend(): boolean
  /** Send everything waiting as one follow-up, replacing one that has shown nothing */
  send(): void
}

export function createVoiceFollowUp(host: VoiceFollowUpHost) {
  let waiting = false

  function trySend(): void {
    if (!waiting || !host.canSend()) return
    waiting = false
    host.send()
  }

  return {
    /** A finished sentence; the user's own speech never asks for anything */
    heard(text: string, source: AudioSource): void {
      if (source !== 'system' || !host.worthAnswering(text)) return
      waiting = true
      trySend()
    },
    /** What stood in the way is over: an answer ended or a capture came to nothing */
    resume: trySend,
    /** A follow-up of ours lost to a typed question: its words still wait */
    keep(): void {
      waiting = true
    },
    /**
     * Nothing waits any more: the words went with a screenshot or were cleared,
     * the page was left, the switch turned off, or the request failed (no retry)
     */
    drop(): void {
      waiting = false
    }
  }
}
