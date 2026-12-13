# LIVE implementation progress

Branch: `feature/live-mode`. Base: `d1acbc67f5b4877ed40bf7294492839846137da3`.
The full local LIVE season now mounts the ordinary game, alongside the earlier
isolated authority prototype. This is a development playtest, not a store release.

## Unified LIVE conversations — 13 December 2026

The full-season path now uses one social command flow for typed AI proposals,
guided fallback choices and supported Advanced actions. The default LIVE Social
surface contains one conversation and the existing offers; the duplicate action
grid is behind an Advanced control. Ordinary modes retain their normal UI.

LOH questions use the stored nomination plan and per-listener disclosure. Repeated
questions reuse the answer until its decision changes. Accepted target pitches
update the plan revision consumed by the actual ceremony. Relationship context,
shared alliance identities, terms, incoming choices, canonical action results and
delegated tasks are supplied to the model. Provider prose cannot independently
declare success; the validated command's receipt is what the player sees.

Pacts, groups, exact incoming replies, vote commitments and information tasks
produce normal game records and consequences. Meaningful LIVE conversations
count toward social participation. Private ballots settle the human's own vow
without revealing its outcome to other contestants or affecting their promise
reliability scores prematurely. Positive free-chat relationship gains diminish
per NPC/day; actions retain their normal costs and rule checks.

Conversation availability follows the ordinary Social module across active
competition, results, voting and Final Three phases. Replies target 20–45 words
and cannot exceed 60. At provider/quota/budget failure, the same thread exposes
local guided actions without fabricated token usage or a second strategy model.
Conversation records, action IDs and tasks survive the existing LIVE checkpoint.

The follow-up alliance increment exposes native management operations in LIVE,
including officer/member changes, withdrawals, renewals and explicit group swaps.
Alliance group threads use one NPC reply per turn under the existing allowance.
They retain original audiences and shared memories while keeping private threads,
personal commitments and earlier messages from new members separate. Group action
requests use existing consent and authority checks. The additive SQLite migration
preserves old private transcripts and budget records.

The [playtest guide](full-season-playtest.md) includes the screenshot-derived
retest cases. The original local budget ceilings and production release gates
remain in effect. Real Gemini wording and a complete visual playthrough require
the local playtest; automated fixtures do not establish model quality or bill.

## Full-season local integration — 13 December 2026

Start with `Start-LIVE-Season.cmd`, or follow the
[full-season playtest guide](full-season-playtest.md). The new launcher opens the
normal `App` with its real HomeHub, contestant selection, game screen, Social,
minigames, cinematics and existing season lifecycle. LIVE is a pinned Classic
configuration with weekends, Cupid and Vox disabled. It uses the ordinary full
season roster and continues through eliminations, jury and the finale.

The existing game engine owns nominations, Safety, ballots and other formal
actions. The local AI service adds selected-NPC conversations and at most one
NPC-initiated conversation per game day. Validated, bounded replies can change
that NPC's relationship toward the human; the normal strategic engine consumes
those relationships. The unified conversation increment above now translates
supported requests into validated social commands. Formal ceremonies and ballots
remain owned by the normal game engine.

The local gateway persists per-NPC dialogue, exact request receipts and budget
reservations in SQLite outside the repository. Profiles use their normal saves;
Guest gets a separate local LIVE checkpoint. API keys remain in server memory
and must be re-entered after restarting. Switching profiles, providers or browser
sessions does not reset the shared estimated-cost ledger.

The provisional test policy allows 30 replies per in-game day, 200 admitted
requests per season and one initiative per game day, subject to earlier quota or
budget exhaustion. AI admission retains the EUR 0.40 season cap and protected
chat/NPC pools. The local database also imposes a EUR 0.60 cumulative estimated
cap across test seasons. These are conservative accounting limits, not measured
season cost or a sold reply entitlement. Provider errors and exhausted budgets
leave the ordinary game simulation playable through the finale.

Automated coverage includes a complete LIVE run to a resolved winner, launch and
save isolation, phase-scoped relationship receipts, per-NPC context, session
recovery and client/server request guards. A same-process HTTP smoke served the
normal application, its portraits/audio and the later-day chat session route.
No new real-provider call or complete visual browser playthrough was performed
for this increment. The remote browser could not reach the local process.

The server-authoritative purchased-season rollout, account entitlement, measured
provider economics and mobile release remain separate production gates. The
older restricted server fixture below remains useful for those authority tests;
it is no longer the route used for full-season local playtesting.

