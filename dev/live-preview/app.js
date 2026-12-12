const app = document.querySelector('#app')
const notice = document.querySelector('#notice')
const dialog = document.querySelector('#new-run-dialog')
const pendingKey = 'big-eye-live-preview-pending-v1'
let session = null
let busy = false
let noticeTimer
let selectedTarget = 'lia'
let selectedNominees = []
let receipt = null
let draft = ''
let flowOpen = true
let pending = readLocal(pendingKey, null)
let chatHistory = {}
try {
  // Retire the earlier preview cache; the server supplies conversation history.
  sessionStorage.removeItem('big-eye-live-preview-chat-v1')
} catch {
  /* Storage may be disabled. No transcript is read or written here. */
}

const phaseNames = {
  social_1: 'Първи разговори',
  nominations: 'Номинации',
  nomination_results: 'Блокът е определен',
  pos_comp_announcement: 'Safety състезание',
  pos_comp: 'Камък · ножица · хартия',
  pos_results: 'Носителят на Safety',
  pos_ceremony: 'Safety церемония',
  pos_ceremony_results: 'Решението за Safety',
  social_2: 'Последни разговори',
  live_vote: 'Гласуване',
  eviction_results: 'Първата елиминация',
  week_end: 'Обзорът на Ден 1',
  week_start: 'Началото на Ден 2',
}
const outcomeNames = {
  SUCCESS: 'Успешно',
  FAILURE: 'Неуспешно',
  PARTIAL: 'Частичен резултат',
  COUNTERED: 'Насрещна реакция',
  IGNORED: 'Без отговор',
  SYSTEM: 'Записано',
}
const actionNames = {
  compliment: 'Комплимент',
  protect: 'Обещание за защита',
  ask_use_safety: 'Молба за Safety',
}
const handNames = { rock: 'Камък', paper: 'Хартия', scissors: 'Ножица' }
const handIcons = { rock: '✊', paper: '✋', scissors: '✌️' }
const rejectionNames = {
  repeat_not_supported:
    'Това действие вече е използвано в този прозорец. Избери друго или продължи деня.',
  illegal_action: 'Действието не е разрешено в тази ситуация или ресурсите не са достатъчни.',
  invalid_subject: 'Избери номиниран участник, за когото да поискаш Safety.',
  invalid_target: 'Този участник не е допустим за действието в момента.',
  pending_work: 'Първо довърши текущото решение.',
  stale_revision: 'Сезонът е променен в друг прозорец. Заредих актуалното състояние.',
  stale_season: 'Отворен е нов тестов сезон. Заредих текущия сезон.',
  closed_window: 'Този прозорец вече е затворен. Заредих актуалното състояние.',
  provider_unavailable:
    'AI моделът още не е достъпен за този локален тест. Няма генериран отговор.',
  chat_unavailable: 'AI чатът още не е достъпен. Няма генериран отговор.',
  provider_unconfigured: 'Свържи OpenAI API ключ, за да започнеш реален разговор с участника.',
  invalid_api_key: 'API ключът не е приет. Провери го в своя OpenAI акаунт.',
  provider_auth_failed: 'OpenAI отхвърли API ключа. Провери ключа и разрешенията му.',
  provider_auth_error: 'OpenAI отхвърли API ключа. Провери ключа и разрешенията му.',
  invalid_provider_key: 'OpenAI отхвърли API ключа. Провери ключа и разрешенията му.',
  provider_billing_required:
    'За този API акаунт няма наличен кредит. Добави API кредит в OpenAI и опитай отново.',
  insufficient_quota: 'За този API акаунт няма наличен кредит. API се таксува отделно от ChatGPT.',
  reply_limit_reached:
    'Използвани са шестте AI отговора за Ден 1. Можеш да продължиш игровия поток.',
  daily_limit_reached: 'Достигнат е лимитът от шест AI отговора за Ден 1.',
  daily_limit: 'Използвани са шестте AI отговора за Ден 1. Можеш да продължиш игровия поток.',
  preview_budget_limit:
    'Достигнат е общият разходен лимит на локалния тест. Можеш да продължиш игровия поток.',
  chat_in_flight: 'Още се обработва предишният разговор. Изчакай отговора и опресни.',
  provider_rate_limited:
    'Моделът временно ограничава заявките. Изчакай малко, преди да опиташ отново.',
  provider_result_unknown:
    'Няма потвърден отговор от модела. Заявката е запазена и няма да бъде изпратена повторно автоматично.',
  stale_reply: 'Сезонът е напреднал, докато чакахме отговора. Опресни разговора.',
  budget_exhausted: 'Достигнат е лимитът за AI на този тест. Игровият поток може да продължи.',
  invalid_command: 'Заявката не е приета. Опресни състоянието и опитай отново.',
  local_controller: 'Този сезон вече не приема команди през сървъра.',
}

