import type { ConfessionalDecisionType } from '../../store/confessionalDecisionSelectors'
import type { Phase } from '../../types'

export type PracticeLesson = {
  target: string
  title?: string
  copy?: string
  tip?: string
  choices?: boolean
  tipTarget?: string
}

const PLAY = '.dock-hit-area--play:enabled'
const SOCIAL = '.dock-hit-area--social:not([aria-disabled="true"]):enabled'
const CONFESSIONAL = '.dock-hit-area--confessional:enabled'
const INCOMING = '.dock-hit-area--requests:not([aria-disabled="true"]):enabled'
const LOG = '[data-onboarding-target="game-log"], .tv-log-shell--inline .tv-log__event'

export const playControl: PracticeLesson = { target: PLAY }

export const hubLessons: Partial<Record<Phase, PracticeLesson>> = {
  week_start: {
    title: 'Day 1 in the Hub',
    copy: 'Watch the TV for announcements and use Play to advance. Hold a portrait for a quick look at a Hubmate. In this practice day, you get to try both Classic powers.',
    target: PLAY,
    tip: 'Tap Home to leave the tutorial.',
  },
  loh_comp_announcement: {
    title: 'Play for the lead',
    copy: 'The challenge winner becomes Leader of the Hub (LOH). The Leader is safe for the day and names the two Hubmates who start on the block. Tap Play to enter.',
    target: PLAY,
  },
  social_1: {
    title: 'Get to know a Hubmate',
    copy: 'Social is where you make the first move. Check where you stand with a Hubmate, then spend Energy to talk, build trust or try to sway their plans.',
    target: SOCIAL,
    tipTarget: PLAY,
  },
  nomination_results: {
    title: 'Read the block',
    copy: 'A nominee is a Hubmate at risk of going home. The nominee badges show who is on the block right now. The Power of Safety can still change who faces the vote.',
    target: PLAY,
  },
  pos_comp_announcement: {
    title: 'Play for Safety',
    copy: 'The challenge winner earns the Power of Safety (POS). They can save one nominee, including themselves if they are on the block. Tap Play to enter.',
    target: PLAY,
  },
  pos_ceremony: {
    title: 'The Safety Ceremony',
    copy: 'The Safety holder decides whether to use the power. The Leader names a replacement if someone is saved. Tap Play to begin the ceremony.',
    target: PLAY,
  },
  social_2: {
    title: 'Talk before the vote',
    copy: 'This is your last Social window before the vote. You can compare relationships, ask where allies stand or try to sway a Hubmate. Open Social to take a look.',
    target: SOCIAL,
    tipTarget: PLAY,
  },
  live_vote: {
    title: 'Who votes to eliminate?',
    copy: 'In a regular Classic vote, each Hubmate still in play, except the Leader and the final nominees, votes for one nominee to leave. The Leader set the block and only steps in if the count is tied. Tap Play to reveal the tally.',
    tip: 'In a season, Hubmates often vote to protect allies or eliminate a rival or strong competitor. The nominee with the most votes goes home.',
    target: PLAY,
  },
  week_end: {
    title: 'Catch up in the Game Log',
    copy: 'Review how the day unfolded in the Game Log. You can filter the timeline to find votes, challenges and other announcements.',
    target: LOG,
    tipTarget: PLAY,
  },
}

export const hubFollowups: Partial<Record<Phase, PracticeLesson>> = {
  social_1: {
    title: 'Nominations are next',
    copy: 'When you are ready, tap Play. As Leader, you will choose two nominees in the Confessional.',
    target: PLAY,
  },
  social_2: {
    title: 'The block is set',
    copy: 'The names on the block now are the ones the Hub can vote to eliminate. Check Incoming for any last pitches, then tap Play to open the vote.',
    target: PLAY,
  },
  week_end: {
    title: 'One Hubmate goes home',
    copy: 'The nominee with the most votes leaves. Tap Play to see the next morning.',
    target: PLAY,
  },
}

const CONFESSIONAL_GRID = '.required-confessional .rcd-grid'
const READ = '.required-confessional .rcd-read-trigger'