## Product steering incorporated

- EUR 1.99 retail target; EUR 0.60 service-cost target.
- Protected player chat budget, category-specific simulation, no automatic top-up.
- First LIVE profile has weekends off, pinned for that new season only.
- The sold seasonal reply allowance is now TBD. At six replies/day, 100 requires
  at least 17 eligible conversation days; the no-weekend route must be measured.
- No account is enabled for paid LIVE; no store product, backend deployment,
  TestFlight build or production release is created by this slice.

## Earlier isolated Day 1 authority prototype

The [local chat/playtest screen](local-preview.md) now uses the real shared TV
cabinet, phase chips, roster, control dock and Social panel shell. The standalone
technical dashboard has been removed. Free-text chat opens from Social or a
contestant portrait; API-key configuration lives only in local Settings. No key is
required to enter or inspect the game UI. The normal Social controller keeps its
existing behavior while both modes share presentation components.

The isolated browser store contains only acknowledged public server state. It
blocks ordinary game actions/thunks and does not start local game controllers,
autosave, authentication, ads or an automatic advance. Keys are not stored in
browser state/storage. Paid calls and game commands occur only after explicit
user intent, with exact-body retries and stale-response guards.

The bounded Gemini and OpenAI adapters and local memory-only key entry are prepared.
Fresh unconfigured Settings offer Gemini for an eligible Free Tier project; the
existing OpenAI option remains available. Provider switching preserves the shared
process budget and reply allowance, and quota failures do not switch to a paid
provider. The Gemini estimate conservatively includes candidate and thinking
tokens at paid text rates, even if the user's Google project is free.

The user connected the existing Gemini key locally and tested three replies.
The visible third reply failed the pawn/eviction-target distinction, Lia/Ali's
family relationship and Ali's gender. A reproduction confirmed all four earlier
messages were still in the prompt. Character identity/known family facts,
phase-specific rules, timestamped conversation and history retention are now
included for retesting. No post-fix live model-quality pass is claimed; mock
transport tests do not establish response quality, latency or actual season cost.
Chat reads the NPC's character and permitted context; game actions still require
the explicit buttons. The SQLite-backed eight-player fixture starts at `social_1`
with a preselected LOH and stops at Day 2 `week_start` (or Day 1 wrap after a human
exit). This remains a separate development entry, not a production mobile LIVE
selector or a full cinematic integration.

The next product test repeats the [chat quality scenarios](chat-quality.md) on
the updated local branch. The user runs the preview on Windows; BrowserPair has
observed the real Social conversation there. Component integration and
same-process HTTP checks cover the UI/bridge; that observation does not establish
complete mobile or production visual parity.

The existing shared Reality engine executes a real protection action with a
commitment, resource debit/outcome effect and receipt in a plain backend process.
A transactional SQLite service now persists the authority, financial ledger and
restricted social window. Independent processes cannot apply an action twice or
reserve beyond the same pool. Restart recovery preserves promises, relationships,
RNG, receipts and unknown charges. A closed window records private canonical
nomination weights and rejects new actions. A fresh v2 Day 1 profile now consumes
that handoff through real nomination preparation and the initial nomination result,
including the human LOH decision, promises, alliance consequences and public reveal.
An explicit v3 promotion now continues through post-nomination social, the existing
RPS tournament, ordinary Safety decisions, replacement nominations and `social_2`.
The server validates each human competition move and persists the actual result.
Explicit v4 promotion consumes the closed `social_2` checkpoint, generates legal
private AI ballots, waits for an eligible human vote and reveals the aggregate
result. A separate confirmation commits the computed first exit and preserves the
season for reads and receipt replay. V4 stops at committed `eviction_results`,
with seven contestants remaining. Explicit v5 promotion now settles Day 1 and
archives its Pulse, then begins Day 2 for a surviving human. Shared ambient
relationships, moods, day resets and inactive-AI retention match Classic. The
new stopping point is `week_start`, before the next LOH competition or social
Energy allowance. Human first exits finish at `week_end` with their archived day.

A disabled request adapter verifies tokens via Supabase getUser, restricts access
to the owning allowlisted account and returns only explicit player views. Its tests
use a mocked Auth transport; no real account or deployed route has been enabled.
Shared projection/bias functions and state types were separated from browser/store
imports while preserving their existing public APIs. The backend now has its own
strict TypeScript project, and CI runs the LIVE tests and both standalone scripts.

