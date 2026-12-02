"use client";

import { useCallback } from "react";
import { usePreferences } from "./preferences-provider";

type SoundKind = "click" | "correct" | "wrong" | "xp" | "level" | "orb";

let audioContext: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioContext) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioContext = new Ctor();
  }
  if (audioContext.state === "suspended") void audioContext.resume();
  return audioContext;
}

export function playTone(kind: SoundKind) {
  const ctx = context();
  if (!ctx) return;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  const config: Record<SoundKind, { frequency: number; end: number; duration: number; type: OscillatorType }> = {
    click: { frequency: 420, end: 380, duration: 0.06, type: "triangle" },
    correct: { frequency: 520, end: 780, duration: 0.16, type: "sine" },
    wrong: { frequency: 200, end: 150, duration: 0.18, type: "sawtooth" },
    xp: { frequency: 680, end: 920, duration: 0.18, type: "sine" },
    level: { frequency: 440, end: 1320, duration: 0.42, type: "triangle" },
    orb: { frequency: 760, end: 1080, duration: 0.09, type: "sine" },
  };
  const chosen = config[kind];
  oscillator.type = chosen.type;
  oscillator.frequency.setValueAtTime(chosen.frequency, ctx.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(chosen.end, ctx.currentTime + chosen.duration);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.09, ctx.currentTime + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + chosen.duration);
  oscillator.connect(gain).connect(ctx.destination);
  oscillator.start();
  oscillator.stop(ctx.currentTime + chosen.duration + 0.02);
}

export function useSfx() {
  const { sound } = usePreferences();
  return useCallback(
    (kind: SoundKind) => {
      if (!sound) return;
      playTone(kind);
    },
    [sound],
  );
}
