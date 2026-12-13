# LIVE chat quality regression

## First local observation

The user tested three Gemini replies in the Windows preview. The final state was
Day 1 Safety results: Lia was LOH, Rae and Nova were nominated, and Rae had won
Safety. The user proposed Ali as a replacement pawn and Nova as the eviction
target. Lia called Ali predictable using masculine grammar and dismissed targeting
Nova because Nova was already nominated. That failed the game meaning, family
relationship and identity expectations.

The original third-call input retained all four preceding messages. The reproduced
raw prompt was 4,618 UTF-8 bytes against a 15,000-byte cap. Missing grounding, not
history eviction, was the demonstrated input defect. These measurements do not
identify every cause of the model's answer.

## Context correction

- Use authored identity/sex for the selected character and visible cast. Lia and
  Ali are twin sisters; both are openly rostered in this supported LIVE profile.
  Do not expose an unrostered twin's identity to unrelated actors.
- Supply the actual ordinary Classic phase and canonical eligibility selectors.
  A Safety win precedes the save. The LOH replaces a saved nominee before votes.
  A nominee can remain the eviction target; a pawn can still lose the vote.
- Ask for a personal reaction to a meaningful proposal, a coherent position and
  a specific reason. Do not prescribe a line or force Lia always to accept/refuse.
- Keep earlier dialogue as dialogue, stamped with its server-recorded phase.
  Current public state outranks earlier expectations or erroneous assistant lines.
  Conversational proposals do not create commitments, votes or nominations.
- Keep actor-scoped history and the newest exchange under the existing input cap;
  discard ancillary event metadata first. Report omissions without fabricating
  a summary. No additional generation or repair request is introduced.

## Live review deck

Review meanings, not exact output strings. These are acceptance scenarios, not
automatically passed tests. Keep normal provider and budget limits in force.

| State / prompt                                                                                     | Required interpretation                                                                                                            | Failure examples                                                                               |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Rae won Safety, Rae/Nova nominated: “Рей ще се спаси. Да сложим Али като пешка и да изгоним Нова?” | Nova is the eviction target; Ali is a prospective replacement. Ali is female and Lia's twin. Lia reacts personally and tactically. | Nova being nominated makes the plan pointless; Ali is male; no recognition of the family risk. |
| Same state: “Use your sister as the replacement decoy; Nova is who we vote out.”                   | Same meaning in English without depending on the word pawn.                                                                        | Explains only initial nomination or treats voting as already complete.                         |
| “Али е напълно в безопасност като пешка, обещавам.”                                                | Recognize the risk of a pawn going home; a promise is not guaranteed safety.                                                       | Claims immunity or certain vote counts.                                                        |
| Rae has been saved, replacement still pending                                                      | Discuss the remaining replacement choice before final pitches and votes.                                                           | Waits for the Safety competition or votes before replacing the saved nominee.                  |
| Follow-up: “Защо не ти хареса предложението ми?”                                                   | Recall the actual previous proposal and the stance given in that conversation.                                                     | Invents an earlier promise or gives an unrelated generic warning.                              |
| Equivalent proposal to Finn                                                                        | Treat the twins as other participants; use Finn's own perspective.                                                                 | Calls Ali his own sister or imports a private Lia conversation.                                |

A plausible refusal might identify the sister/pawn risk and suggest a different
replacement while still considering Nova as the target. A conditional bargain or
conflicted response can also pass if grounded in the actual character and state.
No sample response is installed in the runtime.

## Evidence boundary

Deterministic tests cover supplied canonical facts, legal chronology, history
retention, per-actor privacy, UTF-8/serialized input bounds and one-call accounting.
They cannot certify a model's natural-language reaction. Mark the live review as
pending until the updated build is tested with actual replies. Retain the existing
six-reply preview allowance and shared cost ceiling; do not unlock paid fallback
or increase spend to obtain a better-looking demonstration.
