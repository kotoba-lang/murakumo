import type { GapStatus } from "./types.mts";

/** Gap per status: 0 = nothing left to do, 1 = all of it. Conflicting counts as missing and is flagged apart. */
export const GAP_SCORE: Record<GapStatus, number> = { met: 0, partial: 0.5, missing: 1, conflicting: 1 };
