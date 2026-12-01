"use client";

// CafePulse notification alert sounds — pure Web Audio API, zero external
// assets (works offline, no autoplay-blocked <audio> elements, no downloads).
//
// Two distinct, SHORT, non-intrusive tones (each ≤ 1.2s):
//   "action" — pleasant upbeat double-chime (new order, order ready, bill
//              request, smart suggestions): two ascending sine notes.
//   "urgent" — soft alert pulse (low/out-of-stock, high waste, idle table,
//              trial expiring): three gentle triangle-wave pulses.
//
// Browser autoplay policy: an AudioContext can only start after a user
// gesture. `primeAudioContext()` is called once on app mount and attaches
// one-time listeners for the first pointer/keyboard interaction — after that
// every chime plays instantly. If the context is still locked when a
// notification arrives (the user truly never interacted), the chime is
// skipped silently — a notification must never crash or block the UI.

import type { NotificationSoundKind } from "@/lib/types";

let ctx: AudioContext | null = null;
let primed = false;

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    // A suspended context (created before any gesture) is unlocked by the
    // first interaction; try to resume opportunistically.
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
    return ctx;
  } catch {
    return null;
  }
}

/**
 * Unlocks the AudioContext on the FIRST user gesture (pointer or key).
 * Call once from the notification provider's mount. Safe to call repeatedly.
 */
export function primeAudioContext(): void {
  if (primed || typeof window === "undefined") return;
  primed = true;
  const unlock = () => {
    const audio = ensureContext();
    if (audio && audio.state === "suspended") {
      void audio.resume().catch(() => {});
    }
  };
  window.addEventListener("pointerdown", unlock, { once: true, passive: true });
  window.addEventListener("keydown", unlock, { once: true, passive: true });
}

/** Plays one soft sine note with a click-free exponential envelope. */
function tone(
  audio: AudioContext,
  freq: number,
  startAt: number,
  duration: number,
  peak: number,
  type: OscillatorType = "sine"
): void {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(freq, startAt);
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peak, startAt + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.02);
}

/**
 * Plays the alert chime for a notification kind. Returns false when the
 * browser is still autoplay-locked (nothing played — never throws).
 */
export function playNotificationChime(kind: NotificationSoundKind): boolean {
  try {
    const audio = ensureContext();
    if (!audio || audio.state !== "running") return false;
    const at = audio.currentTime;
    if (kind === "urgent") {
      // Soft alert pulse: three short triangle-wave beeps (~0.85s total).
      for (let i = 0; i < 3; i++) {
        tone(audio, 587.33, at + i * 0.26, 0.16, 0.09, "triangle");
      }
    } else {
      // Pleasant upbeat double-chime: E5 → A5 (~0.55s total).
      tone(audio, 659.25, at, 0.2, 0.1);
      tone(audio, 880.0, at + 0.18, 0.28, 0.1);
    }
    return true;
  } catch {
    return false;
  }
}