function readLocal(key, fallback) {
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback
  } catch {
    return fallback
  }
}
function writeLocal(key, value) {
  try {
    value === null
      ? sessionStorage.removeItem(key)
      : sessionStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* The server still owns the durable state. */
  }
}
function escape(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
function name(id) {
  const found = session?.cast?.find((actor) => actor.id === id)
  if (id === session?.view.player.id)
    return found?.name && !['You', 'Ти'].includes(found.name) ? `Ти · ${found.name}` : 'Ти'
  if (found?.name === 'You' || found?.name === 'Ти') return 'Гост'
  return found?.name ?? id ?? '—'
}
function portrait(id) {
  const path = session?.cast?.find((actor) => actor.id === id)?.portraitUrl
  if (typeof path === 'string' && path.startsWith('/assets/') && !path.includes('..')) return path
  if (id === 'human') return null
  const filename = id === 'mimi' ? 'mimi' : String(id).charAt(0).toUpperCase() + String(id).slice(1)
  return `/assets/skins/${filename}_avatar.webp`
}
function image(id, className = '') {
  const path = portrait(id)
  return path
    ? `<img class="${className}" src="${escape(path)}" alt="${escape(name(id))}" />`
    : `<span class="initial">${escape(name(id).charAt(0))}</span>`
}
function button(label, operation, payload = {}, type = 'primary', extra = '') {
  return `<button type="button" class="${type}" data-op="${escape(operation)}" data-payload="${escape(JSON.stringify(payload))}" ${busy || pending ? 'disabled' : ''} ${extra}>${escape(label)}${type.includes('primary') ? '<span aria-hidden="true">↗</span>' : ''}</button>`
}
function showNotice(message, error = false) {
  clearTimeout(noticeTimer)
  notice.textContent = message
  notice.classList.toggle('error', error)
  notice.hidden = false
  noticeTimer = setTimeout(
    () => {
      notice.hidden = true
    },
    error ? 10000 : 4500
  )
}
function part() {
  const view = session.view
  return view.dayCycle || view.voting || view.safety || view.nominations || {}
}
function stageIndex() {
  const phase = session.view.phase
  if (session.view.day > 1 || phase === 'week_end') return 5
  if (phase === 'eviction_results') return 4
  if (phase === 'live_vote' || (phase === 'social_2' && session.view.voting)) return 3
  if (phase.startsWith('pos_') || phase === 'social_2') return 2
  if (phase.startsWith('nomination')) return 1
  return 0
}
function receiptMarkup() {
  if (!receipt?.actionId) return ''
  const negative = ['FAILURE', 'IGNORED', 'COUNTERED'].includes(receipt.outcome)
  return `<div class="receipt ${negative ? 'failure' : ''}"><strong>${escape(actionNames[receipt.actionId] || receipt.actionId)} → ${escape(name(receipt.targetId))}</strong> · ${escape(outcomeNames[receipt.outcome] || receipt.outcome)}<small>Резултатът е записан в сезона. Енергия: ${escape(receipt.remainingResources?.energy)} · Влияние: ${escape(receipt.remainingResources?.influence)} · Информация: ${escape(receipt.remainingResources?.info)}</small></div>`
}
function playerChoice(ids, operation, kind, multi = false) {
  return `<div class="choice-grid">${ids
    .map((id) => {
      const selected = selectedNominees.includes(id)
      const payload = operation === 'nominate' ? {} : { ...(kind ? { kind } : {}), targetId: id }
      return `<button type="button" class="choice ${multi && selected ? 'selected' : ''}" ${multi ? `data-nominee="${escape(id)}" aria-pressed="${selected}"` : `data-op="${operation}" data-payload="${escape(JSON.stringify(payload))}"`} ${busy || pending ? 'disabled' : ''}>${image(id)}<strong>${escape(name(id))}</strong>${multi ? `<span class="marker">${selected ? 'ИЗБРАН' : 'Избери'}</span>` : ''}</button>`
    })
    .join('')}</div>`
}

function socialMarkup() {
  const view = session.view
  const npcIds = view.activeActorIds.filter((id) => id !== view.player.id)
  const safety = view.safety
  const safetyRequest =
    safety?.posWinnerId &&
    safety.posWinnerId !== view.player.id &&
    view.phase === 'pos_results' &&
    safety.nomineeIds.length > 0
  return `${receiptMarkup()}<label for="action-target" class="select-label">Към кого е действието?</label><select id="action-target" ${busy || pending ? 'disabled' : ''}>${npcIds.map((id) => `<option value="${escape(id)}" ${id === selectedTarget ? 'selected' : ''}>${escape(name(id))}</option>`).join('')}</select><div class="social-actions"><button class="social-action" data-social="compliment" ${busy || pending ? 'disabled' : ''}><span class="action-icon">✧</span><span><strong>Направи комплимент</strong><small>Пробвай как се променя отношението.</small></span></button><button class="social-action" data-social="protect" ${busy || pending ? 'disabled' : ''}><span class="action-icon">♜</span><span><strong>Обещай защита</strong><small>Поеми обещание с последствия в играта.</small></span></button></div>${safetyRequest ? `<details class="safety-request"><summary>Поискай Safety от ${escape(name(safety.posWinnerId))}</summary><label class="select-label" for="safety-subject">Кого искаш да спаси?</label><select id="safety-subject">${safety.nomineeIds.map((id) => `<option value="${escape(id)}">${escape(name(id))}</option>`).join('')}</select>${button('Поискай спасение', 'askSafety', {}, 'secondary wide')}</details>` : ''}<div class="proceed"><span class="subtle">Приключи, когато си готов. Затвореният прозорец не се отваря повторно.</span>${button('Приключи социалния прозорец', 'closeWindow')}</div>`
}

function competitionMarkup() {
  const view = session.view
  const game = view.safety.competition
  if (!game)
    return `<p class="description">Състезанието се подготвя.</p>${button('Продължи', 'advance')}`
  const human = view.player.id
  const pair = game.pairs.find((entry) => entry.includes(human)) || game.pairs[0]
  const duel = pair
    ? `<div class="duel">${pair.map((id, i) => `${i ? '<span class="versus">vs</span>' : ''}<div class="player">${image(id)}<strong>${escape(name(id))}</strong><small>${escape(game.lives[id])} живота · ${escape(game.bankrolls[id])} жетона</small></div>`).join('')}</div>`
    : ''
  const results =
    game.results?.length && ['duel-reveal', 'showdown-reveal'].includes(game.phase)
      ? `<div>${game.results.map((result) => `<div class="round-result"><span>${escape(name(result.pair[0]))} ${handIcons[result.hands[0]] || ''} · ${escape(name(result.pair[1]))} ${handIcons[result.hands[1]] || ''}<small>${result.knockout ? 'Елиминация от състезанието' : 'Резултат от рунда'}</small></span><span class="result">${result.winner ? escape(name(result.winner)) : 'Равенство'}</span></div>`).join('')}</div>`
      : ''
  if (game.awaitingYourChoice) {
    return `<span class="subtle">Рунд ${game.wave + 1} · ${game.phase === 'showdown' ? 'Финален двубой' : 'Избери ръка'}</span>${duel}<div class="hands">${['rock', 'paper', 'scissors'].map((hand) => `<button class="hand" data-op="competition" data-payload="${escape(JSON.stringify({ challengeId: game.id, kind: 'choose', hand }))}" ${busy || pending ? 'disabled' : ''}><b>${handIcons[hand]}</b>${handNames[hand]}</button>`).join('')}</div><p class="fine subtle">${game.wagerLimits ? `Играеш с минималния залог за този рунд: ${game.wagerLimits.min} жетона.` : 'Решението ти ще бъде изпратено за този двубой.'}</p>`
  }
  return `<span class="subtle">Рунд ${game.wave + 1}</span>${duel}${results}<div class="proceed"><span class="subtle">${pair?.includes(human) ? 'Резултатът е определен от игровите правила.' : 'Сега се играят останалите двубои.'}</span>${button(['duel-reveal', 'showdown-reveal'].includes(game.phase) ? 'Следващ рунд' : 'Покажи двубоите', 'competition', { challengeId: game.id, kind: 'advance' })}</div>`
}

function flowMarkup() {
  const view = session.view
  const section = part()
  if (view.socialWindow.status === 'OPEN') return socialMarkup()
  if (view.nominations) {
    if (section.awaitingYourNominations)
      return `<p class="description">Като LOH избери двама различни участници за номинация.</p>${playerChoice(section.eligibleNomineeIds, 'nominate', null, true)}<p class="selection-note">${selectedNominees.length} / 2 избрани</p><div class="button-row">${button('Потвърди номинациите', 'nominate', { nomineeIds: selectedNominees }, 'primary', selectedNominees.length === 2 ? '' : 'disabled')}</div>`
    if (view.phase === 'nomination_results')
      return `<p class="description">Номинирани са ${section.nomineeIds.map(name).map(escape).join(' и ')}. Следва реакцията на участниците и състезанието за Safety.</p>${button('Към Safety', 'beginSafety', {}, 'primary wide')}`
    return `<p class="description">${view.phase === 'social_1' ? 'Разговорите са приключили. Време е за номинациите.' : 'Ще бъде взето и показано действителното решение за номинациите.'}</p>${button(view.phase === 'social_1' ? 'Начало на номинациите' : 'Покажи номинациите', 'advance', {}, 'primary wide')}`
  }
  if (view.safety) {
    if (view.phase === 'pos_comp') return competitionMarkup()
    if (section.awaitingYourSafetyDecision)
      return `<p class="description">Ти държиш Safety. Ще използваш ли силата, за да спасиш номиниран участник?</p><div class="button-row">${button('Използвай Safety', 'safetyDecision', { kind: 'use', use: true })}${button('Не използвай', 'safetyDecision', { kind: 'use', use: false }, 'quiet')}</div>`
    if (section.awaitingYourSafetySave)
      return `<p class="description">Избери кого ще свалиш от блока.</p>${playerChoice(section.eligibleSaveTargetIds, 'safetyDecision', 'save')}`
    if (section.awaitingYourReplacement)
      return `<p class="description">Мястото на спасения участник трябва да бъде заето. Кого номинираш като замяна?</p>${playerChoice(section.eligibleReplacementIds, 'safetyDecision', 'replace')}`
    if (view.phase === 'social_2')
      return `<p class="description">Последният социален прозорец приключи. Блокът за гласуване е ${section.nomineeIds.map(name).map(escape).join(' и ')}.</p>${button('Подготви гласуването', 'beginVoting', {}, 'primary wide')}`
    const labels = {
      nomination_results: 'Към състезанието',
      pos_comp_announcement: 'Започни състезанието',
      pos_results: 'Към Safety церемонията',
      pos_ceremony: 'Покажи решението',
      pos_ceremony_results: 'Продължи церемонията',
    }
    return `${section.posWinnerId ? `<p class="description">Safety: <strong>${escape(name(section.posWinnerId))}</strong>${section.savedIds?.length ? `. Спасени: ${section.savedIds.map(name).map(escape).join(', ')}` : ''}.</p>` : '<p class="description">Готов ли си за следващия момент от деня?</p>'}${button(labels[view.phase] || 'Продължи', 'advance', {}, 'primary wide')}`
  }
  if (view.voting) {
    if (section.awaitingYourVote)
      return `<p class="description">Кого искаш да напусне? Твоят избор ще бъде записан като един глас.</p>${playerChoice(section.eligibleVoteTargetIds, 'vote')}`
    if (section.pendingEviction)
      return `${countsMarkup(section.counts)}<p class="description">${escape(section.pendingEviction.message)}</p>${button(`Потвърди елиминацията на ${name(section.pendingEviction.evicteeId)}`, 'confirmEviction', { evicteeId: section.pendingEviction.evicteeId }, 'primary wide')}`
    if (section.complete)
      return `${countsMarkup(section.counts)}<p class="description">${section.playerEliminated ? 'Твоето участие приключи. Следва обзорът на Ден 1.' : `${escape(name(section.evictedId))} напуска. Време е да приключим първия ден.`}</p>${button('Към края на деня', 'beginDayCycle', {}, 'primary wide')}`
    const text = section.yourVote
      ? `Гласът ти срещу ${name(section.yourVote)} е записан.`
      : view.phase === 'live_vote'
        ? 'В тази ситуация не подаваш личен глас. Гласуват допустимите участници.'
        : 'Остава да започне гласуването.'
    return `<p class="description">${escape(text)}</p>${button(view.phase === 'social_2' ? 'Започни гласуването' : 'Разкрий резултата', 'advance', {}, 'primary wide')}`
  }
  if (view.dayCycle) {
    const pulse = section.pulseChronicles
      .map(
        (episode) =>
          `<article class="pulse"><span class="eyebrow">PULSE · ДЕН ${episode.day}</span><h3>${escape(episode.title)}</h3>${episode.paragraphs.map((text) => `<p>${escape(text)}</p>`).join('')}${episode.note ? `<p class="fine">${escape(episode.note)}</p>` : ''}</article>`
      )
      .join('')
    if (section.complete)
      return `<p class="description">${section.playerEliminated ? 'Тестът приключи с твоето отпадане и запазения обзор.' : 'Дотук е готовият прототип: Ден 2 е започнал. Следващото LOH състезание още предстои да бъде добавено.'}</p><button class="primary wide" data-open-new ${busy || pending ? 'disabled' : ''}>Нов тест <span aria-hidden="true">↗</span></button>${pulse}`
    return `<p class="description">${view.phase === 'week_end' ? 'Ден 1 е приключил и обзорът е запазен. Отношенията и обещанията се пренасят към новия ден.' : 'Запиши участието и обзора на завършилия ден.'}</p>${button(view.phase === 'week_end' ? 'Започни Ден 2' : 'Завърши Ден 1', 'advance', {}, 'primary wide')}${pulse}`
  }
  return '<p class="description">Опресни състоянието, за да продължиш.</p>'
}
function countsMarkup(counts) {
  if (!counts) return ''
  return `<div class="vote-counts">${Object.entries(counts)
    .map(
      ([id, count]) =>
        `<div class="vote-row"><span>${escape(name(id))}</span><strong>${count} <small class="subtle">гласа</small></strong></div>`
    )
    .join('')}</div>`
}

function chatSetupMarkup() {
  const reason = session.chat?.reason
  if (
    session.chat?.available === true ||
    [
      'budget_exhausted',
      'reply_limit_reached',
      'daily_limit_reached',
      'daily_limit',
      'preview_budget_limit',
    ].includes(reason)
  )
    return ''
  return `<details class="chat-setup" open><summary>Свържи AI</summary><p>За този тест е нужен отделен OpenAI API акаунт и API ключ.</p><a class="setup-link" href="https://platform.openai.com/api-keys" target="_blank" rel="noopener noreferrer">Отвори OpenAI · акаунт и API ключ ↗</a><form id="chat-configure-form"><label class="select-label" for="api-key">API ключ</label><input id="api-key" name="apiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="1024" placeholder="Постави своя API ключ" required ${busy || pending ? 'disabled' : ''} /><button type="submit" class="secondary wide" ${busy || pending ? 'disabled' : ''}>Свържи за локалния тест</button></form><p class="fine">Ключът се пази само в паметта на локалния сървър. Свързването не изпраща AI заявка.</p></details>`
}

function chatMarkup() {
  const view = session.view
  const options = view.activeActorIds.filter((id) => id !== view.player.id)
  const ready = session.chat?.available === true
  const enabled = ready && view.socialWindow.status === 'OPEN'
  const actor = options.includes(selectedTarget) ? selectedTarget : options[0]
  selectedTarget = actor || selectedTarget
  const key = `${view.seasonId}:${selectedTarget}`
  const messages = chatHistory[key] || []
  const unavailable = !ready
    ? rejectionNames[session.chat?.reason] ||
      'AI моделът още не е свързан за този локален тест. Добави API ключ, за да започнеш.'
    : view.socialWindow.status !== 'OPEN'
      ? 'Този социален прозорец е затворен. Продължи деня до следващия отворен разговор.'
      : null
  const connection =
    session.chat?.verified === true
      ? 'AI връзката е проверена с получен отговор'
      : ready
        ? 'Ключът е зареден · изпрати съобщение'
        : 'Нужна е връзка с AI модел'
  const remaining = session.chat?.limit?.remainingReplies ?? session.chat?.remainingReplies
  return `<section class="panel chat-panel">
    <div class="chat-heading">${portrait(actor) ? image(actor, 'chat-avatar') : ''}<div><span class="eyebrow">СВОБОДЕН РАЗГОВОР</span><h2>${escape(name(actor))}</h2><p>${connection}</p></div><select id="chat-target" aria-label="С кого разговаряш?" ${busy || pending ? 'disabled' : ''}>${options.map((id) => `<option value="${escape(id)}" ${id === actor ? 'selected' : ''}>${escape(name(id))}</option>`).join('')}</select></div>
    <p class="chat-onboarding">Тук тестваш характера, паметта и отговорите. Игровите действия се потвърждават с бутоните отдолу.</p>
    ${unavailable ? `<div class="chat-unavailable">${escape(unavailable)}</div>` : ''}
    ${chatSetupMarkup()}
    <div class="chat-cost-note">Тестов лимит до 0,05 € общо, докато локалният сървър работи. AI заявките се таксуват отделно от ChatGPT.<span>${Number.isInteger(remaining) ? `Остават ${remaining} отговора` : 'До 6 AI отговора за Ден 1'} · общо за всички участници</span></div>
    <div class="chat-transcript" id="chat-transcript" role="log" aria-label="Разговор" aria-live="polite">${messages.length ? messages.map((message) => `<div class="chat-bubble ${message.role === 'user' ? 'user' : ''}"><b>${message.role === 'user' ? 'ТИ' : escape(name(actor))}</b>${escape(message.text)}</div>`).join('') : `<div class="chat-empty"><strong>Кажи го със свои думи.</strong>Попитай за номинациите, предложи съюз или поговори за обещанието ви. Отговорът ще се покаже тук, когато моделът го върне.</div>`}</div>
    <form id="chat-form" class="chat-composer"><label class="select-label" for="chat-text">Твоето съобщение</label><textarea id="chat-text" name="text" maxlength="800" placeholder="Лиа, мога ли да разчитам на теб днес?" ${busy || pending || !enabled ? 'disabled' : ''}>${escape(draft)}</textarea><div class="chat-send-row"><span class="fine">${!ready ? 'Връзката с модела е нужна за свободния разговор.' : 'Разговорът сам по себе си не записва обещание и не харчи игрова енергия.'}</span><button type="submit" class="primary" ${busy || pending || !enabled ? 'disabled' : ''}>${busy && pending?.kind === 'chat' ? 'Изчакваме…' : 'Изпрати'} <span aria-hidden="true">↗</span></button></div></form>
  </section>`
}

function render() {
  if (!session) return
  const view = session.view
  const section = part()
  const currentStage = stageIndex()
  const active = new Set(view.activeActorIds)
  const nominees = section.nomineeIds || []
  const latest = (section.broadcasts || [])
    .filter((broadcast) => broadcast.resolved !== true)
    .at(-1)
  const phase = phaseNames[view.phase] || view.phase
  const socialOpen = view.socialWindow.status === 'OPEN'
  if (!active.has(selectedTarget) || selectedTarget === view.player.id)
    selectedTarget = view.activeActorIds.find((id) => id !== view.player.id) || 'lia'
  app.setAttribute('aria-busy', String(busy))
  document.querySelector('#new-run-open').disabled = busy || !!pending
  app.innerHTML = `${pending && !busy ? `<aside class="uncertain"><p>Не получихме окончателен отговор за последната заявка. Повтори същата заявка, за да проверим резултата, без да я изпълняваме двойно.</p><button class="secondary" data-retry>Провери последната заявка</button></aside>` : ''}<section class="intro"><div><span class="eyebrow">LIVE MODE · ТЕСТ НА ДЕН 1</span><h1>${view.day > 1 ? 'Нов ден. Същата история.' : 'Всяка дума има свидетел.'}</h1><p>${view.day > 1 ? 'Първият ден е запазен. Сезонът е готов да продължи.' : 'Говори с участниците и проследи как решенията се пренасят през деня.'}</p></div><span class="season-chip"><strong>ДЕН ${view.day}</strong><span> / без уикенди</span></span></section><nav class="progress" aria-label="Напредък на Ден 1">${['Разговори', 'Номинации', 'Safety', 'Гласуване', 'Елиминация', 'Обзор / Ден 2'].map((label, index) => `<span class="progress-step ${index < currentStage ? 'done' : index === currentStage ? 'active' : ''}" ${index === currentStage ? 'aria-current="step"' : ''}>${escape(label)}</span>`).join('')}</nav><div class="layout"><div class="main-column">${chatMarkup()}<details class="panel flow-details" id="flow-details" ${flowOpen ? 'open' : ''}><summary><div><span class="eyebrow">ИГРОВИЯТ ДЕН</span><h2>${escape(phase)}</h2></div></summary><div class="flow-body">${latest ? `<p class="host-copy"><b>THE BIG EYE</b>${escape(latest.text)}</p>` : ''}${flowMarkup()}</div></details><div class="session-bar"><span class="save-state"><i>●</i>${busy ? 'Изчакваме резултат…' : 'Състоянието е заредено'}</span><button class="quiet compact" id="refresh" ${busy || pending ? 'disabled' : ''}>Опресни</button></div></div><aside class="side-column"><section class="panel resources-panel"><div class="panel-head"><h3>Твоите ресурси</h3><span class="subtle">${socialOpen ? 'Разговорите са отворени' : 'Прозорецът е затворен'}</span></div><div class="resources">${[
    ['energy', 'Енергия'],
    ['influence', 'Влияние'],
    ['info', 'Информация'],
  ]
    .map(
      ([key, label]) =>
        `<div class="resource"><strong>${escape(Number(view.player.resources[key]).toLocaleString('bg-BG', { maximumFractionDigits: 2 }))}</strong><span>${label}</span></div>`
    )
    .join(
      ''
    )}</div></section><section class="panel cast-panel"><div class="panel-head"><h3>В къщата</h3><span class="subtle">${view.activeActorIds.length} участници</span></div><div class="cast">${session.cast
    .map((actor) => {
      const own = actor.id === view.player.id
      const loh = actor.id === section.lohId
      const nominee = nominees.includes(actor.id)
      const safety = actor.id === section.posWinnerId
      return `<div class="contestant ${active.has(actor.id) ? '' : 'out'}"><div class="avatar ${portrait(actor.id) ? '' : 'placeholder'}">${portrait(actor.id) ? image(actor.id) : escape(name(actor.id).charAt(0))}${loh || nominee || safety || own ? `<span class="role ${nominee ? 'nominee' : safety ? 'safety' : own ? 'you' : ''}">${loh ? 'LOH' : nominee ? 'БЛОК' : safety ? 'SAFE' : 'ТИ'}</span>` : ''}</div><span class="name">${escape(name(actor.id))}</span></div>`
    })
    .join(
      ''
    )}</div><p class="cast-legend">LOH · лидерът на деня<br />БЛОК · номиниран за елиминация</p></section><section class="panel info-panel"><details class="info-details"><summary>Какво можеш да тестваш?</summary><p>Свободният разговор използва реален модел, когато връзката е налична. Няма предварително написани NPC отговори в този екран.</p><ul><li>Социални действия и ресурсите им.</li><li>Номинации и решенията на LOH.</li><li>Safety състезание и церемония.</li><li>Гласуване, елиминация и Pulse.</li><li>Пренасяне на сезона към Ден 2.</li></ul><p>Това е локален тестов екран. Не е финалният мобилен LIVE интерфейс.</p><div class="technical">${escape(view.phase)} · версия ${view.revision}</div></details></section></aside></div>`
  document.querySelector('#flow-details')?.addEventListener('toggle', (event) => {
    flowOpen = event.currentTarget.open
  })
  const transcript = document.querySelector('#chat-transcript')
  if (transcript) transcript.scrollTop = transcript.scrollHeight
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), url.endsWith('/chat') ? 45000 : 15000)
  try {
    const response = await fetch(url, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      signal: controller.signal,
    })
    const data = await response.json()
    if (!response.ok && !data.status && !data.error && !data.reason)
      throw new Error(`HTTP ${response.status}`)
    return data
  } finally {
    clearTimeout(timeout)
  }
}
function acceptSession(data) {
  if (!data.view || !Array.isArray(data.cast)) throw new Error('Липсва валидно тестово състояние.')
  const switched = session && session.view.seasonId !== data.view.seasonId
  session = data
  if (switched) {
    selectedNominees = []
    receipt = null
    draft = ''
  }
  if (pending && pending.body.seasonId !== session.view.seasonId) {
    pending = null
    writeLocal(pendingKey, null)
    showNotice(
      'Отворен е друг тестов сезон. Предишната заявка няма да бъде приложена към него.',
      true
    )
  }
  if (data.lastReceipt) receipt = data.lastReceipt
  acceptChatStatus(data.chat)
}
function acceptChatStatus(chat) {
  if (!chat) return
  session.chat = chat
  if (!Array.isArray(chat.messages)) return
  const prefix = `${session.view.seasonId}:`
  const grouped = {}
  for (const message of chat.messages) {
    const actorId = message.targetId || message.actorId
    if (
      !actorId ||
      !['user', 'assistant'].includes(message.role) ||
      typeof message.text !== 'string'
    )
      continue
    const key = `${prefix}${actorId}`
    ;(grouped[key] ||= []).push({
      role: message.role,
      text: message.text,
      id: message.id,
      requestId: message.requestId,
    })
  }
  chatHistory = grouped
}

