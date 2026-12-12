# LIVE implementation progress

Branch: `feature/live-mode`. Base: `d1acbc67f5b4877ed40bf7294492839846137da3`.
This is the first implementation slice, not a released LIVE mode.

## Product steering incorporated

- EUR 1.99 retail target; EUR 0.60 service-cost target.
- Protected player chat budget, category-specific simulation, no automatic top-up.
- First LIVE profile has weekends off, pinned for that new season only.
- The sold seasonal reply allowance is now TBD. At six replies/day, 100 requires
  at least 17 eligible conversation days; the no-weekend route must be measured.
- No account is enabled for paid LIVE; no store product, backend deployment,
  TestFlight build or production release is created by this slice.

## What can be reproduced now

The existing shared Reality engine executes a real protection action with a
commitment, resource debit/outcome effect and receipt in a plain backend process.
Retrying after JSON serialization reuses the receipt. The same social state
continues under simulation. The independent budget core protects EUR pools,
retains uncertain charges, bounds linked retries and freezes on actual overruns.
See [architecture](architecture.md), [acceptance](acceptance.md), and
[product contract](product-contract.md).

```bash
npx vitest run --config vitest.live.config.ts
node scripts/run-live-mode-spike.mjs --output test-results/live-mode-spike.json
npm run check:pr
```

## Sequential execution

LIVE-001 is mapped. LIVE-002 records the draft contract and no-weekend steering.
LIVE-003 and independent LIVE-005 fixtures are in progress. LIVE-004 has a paired
BG/EN scenario deck, but no paid measurements: provider credentials are absent in
this implementation environment. Existing production configuration remains
unverified. LIVE-015's pure accounting core is prepared for the experiment; its
prerequisite gates and production integration are not marked complete.

The next substantive step is a complete supported phase through a transactional
canonical store, with one decision writer and its existing middleware consequences.
Then establish bounded provider access and perform the model comparison. Production
season selection/chat UI follows those gates. A partial social fixture must not
become a paid launch by simply setting a flag.

## Backlog status

All 61 original IDs are retained. The complete planning criteria are in
[backlog.csv](backlog.csv). Its original `Status` column remains the planning state;
`Implementation_status` and evidence track execution. `Current_scope_note` records
the newer no-weekend/allowance steering where it supersedes the v1.1 quota hypothesis.

| ID  | Phase | Story | Implementation |
| --- | ----- | ----- | -------------- |