See [architecture](architecture.md), [persistence](persistence.md),
[nominations](nominations.md), [Safety](safety.md), [voting](voting.md),
[day cycle](day-cycle.md),
[acceptance](acceptance.md), and
[product contract](product-contract.md).

```bash
npx vitest run --config vitest.live.config.ts
node scripts/run-live-mode-spike.mjs --output test-results/live-mode-spike.json
node scripts/run-live-mode-persistence.mjs --output test-results/live-mode-persistence.json
npm run check:pr
```

## Sequential execution

LIVE-001 is mapped. LIVE-002 records the draft contract and no-weekend steering.
LIVE-003 and independent LIVE-005 fixtures are in progress. LIVE-004 has a paired
BG/EN scenario deck, but no paid measurements: provider credentials are absent in
this implementation environment. Existing production configuration remains
unverified. LIVE-007/014/015/022 now have prototype request, persistence, accounting and online
simulation primitives. Prerequisite gates and production integration are not marked
complete. No price, latency or season-capacity measurement has been fabricated.

The transactional store, restricted social-window closure and initial nomination
route are implemented. The v2 runtime shares actual Classic scoring/planning and
ceremony consequences; incoming/Drama schedulers are explicitly paused and empty.
The v3 increment implements the post-nomination social/Safety boundary with a
server-run eight-player RPS tournament, required human decisions, canonical AI
replacement, calibrated resources and archived phase windows. Strategic autonomy
checkpoints remain explicitly paused. The v4 increment adds ordinary Day 1 voting
and the first confirmed exit, with strict human-ballot authority, private AI
choices and durable replay. The supported eight-person roster produces five legal
ballots, so ties cannot occur in this public route; shared tie decisions have
separate seven-player regression coverage. V5 adds the first day-end settlement,
Pulse archive and Day 2 `week_start`, retaining all earlier receipts and the same
season budget. The next gameplay boundary is Day 2 LOH and its first social window.
Bounded local provider wiring is prepared and Gemini activation has been exercised;
post-fix conversation quality, paid measurement and model comparison remain a
separate gate. Production season selection/chat UI follows
those gates; this Day 1 slice is not a complete purchased season.

## Backlog status

All 61 original IDs are retained. The complete planning criteria are in
[backlog.csv](backlog.csv). Its original `Status` column remains the planning state;
`Implementation_status` and evidence track execution. `Current_scope_note` records
the newer no-weekend/allowance steering where it supersedes the v1.1 quota hypothesis.

