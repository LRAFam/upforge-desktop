/** Release metadata for the exact bundled trainer artifact; never inferred from a future version. */
export function personalDistanceCapability(pin: { capabilities?: { personalized_distance_v1?: unknown } }): 'v1' | undefined {
  return pin.capabilities?.personalized_distance_v1 === true ? 'v1' : undefined
}

/**
 * "Rematch: the peeks that beat you" needs a trainer that plays a session pack (`moments`) and real enemy paths
 * (trainer docs/drills/rerun_this_death.md). Set `capabilities.rerun_moments_v1` in trainer-version.json when the
 * pinned release has them; an older trainer would only play the first death of the session.
 */
export function rerunMomentsCapability(pin: { capabilities?: Record<string, unknown> }): boolean {
  return pin.capabilities?.rerun_moments_v1 === true
}
