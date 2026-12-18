import RulesHandbook, { type RulesChapter, type RulesSegment } from './RulesHandbook'

const CHAPTERS = {
  daily: {
    title: 'The Daily Loop',
    intro:
      'A standard day moves from the lead competition through nominations and safety to a live vote.',
    cards: [
      {
        title: 'Compete for the lead',
        copy: 'The challenge winner becomes the Leader of the Hub (LOH) and starts the day in charge.',
      },
      {
        title: 'Set the block',
        copy: 'The LOH names the nominees. Most days start with two people on the block. Public Mode can add a third before safety.',
      },
      {
        title: 'Decide safety',
        copy: 'The Power of Safety (POS) winner decides whether to save a nominee.',
      },
      {
        title: 'Survive the live vote',
        copy: 'Eligible Hubmates vote to eliminate a nominee. On special days, the broadcast explains any changes to the schedule or vote.',
      },
    ],
  },
  challenges: {
    title: 'Challenges and Ranking',
    intro:
      'Read the minigame rules card before the countdown. It tells you what determines the winner.',
    cards: [
      { title: 'Score', copy: 'The highest score wins.' },
      { title: 'Time', copy: 'The fastest time wins.' },
      { title: 'Placement', copy: 'Finishing order decides the result.' },
      {
        title: 'Direct result',
        copy: 'Some games decide the winner directly and announce the outcome on the results screen.',
      },
    ],
  },
  safety: {
    title: 'Control and Safety',
    intro:
      'The daily leader picks the nominees. The Power of Safety winner can change who faces the vote.',
    cards: [
      {
        title: 'Leader of the Hub',
        copy: 'Win the lead competition to choose who starts the day on the block.',
      },
      {
        title: 'Power of Safety',
        copy: 'The holder can save one nominee or leave the block as it is. A nominated holder may save themself.',
      },
      {
        title: 'Replacement nominee',
        copy: 'If a save calls for a replacement, the LOH names one.',
      },
      {
        title: 'The public save',
        copy: 'In Classic with Public Mode enabled, the audience can save a nominee before the Power of Safety is used.',
      },
    ],
  },
  social: {
    title: 'Social Game and Public Mode',
    intro:
      'Use social windows to build relationships and influence the next decision. Three resources pay for different kinds of moves.',
    cards: [
      {
        title: 'Energy',
        copy: 'Your action budget for social windows and one-off pushes.',
      },
      {
        title: 'Influence',
        copy: 'Spend it on stronger social moves and attempts to sway other Hubmates.',
      },
      {
        title: 'Info',
        copy: 'Spend it on more specific social moves and reads.',
      },
      {
        title: 'Public approval',
        copy: 'The meter shows how the audience sees you, from low or mixed approval to liked or beloved. Audience momentum and the current story also affect the public save.',
      },
    ],
  },
  confessional: {
    title: 'Confessional',
    intro:
      'Open the Confessional when the game asks for a private decision. Read the messages for secret opportunities and mission offers.',
    cards: [
      {
        title: 'Nomination picks',
        copy: 'Name the nominees when it is your turn to lead.',
      },
      {
        title: 'Safety decisions',
        copy: 'Choose whether to use the Power of Safety and whom to protect.',
      },
      {
        title: 'Replacement picks',
        copy: 'Name the replacement if a save calls for one.',
      },
      {
        title: 'Tie-breaks',
        copy: 'Cast the deciding vote when the Hub is deadlocked and the choice falls to you.',
      },
      {
        title: 'Secrets and missions',
        copy: 'Look for private offers and instructions in your messages.',
      },
    ],
  },
  liveChat: {
    title: 'Live Chat',
    intro:
      'When Live Chat is available, choose a hubmate in Social and look for LIVE below their profile. Talk to them in real time, in your own words, and see how they respond to you.',
    cards: [
      {
        title: 'Get started',
        copy: 'Tap the message field. If prompted, confirm that you’re 18 or older and sign in to your player account. Return to Social to start chatting.',
      },
      {
        title: 'Talk strategy',
        copy: 'Ask a question, build rapport or discuss the upcoming vote. Live Chat and Social moves can both change how a hubmate feels about you. If your voting intent is unclear, the chat can ask you to confirm a promise. You cast your ballot yourself when voting opens.',
      },
      {
        title: 'Check your Power',
        copy: 'You get five free Live Chat interactions per game day. VIP unlocks more within the Power meter. Fold Live Chat any time to reach your Social moves and Incoming choices.',
      },
      {
        title: 'House rules',
        copy: 'Keep Live Chat respectful. The Big Eye gives a warning, then a final warning. A third breach suspends Live Chat. You can continue playing with Social moves.',
      },
    ],
  },
  twists: {
    title: 'Special Days',
    intro: 'When the schedule changes, check the broadcast for the rules that apply that day.',
    cards: [
      {
        title: 'Compressed day',
        copy: 'The day can move faster, with some steps closer together.',
      },
      {
        title: 'Return round',
        copy: 'An eliminated player can get a chance to rejoin the season.',
      },
      {
        title: 'Rule swap',
        copy: 'A twist can change the order or rules of that day’s events.',
      },
      {
        title: 'Special elimination',
        copy: 'A one-off decision can take the place of the usual vote.',
      },
    ],
  },
  tribunal: {
    title: 'The Tribunal',
    intro: 'The Tribunal chooses the winner in Classic. Its size depends on the starting cast.',
    note: 'Special or extraordinary removals do not fill Tribunal seats.',
    cards: [
      {
        title: 'Who joins',
        copy: 'In a standard 16-player Classic season, the first five exits are pre-Tribunal and the next nine eligible standard exits fill the Tribunal.',
      },
      {
        title: 'What members remember',
        copy: 'Tribunal members remember your strategy, relationships, promises, and betrayals when judging the finalists.',
      },
      {
        title: 'The final vote',
        copy: 'With two finalists left, each Tribunal member votes for the player they want to win.',
      },
      {
        title: 'If you join the Tribunal',
        copy: 'You still get to cast a vote for the champion.',
      },
    ],
  },
  finale: {
    title: 'Finale',
    intro:
      'In Classic, Final 4 leads into a three-part contest for the last lead, followed by the Tribunal vote.',
    cards: [
      {
        title: 'Final 4',
        copy: 'The safety winner makes the last elimination choice before the final three are set.',
      },
      {
        title: 'Part 1',
        copy: 'All three finalists compete. The winner goes straight to Part 3.',
      },
      {
        title: 'Part 2',
        copy: 'The other two finalists compete for the second spot in Part 3.',
      },
      {
        title: 'Part 3',
        copy: 'The winner becomes the final leader and chooses who joins them in the Final 2.',
      },
      {
        title: 'Final 2',
        copy: 'The Tribunal casts the final votes and chooses the winner.',
      },
      {
        title: 'Public favorite',
        copy: 'If enabled, the season can reveal the audience favorite after crowning the winner.',
      },
    ],
  },
} satisfies Record<string, RulesChapter>