export const decisionLessons: Partial<Record<ConfessionalDecisionType, PracticeLesson>> = {
  nominations: {
    title: 'Choose two nominees',
    copy: 'Nominees are on the block and could leave at the live vote. Pick two Hubmates, then confirm.',
    tip: 'Open Your read and tap a portrait to check first impressions and relationships.',
    target: CONFESSIONAL_GRID,
    choices: true,
    tipTarget: READ,
  },
  pos_decision: {
    title: 'Use or hold Safety',
    copy: 'Using Safety takes one Hubmate off the block. Leaving the nominations as they stand sends the current nominees to the vote. Try Use Power of Safety to practice a save.',
    target: '.required-confessional .rcd-binary',
    choices: true,
  },
  pos_save_target: {
    title: 'Pick a nominee to save',
    copy: 'The Hubmate you save is safe from this vote. Think about who might support you later and who could take their place on the block.',
    target: CONFESSIONAL_GRID,
    choices: true,
  },
  replacement_nominee: {
    title: 'Name a replacement',
    copy: 'As Leader, you fill the open spot. Choose an eligible Hubmate to face the vote with the remaining nominee. The person you saved is safe.',
    tip: 'Use Your read to compare potential replacements. The Hubmate you saved rejoins the voting pool. The replacement faces elimination.',
    target: CONFESSIONAL_GRID,
    choices: true,
    tipTarget: READ,
  },
  tie_break: {
    title: 'Break the tie',
    copy: 'The votes are even. As Leader, pick which of the tied nominees leaves. You can check Your read for a strategic recommendation before you decide.',
    target: CONFESSIONAL_GRID,
    choices: true,
    tipTarget: READ,
  },
  eviction_vote: {
    title: 'Cast a ballot',
    copy: 'Choose the nominee you want to eliminate. Your ballot joins the other eligible Hubmates’ votes.',
    target: CONFESSIONAL_GRID,
    choices: true,
  },
}

export const confessionalDoor: PracticeLesson = {
  title: 'Open the Confessional',
  copy: 'The Big Eye takes private decisions here, including nominations, saves and votes. In a season, check the Confessional for private messages and mission offers too.',
  target: CONFESSIONAL,
}

export const confessionalControls: PracticeLesson[] = [
  { target: '.required-confessional button[aria-label="Return to the Hub"]:enabled' },
  { target: '.required-confessional .rcd-confirm__button:enabled' },
]

export const incomingDoor: PracticeLesson = {
  title: 'Answer in Incoming',
  copy: 'Incoming is where Hubmates approach you with requests, offers or vote pitches. An Important message needs a reply before Play can move the day forward.',
  target: INCOMING,
}

export const inboxLessons: PracticeLesson[] = [
  {
    title: 'Choose a reply',
    copy: 'Read what the Hubmate is asking for. Some replies make a promise or share your plans. Choose the response that fits your game.',
    target: '.inbox-item[data-reply-required="true"] .inbox-item__actions',
    choices: true,
  },
  {
    title: 'Back to the Hub',
    copy: 'Check the rest of the inbox for updates or close it when you are ready to move on.',
    target: '.inbox-header__close',
  },
]

export const socialPanelLessons: PracticeLesson[] = [
  {
    title: 'Read their reaction',
    copy: 'Recent Activity shows how the move landed and whether it brought you closer. Make another move or close Social to return to the Hub.',
    target: '.sp2-backdrop:has(.ra-entry) .sp2-header__close',
  },
  { target: '.sp2-execute:enabled' },
  {
    title: 'Try Live Chat',
    copy: 'Send a sample message to see what a conversation feels like. In a live season, talk to hubmates in real time and see how they respond to you.',
    tip: 'For Live Chat in a season, confirm that you’re 18 or older and sign in to your player account.',
    target: '[data-practice-live-send]',
    tipTarget: '[aria-label="Practice Live Chat"]',
  },
  {
    title: 'Try a social move',
    copy: 'Use a Social move when you want to take a specific action. Compliment builds goodwill. Check its cost, select it, then tap Execute.',
    tip: 'Some advanced moves require a Marketplace unlock. Look for the lock or VIP Eye next to the move.',
    target:
      '.sp2-backdrop:has(.pc[aria-pressed="true"]) [data-action-id="compliment"][aria-disabled="false"]',
  },
  {
    title: 'Choose a Hubmate',
    copy: 'Tap a portrait to see your relationship. Live Chat lets you talk in your own words. Social moves let you act with a clear goal, such as giving a compliment or sharing a lead.',
    target: '.sp2-hubmates:has(.pc[aria-disabled="false"])',
    choices: true,
  },
  { target: '.sp2-header__close' },
]

export const challengeControls: PracticeLesson[] = [
  { target: '.minigame-exit-confirm__button--keep:enabled' },
  { target: '.minigame-rules-overlay .minigame-rules-btn-start:enabled' },
  { target: '.minigame-host-demo__start:enabled' },
  { target: '.minigame-host-results-actions > .minigame-host-results-btn:enabled' },
  { target: '.qtr-canvas__continue-btn:enabled' },
  { target: '.tbg__btn--start:enabled' },
  { target: '.tbg__btn--lock:enabled' },
  { target: '.tbg__btn--continue:enabled, .tbg__btn--done:enabled' },
]
