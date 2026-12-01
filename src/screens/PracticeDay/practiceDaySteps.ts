export type PracticeStep =
  | 'arrival'
  | 'lead'
  | 'socialWindow'
  | 'social'
  | 'nominationAlert'
  | 'nominate'
  | 'safetyBrief'
  | 'safety'
  | 'safetyAlert'
  | 'save'
  | 'replace'
  | 'campaign'
  | 'incoming'
  | 'liveVote'
  | 'tieBreak'
  | 'ballot'
  | 'elimination'
  | 'morning'

export type PracticeAction = 'social' | 'incoming' | 'play' | 'confessional'

export const PRACTICE_STEPS: Record<
  PracticeStep,
  {
    title: string
    copy: string
    broadcast: string
    action?: { control: PracticeAction; next: PracticeStep }
  }
> = {
  arrival: {
    title: 'Welcome to the Hub',
    copy: 'In Classic, reach the Final 2 and win over the Tribunal, a jury of former Hubmates. This practice day runs separately from your seasons. Tap Play to move to the first event.',
    broadcast: 'The Hubmates have moved in.',
    action: { control: 'play', next: 'lead' },
  },
  lead: {
    title: 'Play for the lead',
    copy: 'The winner becomes Leader of the Hub (LOH) and chooses the nominees. This practice hand shows your opponent’s move. Pick the hand that beats Scissors.',
    broadcast: 'Lead challenge • Rock, Paper, Scissors',
  },
  socialWindow: {
    title: 'Use the social window',
    copy: 'As leader, you’re safe from elimination today. Before you set the nominees, open Social to get to know another Hubmate. The portraits show who is still in the game.',
    broadcast: 'You won Leader of the Hub.',
    action: { control: 'social', next: 'social' },
  },
  social: {
    title: 'Build trust',
    copy: 'Choose a Hubmate and give them a compliment. Social moves spend Energy. Some strategic moves also use Info or Influence.',
    broadcast: 'Social is open before nominations.',
  },
  nominationAlert: {
    title: 'The Eye needs your decision',
    copy: 'Open the highlighted Confessional. The TV cues you when a private decision is waiting.',
    broadcast: 'Nominations are ready.',
    action: { control: 'confessional', next: 'nominate' },
  },
  nominate: {
    title: 'Put two Hubmates on the block',
    copy: 'Select two Hubmates and confirm. A nominee is at risk of elimination until they get saved or survive the vote.',
    broadcast: 'Confessional • Nominations',
  },
  safetyBrief: {
    title: 'Give the nominees a chance',
    copy: 'The Power of Safety can change who faces the live vote. Tap Play to begin the next challenge.',
    broadcast: 'Power of Safety is up next.',
    action: { control: 'play', next: 'safety' },
  },
  safety: {
    title: 'Play for the Power of Safety',
    copy: 'Tap the lit pad each time it moves. Before a season minigame starts, its rules card explains how to win.',
    broadcast: 'Power of Safety • Tap practice',
  },
  safetyAlert: {
    title: 'Decide whether to use Safety',
    copy: 'You won the Power of Safety (POS). Open the Confessional to decide whether to save a nominee. A Safety holder on the block can save themselves.',
    broadcast: 'You won the Power of Safety.',
    action: { control: 'confessional', next: 'save' },
  },
  save: {
    title: 'Make the Safety decision',
    copy: 'Take one nominee off the block to protect them from tonight’s vote, or keep both nominations in place.',
    broadcast: 'Confessional • Power of Safety',
  },
  replace: {
    title: 'Name a replacement',
    copy: 'A save can open a spot on the block. You’re still the leader, so choose an eligible Hubmate to replace the person you saved.',
    broadcast: 'Confessional • Replacement nominee',
  },
  campaign: {
    title: 'Check who’s reaching out',
    copy: 'Use the last social window to read the room before the vote. Open Incoming to see a message from the Hubmate you approached earlier.',
    broadcast: 'The final nominees are set.',
    action: { control: 'incoming', next: 'incoming' },
  },
  incoming: {
    title: 'Respond to a Hubmate',
    copy: 'Hubmates can bring you conversations, offers and requests. Read the message and decide how to reply.',
    broadcast: 'Incoming • A message before the vote',
  },
  liveVote: {
    title: 'Go to the live vote',
    copy: 'Eligible Hubmates each vote to eliminate one of the final nominees. The leader usually only votes to break a tie. Tap Play to see the count.',
    broadcast: 'The live vote is about to begin.',
    action: { control: 'play', next: 'tieBreak' },
  },
  tieBreak: {
    title: 'The vote is tied',
    copy: 'The practice vote is tied so you can cast the deciding ballot. Open the Confessional.',
    broadcast: 'Live vote • Tied 2–2',
    action: { control: 'confessional', next: 'ballot' },
  },
  ballot: {
    title: 'Cast the deciding vote',
    copy: 'Pick the Hubmate you want to send home and confirm your vote.',
    broadcast: 'Confessional • Tie-break ballot',
  },
  elimination: {
    title: 'See who goes home',
    copy: 'The eliminated Hubmate leaves the roster. Open the Game Log to review what happened today, then tap Play to start Day 2.',
    broadcast: 'The vote is final.',
    action: { control: 'play', next: 'morning' },
  },
  morning: {
    title: 'Day 2 begins',
    copy: 'You survived the day. The remaining Hubmates move on to a new lead challenge. Relationships carry over, so who you protected or voted out can shape tomorrow’s alliances.',
    broadcast: 'A new day in the Hub.',
  },
}

export const PRACTICE_STEP_ORDER = Object.keys(PRACTICE_STEPS) as PracticeStep[]