const SEGMENTS: [RulesSegment, ...RulesSegment[]] = [
  {
    label: 'The day',
    title: 'One day in the Hub.',
    summary:
      'Win the lead challenge and you pick who’s at risk. Power of Safety can change the block before the Hub votes someone out.',
    image: 'cinematic-backgrounds/rules-hub-morning.webp',
    rundown: {
      goal: 'Reach the Final 2 and win the Tribunal vote.',
      beats: [
        { label: 'Compete', copy: 'The challenge winner becomes Leader of the Hub for the day.' },
        {
          label: 'Nominate',
          copy: 'The leader puts players on the block, where they are at risk of leaving.',
        },
        {
          label: 'Save',
          copy: 'The Power of Safety winner can take one nominee off the block, including themself.',
        },
        {
          label: 'Vote',
          copy: 'Eligible Hubmates vote to send one of the remaining nominees home.',
        },
      ],
    },
    chapters: [CHAPTERS.daily, CHAPTERS.challenges, CHAPTERS.safety],
  },
  {
    label: 'Backstage',
    title: 'The game between challenges.',
    summary:
      'Use social windows to build trust and line up votes. Watch your Energy, Influence, and Info, and check the Confessional for private decisions.',
    image: 'diary-room/confessional-locked-door.webp',
    chapters: [CHAPTERS.social, CHAPTERS.liveChat, CHAPTERS.confessional],
  },
  {
    label: 'Live vote',
    title: 'The Hub makes the call.',
    summary:
      'Once safety decisions are settled, eligible Hubmates vote to eliminate someone on the block. A twist can change how the night ends.',
    image: 'cinematic-backgrounds/season-archive-gallery.webp',
    prediction: {
      question: 'You’re on the block and you win Power of Safety. Can you use it on yourself?',
      choices: [
        {
          label: 'Yes, save myself',
          feedback: 'Yes. A nominated holder can use the Power of Safety on themself.',
        },
        {
          label: 'Only another player',
          feedback:
            'You can save yourself too. As the holder, you can also choose to keep the nominations as they are.',
        },
      ],
    },
    chapters: [CHAPTERS.twists],
  },
  {
    label: 'Finale',
    title: 'Two seats. One winner.',
    summary:
      'Make the Final 2 and the Tribunal votes for the winner. How you played and how you treated the people who left can shape that vote.',
    image: 'cinematic-backgrounds/tribunal-chamber.webp',
    rundown: {
      goal: 'The final leader chooses who sits beside them for the last vote.',
      beats: [
        {
          label: 'Final 4',
          copy: 'The safety winner makes the elimination choice that sets the final three.',
        },
        {
          label: 'Final 3',
          copy: 'A three-part contest decides who gets to choose the other finalist.',
        },
        {
          label: 'Tribunal vote',
          copy: 'Tribunal members vote for the finalist they want to win.',
        },
      ],
    },
    chapters: [CHAPTERS.tribunal, CHAPTERS.finale],
  },
]

export default function Rules() {
  return <RulesHandbook title="How to Play" segments={SEGMENTS} />
}