| ID       | Phase | Story                                                    | Implementation                                  |
| -------- | ----- | -------------------------------------------------------- | ----------------------------------------------- |
| LIVE-001 | D0    | Карта на интеграциите и на текущите решения              | Completed                                       |
| LIVE-002 | D0    | Правила и продуктов договор на LIVE v1                   | Drafted                                         |
| LIVE-003 | D0    | Технически експеримент за сървърната власт върху сезона  | In progress                                     |
| LIVE-004 | D0    | Сравнение на модели по игрови сценарии                   | Blocked for paid measurement                    |
| LIVE-005 | D0    | Приемателни сценарии и начална методика                  | In progress                                     |
| LIVE-006 | P1    | LIVE избор и фиксирана конфигурация на нов сезон         | Not started                                     |
| LIVE-007 | P1    | AI gateway с проверен акаунт                             | Auth prototype; bounded local provider prepared |
| LIVE-008 | P1    | Лична гледна точка на всеки NPC                          | Local actor-scoped prompt prototype             |
| LIVE-009 | P1    | Характер и стил на Lia, Rae и Finn                       | Existing bios/traits; quality unmeasured        |
| LIVE-010 | P1    | Памет за разговор и значими събития                      | Bounded local per-NPC memory prototype          |
| LIVE-011 | P1    | Разрешени действия и споделен валидатор                  | Not started                                     |
| LIVE-012 | P1    | Структуриран отговор и проверка на съдържанието          | Not started                                     |
| LIVE-013 | P1    | Един контролер за всяко NPC решение                      | Not started                                     |
| LIVE-014 | P1    | Дневник, версии и повторяемо възстановяване на прототипа | Prototype persistence prepared                  |
| LIVE-015 | P1    | Твърд AI лимит от 0,40 EUR и бюджетен дневник            | Durable core and bounded local provider         |
| LIVE-016 | P1    | Мобилен свободен чат в Social                            | Shared game UI and Social prototype             |
| LIVE-017 | P1    | Цял път на една разговорна реплика                       | Read-only local path; consequences pending      |
| LIVE-018 | P1    | Предложения, обещания и съгласие                         | Not started                                     |
| LIVE-019 | P1    | Дневни сцени, сезонна банка и социален баланс            | Not started                                     |
| LIVE-020 | P1    | Първа самостоятелна инициатива и NPC разговор            | Not started                                     |
| LIVE-021 | P1    | Прототипен цикъл обещание → номинация → реакция → глас   | Day 1 cycle through Day 2 entry prototype       |
| LIVE-022 | P1    | Преход към симулация при лимит или отказ                 | Prototype online continuation prepared          |
| LIVE-023 | P1    | Решение след играемия прототип                           | Not started                                     |
| LIVE-024 | A2    | Каноничен сървърен LIVE сезон                            | Not started                                     |
| LIVE-025 | A2    | Save, resume, версии и повече от едно устройство         | Not started                                     |
| LIVE-026 | A2    | Пълен поддържан състав с последователни личности         | Not started                                     |
| LIVE-027 | A2    | Scheduler за пълния състав                               | Not started                                     |
| LIVE-028 | A2    | Инициативи през Incoming                                 | Not started                                     |
| LIVE-029 | A2    | NPC–NPC и групови разговори с лични знания               | Not started                                     |
| LIVE-030 | A2    | Самостоятелни съюзи, прием и напускане                   | Not started                                     |
| LIVE-031 | A2    | Номинации, Safety и гласове през един LIVE път           | Ordinary Day 1 through first-exit prototype     |
| LIVE-032 | A2    | Слухове, лъжи и разкриване на тайни                      | Not started                                     |
| LIVE-033 | A2    | Дълги отношения и убедителни промени в поведението       | Not started                                     |
| LIVE-034 | A2    | Елиминация, връщане, жури и финал                        | First-exit prototype; remaining route open      |
| LIVE-035 | A2    | Разбираеми последствия, обзор и Confessional             | First-day Pulse prototype; rest pending         |
| LIVE-036 | A2    | Контекст и памет при дълъг сезон                         | Not started                                     |
| LIVE-037 | A2    | Български и английски разговори                          | Prompt prepared; actual replies unmeasured      |
| LIVE-038 | A2    | Alpha gate: цял сезон и всички важни състояния           | Not started                                     |
| LIVE-039 | B3    | Поведение при неподходящ вход и сигнализиране            | Not started                                     |
| LIVE-040 | B3    | Проверки срещу инструкции през чат и изтичане на тайни   | Not started                                     |
| LIVE-041 | B3    | Финално мобилно UX и достъпност                          | Not started                                     |
| LIVE-042 | B3    | Табло за качество, цена и време                          | Not started                                     |
| LIVE-043 | B3    | Проверка на тавана, квотите и прекъсването на разхода    | Not started                                     |
| LIVE-044 | B3    | Информация за данните и жизнен цикъл на чата             | Not started                                     |
| LIVE-045 | B3    | Сезон за 1,99 EUR с ограничена AI квота                  | Not started                                     |
| LIVE-046 | B3    | Затворена beta с реални играчи                           | Not started                                     |
| LIVE-047 | B3    | Баланс и честна социална конкуренция                     | Not started                                     |
| LIVE-048 | B3    | Beta gate и решение за пускане                           | Not started                                     |
| LIVE-049 | R4    | Регресии и задължителни PR проверки                      | Not started                                     |
| LIVE-050 | R4    | Спиране и възстановяване на LIVE                         | Not started                                     |
| LIVE-051 | R4    | Store builds и точни описания                            | Not started                                     |
| LIVE-052 | R4    | Постепенно включване по акаунти                          | Not started                                     |
| LIVE-053 | R4    | Операционна готовност и наблюдение                       | Not started                                     |
| LIVE-054 | R4    | Финално продуктово решение                               | Not started                                     |
| LIVE-055 | R4    | Техническо предаване и поддръжка                         | Not started                                     |
| LIVE-056 | F5    | Гласови разговори                                        | Not started                                     |
| LIVE-057 | F5    | LIVE с Vox Populi                                        | Not started                                     |
| LIVE-058 | F5    | LIVE с Cupid и специални двойки                          | Not started                                     |
| LIVE-059 | F5    | По желание памет между сезоните                          | Not started                                     |
| LIVE-060 | F5    | Отделен адаптер за Betrayals                             | Not started                                     |
| LIVE-061 | A2    | Подготвено локално довършване без интернет               | Not started                                     |