async function refresh(silent = false) {
  try {
    acceptSession(await fetchJson('/preview/session'))
    render()
    if (!silent) showNotice('Актуалното състояние е заредено.')
  } catch (error) {
    if (!session)
      app.innerHTML = `<section class="loading-card"><h1>Не успяхме да влезем.</h1><p>Провери дали локалният сървър е достъпен.</p><button class="primary" id="retry-load">Опитай отново</button></section>`
    showNotice(error.message || 'Няма връзка с локалния сървър.', true)
  }
}
async function dispatch(operation, payload = {}) {
  if (busy || pending || !session) return
  pending = {
    kind: 'command',
    body: {
      seasonId: session.view.seasonId,
      operation,
      command: {
        requestId: crypto.randomUUID(),
        expectedRevision: session.view.revision,
        ...payload,
      },
    },
  }
  writeLocal(pendingKey, pending)
  await sendPending()
}
async function sendChat(text) {
  if (busy || pending || !text.trim()) return
  pending = {
    kind: 'chat',
    body: {
      seasonId: session.view.seasonId,
      requestId: crypto.randomUUID(),
      expectedRevision: session.view.revision,
      targetId: selectedTarget,
      text: text.trim(),
    },
  }
  writeLocal(pendingKey, pending)
  await sendPending()
}

