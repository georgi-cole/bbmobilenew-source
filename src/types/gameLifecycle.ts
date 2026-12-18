// Canonical weekly-game phase list (in execution order)
export type Phase =
  /** One-time opening phase before Day 1 begins. */
  | 'season_start'
  | 'week_start'
  /** Pre-competition TV announcement before the LOH competition begins. */
  | 'loh_comp_announcement'
  | 'loh_comp'
  | 'loh_results'
  /**
   * Democracia twist: active houseguests vote to elect the LOH.
   * Entered instead of loh_comp when Democracia is active for this day.
   * Loops back to itself during ballotage rounds.
   */
  | 'democracia_vote'
  /**
   * Democracia twist: vote results resolved; transitions to social_1.
   * Entered after a winner (single or co-LOH) is determined.
   */
  | 'democracia_results'
  | 'social_1'
  | 'nominations'
  | 'nomination_results'
  /**
   * Pre-veto public save phase (normal weeks only).
   * The public saves one nominee through a contextual audience ballot informed
   * by approval, audience profile, momentum and the current season story,
   * reducing the block from 3 back down to 2 before the veto competition.
   * Skipped transparently during Double Eviction weeks.
   */
  | 'pre_veto_public_save'
  /** Pre-competition TV announcement before the POS competition begins. */
  | 'pos_comp_announcement'
  | 'pos_comp'
  | 'pos_results'
  | 'pos_ceremony'
  | 'pos_ceremony_results'
  | 'social_2'
  | 'live_vote'
  | 'eviction_results'
  | 'week_end'
  /** Special: entered from pos_results when aliveCount === 4 (skips ceremony). */
  | 'final4_eviction'
  /** Special: entered after Final 4 eviction; announces the Final 3. */
  | 'final3'
  /** Final 3 Part 1: all 3 houseguests compete; winner advances to Part 3. */
  | 'final3_comp1'
  /** Minigame sub-phase: human is competing in Final 3 Part 1. */
  | 'final3_comp1_minigame'
  /** Final 3 Part 2: the 2 Part-1 losers compete; winner advances to Part 3. */
  | 'final3_comp2'
  /** Minigame sub-phase: human is competing in Final 3 Part 2. */
  | 'final3_comp2_minigame'
  /** Final 3 Part 3: Part-1 winner vs Part-2 winner → Final LOH crowned. */
  | 'final3_comp3'
  /** Minigame sub-phase: human is competing in Final 3 Part 3. */
  | 'final3_comp3_minigame'
  /** Final LOH evicts one of the 2 remaining houseguests directly (no vote). */
  | 'final3_decision'
  /** Intermediate: announcement modal shown before the jury cinematic intro. */
  | 'jury_announcement'
  /** Intermediate: cinematic juror intro sequence before jury voting begins. */
  | 'jury_cinematic'
  /** Jury phase: the Final 2 faces the jury for votes; finale overlay active. */
  | 'jury'

export type CupidArrowStatus = 'inactive' | 'scheduled' | 'active' | 'broken'
export type VoxPopuliStatus = 'inactive' | 'scheduled' | 'active' | 'complete'
