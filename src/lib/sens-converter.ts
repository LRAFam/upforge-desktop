/**
 * sens-converter.ts
 * "I play CS2 at 1.2 with an 800 DPI mouse" → the sensitivity that turns the trainer's camera the same distance
 * per hand movement, in the trainer game's numbers at the trainer DPI.
 *
 * Every game turns the camera by sensitivity × yaw degrees per mouse count (TRAINER_GAME_YAW, the trainer's own
 * MouseSensitivity.gd numbers): Valorant 0.07, CS2 0.022 (its `m_yaw` default), Overwatch 2 0.0066 — the values public
 * sensitivity converters use (e.g. csdb.gg/sensitivity-converter, recharge.com's converter); Apex Legends runs on
 * Source's 0.022; Deadlock is 0.044 (Deadlock sens = CS2 sens / 2).
 * With mouse counts per inch = DPI, one 360° turn takes 360 / (sens × yaw × DPI) inches.
 */
import { TRAINER_GAME_YAW, type TrainerGame } from './trainer-games'

const CM_PER_INCH = 2.54

/** Centimetres of mouse travel for one full turn. Null for a value that cannot turn the camera. */
export function cmPer360(sensitivity: number, game: TrainerGame, dpi: number): number | null {
  const per = sensitivity * TRAINER_GAME_YAW[game] * dpi
  if (!Number.isFinite(per) || per <= 0) return null
  return Math.round((360 / per) * CM_PER_INCH * 10) / 10
}

/**
 * The sensitivity in `to`'s numbers at `toDpi` that turns as far per centimetre as `sensitivity` in `from` at `fromDpi`.
 * Null when any input is missing or not positive.
 */
export function convertSensitivity(sensitivity: number, from: TrainerGame, fromDpi: number, to: TrainerGame, toDpi: number): number | null {
  const ok = (n: number) => Number.isFinite(n) && n > 0
  if (![sensitivity, fromDpi, toDpi].every(ok)) return null
  const out = (sensitivity * TRAINER_GAME_YAW[from] * fromDpi) / (TRAINER_GAME_YAW[to] * toDpi)
  return Math.round(out * 1000) / 1000
}
