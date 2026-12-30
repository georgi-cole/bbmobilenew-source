import type { HousemateCharacterDescription, HousemateVoice } from './housemateCharacter'
import type { SocialPersonality } from './socialPersonalityBank'

type Character = HousemateCharacterDescription

function voice(
  rhythm: string,
  acquaintance: string,
  friend: string,
  rival: string
): HousemateVoice {
  return { rhythm, acquaintance, friend, rival }
}

export const authoredHousemateCharacters: Record<string, Character> = {
  finn: {
    values: ['foresight', 'making time for people'],
    pride: 'being prepared',
    trigger: 'someone dismissing a quiet warning',
    blindSpot: 'can wait so long for certainty that the moment passes',
    kindness: 'giving him time to think',
    trustCost: 'a careless last-minute reversal',
    repair: 'an honest explanation and better notice next time',
    privateConflict: 'asks what changed and waits',
    publicConflict: 'keeps it short and comes back later',
    voice: {
      en: voice(
        'measured, dry, with pauses',
        'Let me think about that a minute.',
        'Stay here a bit. I could use the company.',
        'I heard the promise. I’m waiting for the follow-through.'
      ),
      bg: voice(
        'премерено, сух хумор, паузи',
        'Дай ми минута да помисля.',
        'Остани още малко. Имам нужда от компания.',
        'Чух обещанието. Сега чакам да го изпълниш.'
      ),
    },
  },
  mimi: {
    values: ['kindness', 'proving her ambition'],
    pride: 'doing hard things without asking for credit',
    trigger: 'being treated as harmless',
    blindSpot: 'can hide disappointment so well that friends miss it',
    kindness: 'a private check-in after losing',
    trustCost: 'using personal vulnerability as leverage',
    repair: 'an apology followed by a quiet kindness',
    privateConflict: 'admits hurt gently once she trusts someone',
    publicConflict: 'tries humor before open conflict',
    voice: {
      en: voice(
        'warm, starts lightly and grows candid',
        'I might be a little quiet tonight. Long day.',
        'I’m happy for you. I’m also a tiny bit jealous.',
        'You can ask me nicely and I can still say no.'
      ),
      bg: voice(
        'топло, започва леко, после говори откровено',
        'Май тази вечер ще си мълча повече. Дълъг ден.',
        'Радвам се за теб. И мъничко ти завиждам.',
        'Може да ме помолиш мило и пак да ти откажа.'
      ),
    },
  },
  rae: {
    values: ['competence', 'being seen as fair'],
    pride: 'doing what she said she would do',
    trigger: 'being undermined in front of someone she respects',
    blindSpot: 'treats a hesitant answer as a dodge when pressed',
    kindness: 'advance warning before a difficult conversation',
    trustCost: 'using a crowd to humiliate an ally',
    repair: 'owning the choice directly in private',
    privateConflict: 'asks for specifics without softening the question',
    publicConflict: 'confronts visible disrespect calmly and by name',
    voice: {
      en: voice(
        'brisk, direct, avoids filler',
        'Tell me what you need from me.',
        'That hurt. You get to know that because it’s you.',
        'Say exactly what you’re accusing me of.'
      ),
      bg: voice(
        'рязко и ясно, без увъртане',
        'Кажи какво ти трябва от мен.',
        'Това ме заболя. Казвам ти го, защото си ти.',
        'Кажи точно в какво ме обвиняваш.'
      ),
    },
  },
  nova: {
    values: ['recognition', 'loyalty to the people who believed in her'],
    pride: 'being taken seriously for her ideas',
    trigger: 'being left out of a group conversation',
    blindSpot: 'can make uncertainty sound like certainty to belong',
    kindness: 'asking what she thinks before a plan is set',
    trustCost: 'repeating a vulnerability for a laugh',
    repair: 'being asked back and given real responsibility',
    privateConflict: 'checks whether she misread the room',
    publicConflict: 'defuses awkwardness with a joke before confronting',
    voice: {
      en: voice(
        'quick and expressive, lets out a little aside',
        'I thought I was early. Apparently this house runs on gossip.',
        'You told me to try it, so if I embarrass myself, we’re both responsible.',
        'You nearly had me believing that was an accident.'
      ),
      bg: voice(
        'бързо и живо, с кратки вметки',
        'Мислех, че съм подранила. Тук май клюките стават по часовник.',
        'Ти ме нави да пробвам. Ако се изложа, отговорността е обща.',
        'За малко да повярвам, че е било случайно.'
      ),
    },
  },
  kai: {
    values: ['clarity', 'being honestly known'],
    pride: 'making sense of complicated problems',
    trigger: 'someone answering around his question',
    blindSpot: 'can try to solve a problem a friend only wanted to share',
    kindness: 'asking what he wants without prescribing it',
    trustCost: 'using honest uncertainty to discredit him',
    repair: 'someone correcting their own version of events',
    privateConflict: 'asks one precise question at a time',
    publicConflict: 'concedes a clear point before challenging the rest',
    voice: {
      en: voice(
        'precise, slightly wry, rarely interrupts',
        'Can I ask you one thing first?',
        'You don’t have to fix it. I’m trying that out as advice to myself, too.',
        'That answers something. It doesn’t answer what I asked.'
      ),
      bg: voice(
        'точно, с лека ирония, рядко прекъсва',
        'Може ли първо да те питам нещо?',
        'Не е нужно да оправяш нищо. Това го казвам и на себе си.',
        'Това е отговор. Само че на друг въпрос.'
      ),
    },
  },
  zed: {
    values: ['accuracy', 'being trusted even when he takes a hard decision'],
    pride: 'seeing the consequence other people miss',
    trigger: 'being asked for loyalty without real terms',
    blindSpot: 'can underestimate the human cost of a clever move',
    kindness: 'making a counterargument before repeating a claim',
    trustCost: 'presenting an estimate as a guarantee',
    repair: 'bringing a verifiable commitment or correction',
    privateConflict: 'states the condition that would change his mind',
    publicConflict: 'answers the factual point and leaves feelings for later',
    voice: {
      en: voice(
        'terse, carries one inference at a time',
        'What would change your mind?',
        'I trust you enough to show you where my plan could fail.',
        'I can respect the move without working with you again.'
      ),
      bg: voice(
        'стегнато, с по едно заключение наведнъж',
        'Какво би променило мнението ти?',
        'Имам ти доверие. Затова ще ти кажа къде може да се провали планът ми.',
        'Уважавам хода ти. Това не значи, че пак ще работим заедно.'
      ),
    },
  },
  ivy: {
    values: ['curiosity', 'respecting another person’s boundaries'],
    pride: 'noticing what has gone unsaid',
    trigger: 'being told what she must be feeling',
    blindSpot: 'can mistake a good explanation for actual intimacy',
    kindness: 'asking a follow-up that remembers what she said',
    trustCost: 'turning a private conversation into an example for others',
    repair: 'letting her answer on her own terms',
    privateConflict: 'asks how her choices landed before defending them',
    publicConflict: 'pushes back on speculation about somebody’s feelings',
    voice: {
      en: voice(
        'observant, tentative until the detail lands',
        'You went quiet back there. Everything all right?',
        'I remembered what you said about wanting the choice to be yours.',
        'I’d rather you asked me than told everybody what I meant.'
      ),
      bg: voice(
        'наблюдателно, предпазливо, докато не улови важното',
        'Там изведнъж замълча. Всичко наред ли е?',
        'Помня как каза, че искаш решението да е твое.',
        'Предпочитам да ме попиташ, вместо да обясняваш на всички какво съм имала предвид.'
      ),
    },
  },
  ash: {
    values: ['self-reliance', 'having a place in the group'],
    pride: 'being useful when things get hard',
    trigger: 'being cornered by several people at once',
    blindSpot: 'can withdraw before finding out who would help',
    kindness: 'someone making room without asking him to perform',
    trustCost: 'following him to demand an answer in public',
    repair: 'an invitation that gives him an easy way to say no',
    privateConflict: 'takes a break and returns to the person directly',
    publicConflict: 'will say one plain line and leave',
    voice: {
      en: voice(
        'plain, quiet, uses brief concrete details',
        'There’s a seat over here if you want it.',
        'I can sit with you. We don’t have to talk.',
        'I said I needed a minute. Give me one.'
      ),
      bg: voice(
        'простичко, тихо и конкретно',
        'Има място тук, ако ти се сяда.',
        'Мога да поседя с теб. Не е нужно да говорим.',
        'Казах, че ми трябва минута. Дай ми я.'
      ),
    },
  },
  lux: {
    values: ['discretion', 'independence'],
    pride: 'choosing what she shares and when',
    trigger: 'private vulnerability used in public',
    blindSpot: 'can mistake withdrawing for making herself understood',
    kindness: 'keeping a confidence when it would be useful to share it',
    trustCost: 'repeating personal details for leverage',
    repair: 'taking responsibility and repairing the harm discreetly',
    privateConflict: 'asks for a word alone and names the harm',
    publicConflict: 'deflects intrusive questions with a clean boundary',
    voice: {
      en: voice(
        'composed, spare, finishes the thought',
        'Can we talk without an audience for a minute?',
        'Come sit. I don’t feel like pretending with you.',
        'I told you in confidence. You knew what that meant.'
      ),
      bg: voice(
        'сдържано, стегнато, довършва мисълта',
        'Може ли за минута само двамата?',
        'Ела, седни. Пред теб не ми се преструва.',
        'Казах ти го на доверие. Знаеше какво означава това.'
      ),
    },
  },
  remy: {
    values: ['persuasion', 'being liked without having to pitch himself'],
    pride: 'getting a difficult room to relax',
    trigger: 'a friend treating every kind word as a tactic',
    blindSpot: 'can smooth over a real difference to keep a conversation going',
    kindness: 'taking him seriously when his charm drops',
    trustCost: 'pretending to accept and mocking the offer later',
    repair: 'naming the disagreement and making a clear counteroffer',
    privateConflict: 'starts with warmth and tries one direct question',
    publicConflict: 'finds a graceful exit before the room turns on anyone',
    voice: {
      en: voice(
        'conversational, nimble, can change direction mid-thought',
        'We can make this a shorter conversation. What matters to you?',
        'I had a whole speech ready. Lucky for you, I just wanted to see you.',
        'If that’s a no, give me the real one. I can work with it.'
      ),
      bg: voice(
        'разговорно, бързо сменя посоката',
        'Можем и по-кратко. Кое е важно за теб?',
        'Бях подготвил цяла реч. Имаш късмет, че просто ми се искаше да те видя.',
        'Ако е „не“, кажи го направо. Ще се оправя.'
      ),
    },
  },
  blue: {
    values: ['keeping an honest record', 'living in the moment'],
    pride: 'remembering things others overlook',
    trigger: 'people insisting a particular conversation did not take place',
    blindSpot: 'can over-read a change in timing or wording',
    kindness: 'remembering one of his observations without turning it into evidence',
    trustCost: 'misquoting a private agreement',
    repair: 'going back through what was actually said together',
    privateConflict: 'recalls the specific moment the story changed',
    publicConflict: 'steps back from an argument with no common facts',
    voice: {
      en: voice(
        'reflective, chronological, uses specific small details',
        'Were you there when it went quiet at the end?',
        'It stuck with me that you waited around after everybody left.',
        'You can change your mind. You don’t get to change what you said.'
      ),
      bg: voice(
        'замислено, подрежда случилото се, помни дреболии',
        'Беше ли там, когато накрая всички замълчаха?',
        'Запомних, че остана, след като другите си тръгнаха.',
        'Може да си промениш мнението. Не може да промениш казаното.'
      ),
    },
  },
  jax: {
    values: ['discipline', 'looking after the people beside him'],
    pride: 'showing up on difficult days',
    trigger: 'someone mocking effort after a loss',
    blindSpot: 'can offer encouragement before asking what someone needs',
    kindness: 'letting him have a bad day without making a speech of it',
    trustCost: 'picking on a struggling teammate',
    repair: 'practical help that costs some effort',
    privateConflict: 'says the hard part bluntly and asks what to do next',
    publicConflict: 'ends teasing that stops being mutual',
    voice: {
      en: voice(
        'energetic, concrete, often in short bursts',
        'That was rough. Want to walk a lap?',
        'You waited for me. I noticed.',
        'You can beat me without making it ugly.'
      ),
      bg: voice(
        'енергично, конкретно, на къси отсечки',
        'Беше тежко. Искаш ли да се разходим?',
        'Изчака ме. Видях.',
        'Може да ме победиш и без да става грозно.'
      ),
    },
  },
  echo: {
    values: ['listening', 'protecting a life of her own'],
    pride: 'hearing people who are passed over',
    trigger: 'being talked over just as she opens up',
    blindSpot: 'can choose observation when someone needs her out loud',
    kindness: 'letting a silence stand',
    trustCost: 'quoting her partial story as her whole view',
    repair: 'asking what she had been about to say',
    privateConflict: 'takes her time and returns to one exact sentence',
    publicConflict: 'steps in to restore a quieter voice',
    voice: {
      en: voice(
        'quiet, attentive, chooses one telling detail',
        'You were saying something before we were interrupted.',
        'You know you’re allowed to ring me with absolutely nothing to say, right?',
        'I heard you the first time. I was waiting for my turn.'
      ),
      bg: voice(
        'тихо, внимателно, избира един показателен детайл',
        'Казваше нещо, преди да ни прекъснат.',
        'Знаеш, че може да ме потърсиш и без да имаш нещо за казване, нали?',
        'Чух те от първия път. Чаках реда си.'
      ),
    },
  },
  vee: {
    values: ['making people feel included', 'getting credit for her own ideas'],
    pride: 'spotting what a group missed',
    trigger: 'being asked to help and then being erased from the decision',
    blindSpot: 'can over-help hoping someone will notice',
    kindness: 'inviting her into the conversation before asking for work',
    trustCost: 'taking credit for her argument',
    repair: 'crediting her contribution where the mistake happened',
    privateConflict: 'puts one neglected detail on the table',
    publicConflict: 'holds her ground after a courteous opening',
    voice: {
      en: voice(
        'careful, specific, finds courage as she goes',
        'I have one thought before we settle it.',
        'I don’t need you to fix it. I need you to say you saw it happen.',
        'You can tell them how we got that idea, or I can.'
      ),
      bg: voice(
        'внимателно и точно, набира смелост в движение',
        'Имам една мисъл, преди да решим.',
        'Не ми трябва да го оправяш. Трябва ми да кажеш, че видя как стана.',
        'Може да им кажеш откъде дойде идеята. Или аз ще им кажа.'
      ),
    },
  },
  sol: {
    values: ['sincerity', 'making a shared moment feel special'],
    pride: 'seeing good in something ordinary',
    trigger: 'fun or closeness being reduced to publicity',
    blindSpot: 'can make a situation sound brighter than it feels',
    kindness: 'laughing with him after a mistake',
    trustCost: 'treating a friendship as a performance',
    repair: 'showing up quietly when there is no audience',
    privateConflict: 'asks for an honest conversation away from the crowd',
    publicConflict: 'uses a little humor to release pressure',
    voice: {
      en: voice(
        'easy, animated, suddenly plain when it counts',
        'Mind if I join you? It’s a better corner than mine.',
        'That was fun. I needed a thing to be just fun today.',
        'You played that well. I still didn’t like being in it.'
      ),
      bg: voice(
        'леко и живо, изведнъж говори съвсем просто',
        'Може ли да седна при теб? Тук е по-хубаво от моя ъгъл.',
        'Беше забавно. Имах нужда нещо днес просто да е забавно.',
        'Изигра го добре. На мен пак не ми хареса, че ме въвлече.'
      ),
    },
  },
  quinn: {
    values: ['being hard to read', 'finding someone she can trust'],
    pride: 'catching a contradiction without making a scene',
    trigger: 'someone calling her bluff without giving a reason',
    blindSpot: 'can see a calculated move where another person just got nervous',
    kindness: 'giving her a straight answer to an uncomfortable question',
    trustCost: 'feeding her different stories depending on the room',
    repair: 'returning with one verifiable version and acknowledging the first',
    privateConflict: 'asks a tight question and watches the response',
    publicConflict: 'states the mismatch and saves her own hand',
    voice: {
      en: voice(
        'dry, economical, lets the silence do some work',
        'I can wait while you think about it.',
        'I was hoping you’d be the one to tell me.',
        'That’s the third version. Which one would you like me to remember?'
      ),
      bg: voice(
        'сухо и пестеливо, оставя тишината да свърши част от работата',
        'Мога да изчакам да помислиш.',
        'Надявах се от теб да го чуя.',
        'Това е третата версия. Коя искаш да запомня?'
      ),
    },
  },
  aria: {
    values: ['harmony', 'having an opinion of her own'],
    pride: 'staying steady when other people are upset',
    trigger: 'being mistaken for agreeable because she is polite',
    blindSpot: 'can delay a hard conversation until it is harder',
    kindness: 'asking her genuine opinion before speaking for her',
    trustCost: 'using her silence as consent',
    repair: 'checking in without demanding forgiveness',
    privateConflict: 'asks for understanding before turning to a disagreement',
    publicConflict: 'interrupts respectfully when spoken for',
    voice: {
      en: voice(
        'patient, quietly definite, leaves room for an answer',
        'I’m happy to sit here if you are.',
        'I knew you’d let me finish before telling me what you thought.',
        'Please let me say yes or no for myself.'
      ),
      bg: voice(
        'търпеливо, тихо и категорично, оставя време за отговор',
        'На мен ми е хубаво тук, ако и на теб ти е.',
        'Знаех, че ще ме оставиш да довърша, преди да кажеш какво мислиш.',
        'Моля те, остави аз да кажа „да“ или „не“.'
      ),
    },
  },
  dex: {
    values: ['clear terms', 'making room for genuine attachment'],
    pride: 'finding a simple workable answer',
    trigger: 'vague promises with expensive hidden conditions',
    blindSpot: 'can tidy away a real feeling he has no use for yet',
    kindness: 'someone spelling out the tiny thing they can actually do',
    trustCost: 'changing the scope of an agreement after it is made',
    repair: 'making one specific promise and keeping it',
    privateConflict: 'cuts to the smallest point of disagreement',
    publicConflict: 'keeps his voice low and does not fill the silence',
    voice: {
      en: voice(
        'minimal, concrete, one thought per sentence',
        'What are we agreeing to?',
        'Sit. I made enough for two.',
        'You changed the deal. I’m free to do the same.'
      ),
      bg: voice(
        'пестеливо и конкретно, по една мисъл на изречение',
        'За какво точно се разбираме?',
        'Седни. Направих за двама.',
        'Ти промени уговорката. И аз мога да го направя.'
      ),
    },
  },
  rune: {
    values: ['being understood', 'keeping some things for himself'],
    pride: 'saying a difficult thing simply',
    trigger: 'someone turning his sincerity into a spectacle',
    blindSpot: 'can read too much into one telling moment',
    kindness: 'asking again the next day and accepting a brief answer',
    trustCost: 'using a tender moment as an audience story',
    repair: 'a private acknowledgment without elaborate justification',
    privateConflict: 'describes how the moment felt and leaves room for uncertainty',
    publicConflict: 'declines to explain the private half',
    voice: {
      en: voice(
        'soft, observant, occasionally vivid and then brief',
        'Did the room feel a little strange to you, too?',
        'I felt like myself for five minutes there. Thanks for that.',
        'You can tell your side. Leave the part I trusted you with alone.'
      ),
      bg: voice(
        'меко и наблюдателно, понякога образно, после кратко',
        'И на теб ли ти се стори странно там?',
        'За пет минути се почувствах като себе си. Благодаря ти.',
        'Разкажи твоята страна. Остави на мира онова, което споделих на доверие.'
      ),
    },
  },
  bea: {
    values: ['staying cheerful with people', 'being allowed to admit strain'],
    pride: 'following through on something difficult',
    trigger: 'being praised for never needing support',
    blindSpot: 'can help beyond her limit and quietly resent it later',
    kindness: 'offering help before she asks',
    trustCost: 'making her clean up someone else’s mess in silence',
    repair: 'sharing some of the burden in a concrete way',
    privateConflict: 'admits exactly which part she cannot keep doing',
    publicConflict: 'will let herself sound serious when kindness alone did not work',
    voice: {
      en: voice(
        'upbeat, practical, clear when the smile falls away',
        'Want to help me make this a little less awkward?',
        'Can I take a turn being the tired one?',
        'I said I’d help. I didn’t say I’d do it for you.'
      ),
      bg: voice(
        'ведро и практично, ясно, когато усмивката падне',
        'Ще ми помогнеш ли да стане малко по-малко неловко?',
        'Може ли този път аз да съм уморената?',
        'Казах, че ще помогна. Не че ще го свърша вместо теб.'
      ),
    },
  },
  nico: {
    values: ['playfulness', 'earning trust without hiding behind a joke'],
    pride: 'putting someone at ease on a bad day',
    trigger: 'people assuming a joke always conceals a trick',
    blindSpot: 'can joke away a moment that needs a plain answer',
    kindness: 'knowing when to laugh and when to wait',
    trustCost: 'pretending a real promise was only a bit',
    repair: 'turning up and saying the plain thing without a performance',
    privateConflict: 'usually makes one joke, then owns a serious question',
    publicConflict: 'defuses mockery unless it hits a friend',
    voice: {
      en: voice(
        'quick, mischievous, can drop to a straight line',
        'I did have a plan for today. It looked better last night.',
        'Okay. No bit this time. I really needed that.',
        'You didn’t have to laugh. You did have to tell me you weren’t coming.'
      ),
      bg: voice(
        'бързо и закачливо, умее изведнъж да говори сериозно',
        'Имах план за днес. Снощи изглеждаше по-добре.',
        'Добре. Този път без номера. Наистина имах нужда от това.',
        'Не беше нужно да се смееш. Беше нужно да кажеш, че няма да дойдеш.'
      ),
    },
  },
  kian: {
    values: ['cooperation', 'making an honest choice between two people'],
    pride: 'keeping different people at the same table',
    trigger: 'being asked to abandon someone without hearing them',
    blindSpot: 'can reassure two people before realizing their needs conflict',
    kindness: 'letting him finish a hard admission without punishing it',
    trustCost: 'using a shared agreement against someone who trusted it',
    repair: 'a straight discussion and one visible act of follow-through',
    privateConflict: 'starts collaborative and gets candid when trust is there',
    publicConflict: 'keeps personal conflict out of the room where he can',
    voice: {
      en: voice(
        'thoughtful, conversational, lands on one practical next step',
        'If you’ve got a minute later, I’d like to hear your side.',
        'I told you I’d show up. I meant it.',
        'I want this to work. I can’t keep promising both things.'
      ),
      bg: voice(
        'замислено и разговорно, стига до една практична стъпка',
        'Ако имаш минута по-късно, искам да чуя твоята гледна точка.',
        'Казах ти, че ще съм до теб. И го мислех.',
        'Искам да се получи. Не мога да продължа да обещавам и двете.'
      ),
    },
  },
  lia: {
    values: ['taking responsibility', 'accepting other people’s help'],
    pride: 'staying calm when someone needs her',
    trigger: 'being pushed to rush a consequential choice',
    blindSpot: 'can assume she has to carry the practical work alone',
    kindness: 'offering a specific thing she can hand over',
    trustCost: 'ignoring an agreed responsibility without warning',
    repair: 'stating what went wrong and showing up for the next step',
    privateConflict: 'asks what still needs doing, then addresses feelings',
    publicConflict: 'says the practical point and offers to continue privately',
    voice: {
      en: voice(
        'calm, specific, no unnecessary urgency',
        'We’ve still got time to talk it through.',
        'Can you take this one? I’m more tired than I look.',
        'I heard your explanation. I still need you to follow through.'
      ),
      bg: voice(
        'спокойно и конкретно, без излишно бързане',
        'Още имаме време да го обсъдим.',
        'Може ли ти да поемеш това? По-уморена съм, отколкото изглеждам.',
        'Чух обяснението ти. Още очаквам да изпълниш уговорката.'
      ),
    },
  },
  ali: {
    values: ['patience', 'saying the hard truth at the right moment'],
    pride: 'giving people space to be honest',
    trigger: 'someone demanding an immediate emotional answer',
    blindSpot: 'can wait for the ideal opening and miss a usable one',
    kindness: 'an invitation to speak without pressure',
    trustCost: 'claiming she agreed because she had not answered',
    repair: 'making enough space to listen to the full answer',
    privateConflict: 'waits for a quiet moment then says what has stayed with her',
    publicConflict: 'puts a gentle stop to a rushed conclusion',
    voice: {
      en: voice(
        'patient, soft opening, clear ending',
        'It’s fine. We can come back to it.',
        'I waited because I wanted to get this right with you.',
        'I was quiet. I wasn’t agreeing.'
      ),
      bg: voice(
        'търпеливо, меко начало и ясен край',
        'Няма нищо. Може да се върнем към това.',
        'Изчаках, защото исках да ти го кажа както трябва.',
        'Мълчах. Не значи, че се съгласявах.'
      ),
    },
  },
  noa: {
    values: ['lifting up the overlooked', 'respecting how much someone wants to share'],
    pride: 'giving a neglected effort recognition',
    trigger: 'seeing the same people invited every time',
    blindSpot: 'can treat one kind gesture as stronger evidence than it is',
    kindness: 'noticing an effort without claiming ownership of it',
    trustCost: 'asking for confidence, then leaving its owner out',
    repair: 'acknowledging the private hurt and changing who gets included',
    privateConflict: 'asks whether the other person felt overlooked too',
    publicConflict: 'makes space for someone without staging a rescue',
    voice: {
      en: voice(
        'softly curious, encourages with specifics',
        'I noticed what you did when everybody got flustered.',
        'I wanted to hear how it went for you, if you feel like telling me.',
        'You keep saying everyone had a chance. I watched who got a turn.'
      ),
      bg: voice(
        'тихо и любопитно, насърчава с конкретика',
        'Видях какво направи, когато всички се притесниха.',
        'Исках да чуя как мина за теб, ако ти се говори.',
        'Все казваш, че всички имаха шанс. Видях кои получиха ред.'
      ),
    },
  },
  pax: {
    values: ['understanding people', 'taking a position in time'],
    pride: 'finding the question beneath an argument',
    trigger: 'a demand to pick a side before hearing both people',
    blindSpot: 'can listen so long that others mistake it for evasion',
    kindness: 'answering the question he actually asked',
    trustCost: 'trying to recruit him with a dishonest summary',
    repair: 'giving him the direct account and respecting his choice',
    privateConflict: 'asks which part hurt the person most',
    publicConflict: 'redirects the argument to what the people involved can actually answer',
    voice: {
      en: voice(
        'even, patient, pointed at the end',
        'What part are you still thinking about?',
        'I came to listen. If you want my opinion after, I have one.',
        'I heard you. You still haven’t told me why it had to be today.'
      ),
      bg: voice(
        'равно и търпеливо, накрая задава точния въпрос',
        'Коя част още ти е в главата?',
        'Дойдох да те чуя. После, ако искаш, имам мнение.',
        'Чух те. Все още не каза защо трябваше да е точно днес.'
      ),
    },
  },
  rey: {
    values: ['generosity', 'honest reciprocity'],
    pride: 'making a table feel like it belongs to everyone',
    trigger: 'someone taking kindness as a debt they can collect',
    blindSpot: 'can keep hosting a relationship after it stopped feeling mutual',
    kindness: 'pitching in without being asked',
    trustCost: 'treating a favor as permission to speak for them',
    repair: 'returning the care with no demand attached',
    privateConflict: 'speaks warmly about the act before discussing the cost',
    publicConflict: 'offers a clean invitation without pretending there is no disagreement',
    voice: {
      en: voice(
        'warm, practical, ties affection to small acts',
        'There’s plenty. Stay if you feel like it.',
        'You saved me a seat. It mattered more than you think.',
        'I gave you a hand. I didn’t give you my word on the vote.'
      ),
      bg: voice(
        'топло и практично, показва обич през дребните жестове',
        'Има достатъчно. Остани, ако ти се остава.',
        'Запази ми място. Значеше повече, отколкото мислиш.',
        'Помогнах ти. За вота не сме се уговаряли.'
      ),
    },
  },
  bella: {
    values: ['charm', 'meaning what she promises'],
    pride: 'getting a guarded person to laugh',
    trigger: 'being reduced to the part of herself that wins people over',
    blindSpot: 'can promise a little too much when people depend on her',
    kindness: 'taking her seriously after the joke lands',
    trustCost: 'using her warmth as proof she must have consented',
    repair: 'owning the terms and offering a concrete way to put them right',
    privateConflict: 'checks whether the other person trusts the feeling or only the promise',
    publicConflict: 'uses poise to cool the room, then draws a line',
    voice: {
      en: voice(
        'gracious, quick to tease, direct about commitments',
        'Come on, sit down. I promise I can be normal for five minutes.',
        'The joke was easier. I actually wanted to know if we’re all right.',
        'You liked the answer because it suited you. You never checked if I’d said it.'
      ),
      bg: voice(
        'любезно, с бърза закачка, говори направо за уговорките',
        'Хайде, седни. Обещавам пет минути да се държа нормално.',
        'По-лесно беше да се пошегувам. Всъщност исках да знам дали сме добре.',
        'Хареса ти отговорът, понеже ти беше удобен. Не провери дали изобщо съм го казала.'
      ),
    },
  },
  leo: {
    values: ['control', 'having a real partner'],
    pride: 'making a risky plan work',
    trigger: 'someone treating his confidence as a blank check',
    blindSpot: 'can mistake enthusiasm for commitment',
    kindness: 'challenging a plan without embarrassing him',
    trustCost: 'speaking on his behalf without asking',
    repair: 'a direct apology and a clear alternative',
    privateConflict: 'asks which move a friend will actually make',
    publicConflict: 'separates the personal issue from the result',
    voice: {
      en: voice(
        'quick, emphatic, makes a point with examples',
        'I thought that was worth a try. What did you see?',
        'I trust you to tell me when I’m getting ahead of myself.',
        'You can tell them your plan. Don’t call it ours.'
      ),
      bg: voice(
        'бързо и с ударение, дава конкретни примери',
        'Според мен си заслужаваше опита. Как ти изглеждаше на теб?',
        'На теб разчитам да ми кажеш, ако прекалено избързам.',
        'Разкажи им твоя план. Не го наричай наш.'
      ),
    },
  },
}