async function configureChat(form) {
  if (busy || pending) return
  const field = form.querySelector('#api-key')
  if (!field.value.trim()) return
  let body = JSON.stringify({ apiKey: field.value.trim() })
  field.value = ''
  busy = true
  render()
  try {
    const result = await fetchJson('/preview/chat/configure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Live-Preview-Token': session.csrfToken },
      body,
    })
    body = null
    if (result.status === 'rejected' || result.error) {
      showNotice(
        rejectionNames[result.reason || result.error] || 'Ключът не е приет. Провери го в OpenAI.',
        true
      )
    } else {
      showNotice(
        'Ключът е зареден за локалния тест. Връзката ще бъде проверена с първия реален отговор.'
      )
    }
    await refresh(true)
  } catch {
    showNotice(
      'Не получихме потвърждение за ключа. Опресни състоянието; ключът не е запазен в браузъра.',
      true
    )
    await refresh(true)
  } finally {
    body = null
    busy = false
    render()
  }
}
async function sendPending() {
  if (busy || !pending) return
  busy = true
  const request = pending
  render()
  try {
    const result = await fetchJson(request.kind === 'chat' ? '/preview/chat' : '/preview/command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Live-Preview-Token': session.csrfToken },
      body: JSON.stringify(request.body),
    })
    const rejected =
      result.status === 'rejected' ||
      result.error ||
      (result.reason && !['applied', 'replayed', 'ok'].includes(result.status))
    pending = null
    writeLocal(pendingKey, null)
    if (result.view) session.view = result.view
    if (result.receipt) receipt = result.receipt
    if (result.chat) acceptChatStatus(result.chat)
    if (rejected) {
      const reason = result.reason || result.error
      showNotice(
        rejectionNames[reason] || result.message || `Заявката не е изпълнена: ${reason}`,
        true
      )
      if (['stale_revision', 'stale_season', 'closed_window', 'stale_reply'].includes(reason))
        await refresh(true)
    } else if (request.kind === 'chat') {
      const reply = typeof result.reply === 'string' ? result.reply : result.reply?.text
      if (typeof reply !== 'string' || !reply.trim()) {
        showNotice('Сървърът не върна текст от модела. Няма показан NPC отговор.', true)
      } else {
        const key = `${request.body.seasonId}:${request.body.targetId}`
        const existing = chatHistory[key] || []
        if (
          !Array.isArray(result.chat?.messages) &&
          !existing.some((entry) => entry.requestId === request.body.requestId)
        ) {
          existing.push({
            role: 'user',
            text: request.body.text,
            requestId: request.body.requestId,
          })
          existing.push({ role: 'assistant', text: reply, requestId: request.body.requestId })
        }
        chatHistory[key] = existing
        draft = ''
      }
    } else {
      selectedNominees = []
      showNotice(
        result.status === 'replayed'
          ? 'Първоначалният резултат е възстановен.'
          : receipt?.actionId
            ? `${actionNames[receipt.actionId] || 'Действие'}: ${outcomeNames[receipt.outcome] || 'записано'}.`
            : 'Решението е записано.'
      )
    }
  } catch {
    showNotice(
      'Връзката прекъсна, преди да получим окончателен резултат. Заявката е запазена за безопасно повторение.',
      true
    )
  } finally {
    busy = false
    render()
  }
}