| LIVE-001 | D0 | Карта на интеграциите и на текущите решения | Completed |
| LIVE-002 | D0 | Правила и продуктов договор на LIVE v1 | Drafted |
| LIVE-003 | D0 | Технически експеримент за сървърната власт върху сезона | In progress |
| LIVE-004 | D0 | Сравнение на модели по игрови сценарии | Blocked for paid measurement |
| LIVE-005 | D0 | Приемателни сценарии и начална методика | In progress |
| LIVE-006 | P1 | LIVE избор и фиксирана конфигурация на нов сезон | Not started |
| LIVE-007 | P1 | AI gateway с проверен акаунт | Not started |
| LIVE-008 | P1 | Лична гледна точка на всеки NPC | Not started |
| LIVE-009 | P1 | Характер и стил на Lia, Rae и Finn | Not started |
| LIVE-010 | P1 | Памет за разговор и значими събития | Not started |
| LIVE-011 | P1 | Разрешени действия и споделен валидатор | Not started |
| LIVE-012 | P1 | Структуриран отговор и проверка на съдържанието | Not started |
| LIVE-013 | P1 | Един контролер за всяко NPC решение | Not started |
| LIVE-014 | P1 | Дневник, версии и повторяемо възстановяване на прототипа | Not started |
| LIVE-015 | P1 | Твърд AI лимит от 0,40 EUR и бюджетен дневник | Core prepared; not integrated |
| LIVE-016 | P1 | Мобилен свободен чат в Social | Not started |
| LIVE-017 | P1 | Цял път на една разговорна реплика | Not started |
| LIVE-018 | P1 | Предложения, обещания и съгласие | Not started |
| LIVE-019 | P1 | Дневни сцени, сезонна банка и социален баланс | Not started |
| LIVE-020 | P1 | Първа самостоятелна инициатива и NPC разговор | Not started |
| LIVE-021 | P1 | Прототипен цикъл обещание → номинация → реакция → глас | Not started |
| LIVE-022 | P1 | Преход към симулация при лимит или отказ | Not started |
| LIVE-023 | P1 | Решение след играемия прототип | Not started |
| LIVE-024 | A2 | Каноничен сървърен LIVE сезон | Not started |
| LIVE-025 | A2 | Save, resume, версии и повече от едно устройство | Not started |
| LIVE-026 | A2 | Пълен поддържан състав с последователни личности | Not started |
| LIVE-027 | A2 | Scheduler за пълния състав | Not started |
| LIVE-028 | A2 | Инициативи през Incoming | Not started |
| LIVE-029 | A2 | NPC–NPC и групови разговори с лични знания | Not started |
| LIVE-030 | A2 | Самостоятелни съюзи, прием и напускане | Not started |
| LIVE-031 | A2 | Номинации, Safety и гласове през един LIVE път | Not started |
| LIVE-032 | A2 | Слухове, лъжи и разкриване на тайни | Not started |
| LIVE-033 | A2 | Дълги отношения и убедителни промени в поведението | Not started |
| LIVE-034 | A2 | Елиминация, връщане, жури и финал | Not started |
| LIVE-035 | A2 | Разбираеми последствия, обзор и Confessional | Not started |
| LIVE-036 | A2 | Контекст и памет при дълъг сезон | Not started |
| LIVE-037 | A2 | Български и английски разговори | Not started |
| LIVE-038 | A2 | Alpha gate: цял сезон и всички важни състояния | Not started |
| LIVE-039 | B3 | Поведение при неподходящ вход и сигнализиране | Not started |
| LIVE-040 | B3 | Проверки срещу инструкции през чат и изтичане на тайни | Not started |
| LIVE-041 | B3 | Финално мобилно UX и достъпност | Not started |
| LIVE-042 | B3 | Табло за качество, цена и време | Not started |
| LIVE-043 | B3 | Проверка на тавана, квотите и прекъсването на разхода | Not started |
| LIVE-044 | B3 | Информация за данните и жизнен цикъл на чата | Not started |
| LIVE-045 | B3 | Сезон за 1,99 EUR с ограничена AI квота | Not started |
| LIVE-046 | B3 | Затворена beta с реални играчи | Not started |
| LIVE-047 | B3 | Баланс и честна социална конкуренция | Not started |
| LIVE-048 | B3 | Beta gate и решение за пускане | Not started |
| LIVE-049 | R4 | Регресии и задължителни PR проверки | Not started |
| LIVE-050 | R4 | Спиране и възстановяване на LIVE | Not started |
| LIVE-051 | R4 | Store builds и точни описания | Not started |
| LIVE-052 | R4 | Постепенно включване по акаунти | Not started |
| LIVE-053 | R4 | Операционна готовност и наблюдение | Not started |
| LIVE-054 | R4 | Финално продуктово решение | Not started |
| LIVE-055 | R4 | Техническо предаване и поддръжка | Not started |
| LIVE-056 | F5 | Гласови разговори | Not started |
| LIVE-057 | F5 | LIVE с Vox Populi | Not started |
| LIVE-058 | F5 | LIVE с Cupid и специални двойки | Not started |
| LIVE-059 | F5 | По желание памет между сезоните | Not started |
| LIVE-060 | F5 | Отделен адаптер за Betrayals | Not started |
| LIVE-061 | A2 | Подготвено локално довършване без интернет | Not started |