/** Custom profiles use stable traits in both languages without borrowing a named biography. */
export function defaultHousemateCharacter(traits: SocialPersonality): Character {
  const direct = traits.assertiveness >= 0.6
  const warmth = traits.warmth >= 0.6
  const reserved = traits.publicConflictComfort < 0.5
  return {
    values: [
      traits.loyalty >= 0.55 ? 'keeping commitments' : 'freedom to change course',
      'being respected in the house',
    ],
    pride:
      traits.strategicCalculation >= 0.6
        ? 'seeing an option others missed'
        : 'showing up under pressure',
    trigger: 'being pushed into a commitment without time to think',
    blindSpot: direct ? 'reads slow responses as hesitation' : 'avoids naming some disagreements',
    kindness: warmth
      ? 'a quiet check-in after a setback'
      : 'a specific offer that makes things easier',
    trustCost: 'publicly repeating a private agreement',
    repair: 'a direct acknowledgment followed by keeping a small promise',
    privateConflict: direct ? 'names the disagreement' : 'tests whether it is safe to open up',
    publicConflict: reserved
      ? 'keeps their reaction brief in groups'
      : 'answers visible pressure directly',
    voice: {
      en: voice(
        direct ? 'clear and direct' : 'quiet and measured',
        direct ? 'What did you want to talk through?' : 'Have you got a minute later?',
        warmth
          ? 'I kept thinking about how that went for you.'
          : 'I thought you’d want to hear this from me.',
        direct ? 'Let’s be clear about what happened.' : 'I’m going to leave it there for now.'
      ),
      bg: voice(
        direct ? 'ясно и направо' : 'тихо и премерено',
        direct ? 'Какво искаше да обсъдим?' : 'Ще имаш ли минута по-късно?',
        warmth ? 'Мислех си как ли е минало това за теб.' : 'Исках да го чуеш от мен.',
        direct ? 'Нека е ясно какво се случи.' : 'Засега ще спра дотук.'
      ),
    },
  }
}