document.addEventListener('click', async (event) => {
  const target = event.target.closest('button')
  if (!target || target.disabled) return
  if (target.id === 'new-run-open' || target.hasAttribute('data-open-new')) {
    dialog.showModal()
    return
  }
  if (target.id === 'new-run-close') {
    dialog.close()
    return
  }
  if (target.id === 'refresh' || target.id === 'retry-load') {
    await refresh()
    return
  }
  if (target.hasAttribute('data-retry')) {
    await sendPending()
    return
  }
  if (target.dataset.nominee) {
    const id = target.dataset.nominee
    if (selectedNominees.includes(id))
      selectedNominees = selectedNominees.filter((entry) => entry !== id)
    else if (selectedNominees.length < 2) selectedNominees.push(id)
    else showNotice('Избери точно двама. Махни единия, за да го замениш.')
    render()
    return
  }
  if (target.dataset.social) {
    await dispatch('act', {
      actionId: target.dataset.social,
      targetId: document.querySelector('#action-target').value,
    })
    return
  }
  if (target.dataset.op) {
    if (target.dataset.op === 'askSafety') {
      await dispatch('act', {
        actionId: 'ask_use_safety',
        targetId: session.view.safety.posWinnerId,
        subjectId: document.querySelector('#safety-subject').value,
      })
      return
    }
    await dispatch(target.dataset.op, JSON.parse(target.dataset.payload || '{}'))
  }
})
document.addEventListener('change', (event) => {
  if (event.target.id === 'chat-target' || event.target.id === 'action-target') {
    selectedTarget = event.target.value
    render()
  }
})
document.addEventListener('input', (event) => {
  if (event.target.id === 'chat-text') draft = event.target.value
})
document.addEventListener('submit', async (event) => {
  if (event.target.id === 'chat-configure-form') {
    event.preventDefault()
    await configureChat(event.target)
    return
  }
  if (event.target.id === 'chat-form') {
    event.preventDefault()
    await sendChat(draft)
    return
  }
  if (event.target.id !== 'new-run-form') return
  event.preventDefault()
  if (busy || pending) return
  const scenario = new FormData(event.target).get('scenario')
  busy = true
  const submit = event.target.querySelector('button[type=submit]')
  submit.disabled = true
  try {
    const data = await fetchJson('/preview/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Live-Preview-Token': session.csrfToken },
      body: JSON.stringify({ scenario }),
    })
    acceptSession(data)
    receipt = null
    flowOpen = true
    dialog.close()
  } catch (error) {
    showNotice(error.message || 'Новият тест не е отворен.', true)
  } finally {
    busy = false
    submit.disabled = false
    render()
  }
})
await refresh(true)
