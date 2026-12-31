# Täglich — working on this repo

A German spaced-repetition PWA. Read this before changing anything; the
architecture has a few hard constraints that are easy to break by accident.

## Run it

```bash
python3 -m http.server 8000    # then open http://localhost:8000
node tools/validate-vocab.mjs  # word list is well-formed
node tools/check-html.mjs      # every inline script still parses
```

Run both checks before pushing. CI runs them on every branch and blocks the
deploy if either fails.

## Layout

| File | What it is |
| --- | --- |
| `index.html` | The entire app — styles, React (vendored), and all logic |
| `vocab.json` | The word list. **Add words here, never in `index.html`** |
| `sw.js` | Service worker: offline support and update delivery |
| `tools/` | Validators run locally and in CI |
| `.github/workflows/` | `check.yml` on every branch, `deploy.yml` on `main`, `reminders.yml` hourly |

## Adding words — the common task

Append to `items` in `vocab.json`, then run `node tools/validate-vocab.mjs`.
Nothing else. No code change is needed, and the UI adapts on its own:

- A new CEFR level (say the first `B2` word) makes a `B2` filter tab and a `B2`
  row in the home-screen progress tracker appear automatically. `USED_LEVELS`
  is derived from the data, not hardcoded.
- A new `tp` (topic) becomes a filter chip automatically.
- Cards are generated from `t` — see the table below.
- Set `d` if the word is easy or hard for its level (see "The path").

### Item schema

```jsonc
{
  "id": "n42",                    // unique, stable — progress is saved against it
  "t": "n",                       // n noun | v verb | a adjective | d small word (adverb, particle)
                                  // k connector | p phrase | g grammar drill
                                  // o word-order drill | c case/ending drill (see below)
  "art": "die",                   // nouns only: der | die | das
  "de": "Wohnung",                // bare German word — NO article here
  "pl": "Wohnungen",              // nouns only: plural without "die". Leave out if there is none;
                                  // a word that is always plural (Eltern) has pl equal to de
  "en": "flat, apartment",        // English gloss
  "lv": "A1",                     // A1 A2 B1 B2 C1 C2
  "tp": "Umzug",                  // topic; free text, becomes a filter chip
  "s": [                          // optional (required for t:"g")
    "Wir suchen eine Wohnung.",   // German sentence
    "We're looking for a flat.",  // English translation
    "Wohnung"                     // the word to blank out — must appear in s[0]
  ]
}
```

Keep `en` different from every other word's `en`: a card can show only the English, so
two words with the same gloss cannot be told apart. Add a short hint in brackets if needed.
Newer items are written one per line to keep the file small. Write sentences yourself or
credit their source, and don't paste in text from dictionaries.

`id` is the one field you must never reuse or change: saved progress, the SRS
schedule, and the mastery tracker are all keyed on it. Changing an existing
`id` silently resets that word's history for every user.

### Which cards each type produces

| `t` | Cards generated |
| --- | --- |
| `n` | produce, gender (der/die/das), cloze |
| `p` | produce, listen |
| `g` | cloze only — the drill *is* the sentence, so `s` is required |
| `o` | order — tap the parts of the sentence into place |
| `c` | case — pick the right form from `opts` |
| others | produce, plus cloze when `s` is present |

Grammar drills (`t: "g"`) may put `___` directly in `s[0]`; for everything else
the app blanks `s[2]` out of the sentence itself.

### Sentence drills: word order (`o`) and cases (`c`)

These teach structure rather than a word, so they are kept out of the word
browser and the word games (`DRILL_TYPES`). Both need `why`: one plain-English
sentence shown after every answer, right or wrong. Keep it short and concrete.

```jsonc
{
  "id": "o02", "t": "o", "lv": "A1", "tp": "Satzbau",
  "de": "Morgen | *fahre | ich | mit dem Zug | nach Berlin.",
  "en": "Tomorrow I'm taking the train to Berlin.",
  "fix": 1,                        // optional: leading chunks already placed
  "alt": ["..."],                  // optional: other correct orders, same chunks
  "why": "Verb second, then the person. ..."
}
```

- `|` splits the sentence into tiles. Keep phrases that move together in one
  tile (`mit dem Zug`), so the drill is about the rule, not about shuffling words.
- `*` marks every verb part (finite verb, infinitive, participle, separable
  prefix). The answer underlines them, which is how the learner *sees* verb
  second / verb last.
- Use `fix` to pin the start when the drill tests one rule, e.g. pin `Morgen` to
  force inversion, or pin the main clause to test the `weil` clause.
- Any order that is also correct and natural goes in `alt`, or the learner is
  marked wrong for good German. Matching ignores case and punctuation.
- The first loose tile is shown lowercased. Don't start a sentence with a noun
  or `Sie` unless that chunk is pinned with `fix`.

```jsonc
{
  "id": "c14", "t": "c", "lv": "A2", "tp": "Fälle",
  "de": "Ich stelle die Lampe neben ___ Fernseher.",
  "en": "I'm putting the lamp next to the TV.",
  "opts": ["der", "den", "dem", "des"], "ans": "den",
  "why": "stellen means you move it somewhere (wohin?). Movement takes the accusative: den."
}
```

- Exactly one `___`. `opts` are shuffled by the app and must include `ans`.
- Don't offer a distractor that is also correct (`am Kino` next to `im Kino`).

Drills join the daily lesson one at a time, once their tier is open (below).

### The path: stations, tiers and `d`

Learners start from zero, so words open in order. This is all driven by the data:

- `units` in `vocab.json` lists the beginner stations. A word joins one with
  `"u": 3`; it must be A1 and have a very simple sentence, using only words from
  earlier stations. Give it a picture with `"em": "🍞"` if a clear emoji exists.
- Every other word has a difficulty inside its level: `"d": 1` easy, `2` (default),
  `3` hard. Level plus difficulty is a *tier* (`A1-1`, `A1-2`, … see `tierOf`),
  and the app cuts each tier into stations of nine by itself.
- `openTiers()` opens a level's tier 2 at 50% and its tier 3 at 75%, together with
  tier 1 of the next level. The level test is offered at 90%. Tiers never close.
- A word in a closed tier is never asked, but its progress is kept.

### Short lessons (`tips`)

A tip is a read-only card followed by one or two of its questions. It keeps coming
back with different questions until three of the last four were right.

```jsonc
{
  "id": "t03", "lv": "A1", "u": 4,   // u: first station it may follow, or d: 1-3 for a tier
  "title": "a = ein or eine",
  "lines": ["der and das words take ein. die words take eine."],  // one or two short lines
  "ex": [["der Hund → ein Hund", "a dog"]],
  "q": [{ "de": "Das ist ___ Hund.", "en": "This is a dog.", "opts": ["ein", "eine"], "ans": "ein" }]
}
```

- The array order is the teaching order: `pickTip()` starts the first rule that is ready.
- `lines[0]` is also shown after a wrong answer, so it must state the rule by itself.
- Use words from the rule's own station or earlier. For a rule the learner must apply to a
  new word, add "(new word, use the rule)" to `en`.
- A wrong option must be wrong German, or clearly not what `en` says.
- Say what the exceptions are, and check every rule against a grammar source.

### How a lesson behaves

`buildLesson()` returns a fixed number of questions (`save.lessonLen`). These rules
come from the learner, so don't undo them:

- Teach first: a new word, or one that has faded, is shown before it is asked.
- A miss comes back twice in another form, for at most `MAX_MISSES` words. After
  that it waits until tomorrow. A lesson must always end.
- der/die/das is never a blind guess: three nouns are shown in their colours, then
  two are asked, and `genderWhy()` gives the reason.
- After `WARMUP_AFTER` days away the first lesson is a refresher with no new words.
- New words slow down while many reviews are waiting.

### The 5-minute day

The learner has 5 to 20 minutes a day. One run (`playRun()`) is a lesson, then a city game
from `RUN_GAMES` or the raccoon's gate, about 20 answers. Then the day is done and says so.

- `save.run` holds the next stop, so a run can be left and finished later the same day.
- New words a day follow the minutes really played (`newToday()`), unless a number is picked.
- "Prove it" on the home screen (`buildSkip()`) asks a building's new words once. Right ones
  return in 14 days, wrong ones are taught as usual.
- Ids in `easy` in `vocab.json` look like their English twin (Wasser, Garten). They are shown
  once, asked once, come back after `EASY_DAYS`, and don't use up the daily amount.
- A word never missed climbs `LADDER` (1, 4, 12, 35, 90 days). A miss steps back two rungs.
- Games pick words that are due first, so playing replaces reviews.

### Five skills, and how games pick words

`save.skills[id]` scores every word 0-4 in spelling, pictures, listening, meaning and
sentence use. Every question and game answer updates the skills it tests
(`exSkills()`, `recordSkills()`). `save.prog` stays the review schedule. All games
share these scores. The learner asked for these rules, so don't undo them:

- A game never starts again from the first words. `buildRound()` moves forward along
  the path, and a word that sits well steps back in every game.
- New words are shown before a game asks them, with "I know this one" to skip ahead.
- Each game has levels 1-20 in `save.games`. Difficulty comes from `ramp(lv, easy, hard)`,
  and `GAME_STEPS` says what changes. Reaching the goal moves up one level; two weak
  rounds in a row move down one.
- Two right game answers for a word in a day count as one review, never more.

### City lights

A window is one word, and its light says how fresh that word is (`lightOf()`): 3 on, 2 flickering
between on and faded (not refreshed lately or missed once), 1 flickering between faded and off, 0 off (long overdue
or often wrong). Adam asked for these four. The steps differ in time, never by lighting half a window. He likes the first flicker
(`.rusty`) exactly as it is: don't change its look or timing.

- "How late" is measured against the word's own review interval, so a well-known word stays lit for longer.
- The home screen stays bare: one tap picks a building, a second tap opens it (`House`) with its lights, its words and
  "Licht an!". Adam turned down that detail on the home screen itself, so don't add cards about lights there.
- "Licht an!" starts a `fix` lesson (`buildFix()`): its darkest `FIX_WORDS` words, dark ones
  taught first, filled up to eight questions. A right answer there also takes 2 off `save.miss`, or an
  often-missed word could never light up again.
- Lights only show practice. They never close a building, a game or a gate.

### Parks

A park stands between two buildings and holds three short conversations. It teaches no new words: everything said in it
comes from the buildings before it, however far back. `parks` in `vocab.json`; no code is needed for a new one that uses an existing `look`.

```jsonc
{"id": "zoo", "u": 23, "look": "zoo", "name": "Zoo im Park", "en": "...", "em": "🦁", "talks": [   // u: the station it follows,
  {"id": "zoo-1", "en": "Feed the animals", "who": "Paul", "t": [                                   // or "tier": "A1-2", "n": 2
    ["he says", "English", "his reply", "English", ["wrong reply", "wrong reply"], ["other right way"]]],
   "end": ["Lecker!", "Tasty!"]}]}
```

- Adam's rules: the first park comes right after "Im Park" (station 12), then one every 4 to 8 buildings, at a spot that fits what
  the lessons before it taught (a café once he can order, a zoo after the animals). Never at random.
- `validate-vocab.mjs` fails on a word that isn't taught before the park. Say it with other words; don't loosen the check.
- The check knows a word from its building on, in the forms the app can make. An irregular form (`fährst`, `weiß`) goes in `forms` in
  `vocab.json`, form first, so the check and the lights both know it.
- After A1-1 the buildings are cut by position and shift when words are added, so place a park by `tier` and `n`, with words that don't depend on the cut.
- Each park adds one way to talk (`PARK_NEW`, `talkTurns()`) and keeps the older ones. A new park at the end of the list needs a new way
  too: from the ninth park on, one name in `PARK_WAYS` and what it does in `talkTurns()`.
- Adam's rule for doing one again: the basic version always stays, exactly as it was, and comes first; then the harder one
  (`hardTurns()`). There all three choices are the same reply, and the wrong ones have one mistake in grammar, a word or the
  spelling, with the reason shown after a miss. From the second time on, two of the five are typed. `save.talks` counts them.
- The wrong ones are made from the reply by `grammarSlips()`, `spellSlips()` and `wordSlips()`. After adding conversations, print what
  they make and read it (small words like einen are never misspelled, Adam found that silly; their endings are the test): a "wrong" one that is good German goes in `REAL_WORDS`, and a verb with odd forms in `IRREGULAR`.
- A conversation left alone too long (`TALK_REST` days) makes the park's lamp flicker, until he has it again either way.
- A wrong reply in the basic version must be correct German that clearly doesn't fit. Any other natural way to say the right one goes in the last list.
- `"you": true` swaps the roles: he says the first column and hears the reply.
- A miss dims only the words his answer lacked (`onSay`), and comes back once at the end.
- `save.parks[park][conversation]` counts how often each was finished. Never change an `id`. Three stages: lamps, leaves and flowers, people.
- A park never blocks anything. A day's run ends in one instead of a game while someone in an open park is still waiting (`talkDue()`).

### The Words screen

Words are listed in the same buildings as the city (`UNITS`), never by `tp`: a topic is far bigger than the
building with its name (Zuhause has 8 words in the building and 91 in the topic), so a lit building looked
unfinished. "Mine" is every word he has touched anywhere (`touched()`), feed and closed levels included.
The kinds (Verbs, Nouns, …) list words across buildings. A search looks through the whole app.
No light windows here: Adam wants those only in the city and inside an opened building.

- Two views, `save.wordView`: buildings or one plain list. Picking a kind shows the list, all kinds goes back to his view.
- `save.saved` is what he keeps himself: `w:`, `t:` or `f:` plus the id of a word, rule or fact, and when. He saves a word
  from its row or after a mistake in a lesson, and facts, rules and new words from the feed. Feed questions have no save button.
- A saved rule or fact shows its record like a word does (`NoteRow`): the bars are its last answers. Rules count in
  `save.tips` (`n`, `r`), facts in `save.feed.facts[id].h`. Trivia is never asked, so it only says so.

### Asteroids

The learner's own idea: rocks fall on his street, each right letter is one shot from the TV
tower, and a word that lands dents a house. After the wave every dented house is repaired by
seeing its word and spelling it with no clock, so a round always ends whole.

- A game with `opens: 100` in `GAMES` stays shut until that many words are met (`gameAway()`).
  The city games all have one and sit at the top of the Games screen, locked or not, in the order they open; the first
  ones open early. The basic games have none. The learner asked for this.
  Home shows the next one with its countdown. A game once played never shuts again.
- Endless (`round.endless`, `endlessRound()`) is chosen before the wave starts. Every rock is 2.5% quicker, ten hits rebuild a
  house, and it ends when all four are down. Its best run is `save.best.endless`, and it has no levels.
- Two rocks in the air never start with the same letter: the first letter picks the rock.

### Bin day

Bags of words fall and he flicks each into its bin. The lids are `sorts` in `vocab.json`: a
German name, `en`, and the noun ids that belong there. Leave out a word that fits two lids
(Fisch, Huhn), and people and body parts. Halfway the lids become der, die, das for the same
words, because the first half showed each with its article. What went wrong is sorted again
at the end with no clock.

### Taxi

A passenger says where to go in German and he steers with three buttons, a tap or the arrow keys. The boards over
the crossing are his own words as pictures. `taxiOrder()` builds what is said, the English and the crossings.

- `beim` or `bei der` follows the article, so the dative is heard long before it is taught. `taxiWord()` leaves out
  nouns that change in the dative (der Löwe, dem Löwen). A new kind of order must be correct for every noun it can get.
- From level 5 the words are only spoken. "Can't listen now" writes them, and then the answer trains meaning, not listening.
- Driving straight past a wrong board counts: doing nothing is the right answer there.
- A wrong order comes back once before the end. A ride of four without a mistake earns a tip ("Stimmt so!").

### Blackout

The raccoon pulls the plug and four streets go dark. Each is a short stage of Bin day, Taxi, Asteroids and the fight
(`BLACKOUT`), and right answers switch windows on. `blackoutRound()` builds a stage from his own level in that game.

- `save.blackout` keeps the street he is at and the words he missed. The raccoon holds those words at the end.
- Every street is saved by `blackoutStage()`, so he can stop after any of them and the day still counts.
- Losing a street only makes the next try easier. It never costs a street that is lit.
- The first finish each week gives a surprise bag, and the card on the home screen shows until then.
- A game used as a stage gets `round.tag` ("Street 2 of 4"): it is shorter and its houses start dark.
- `.dark-out` darkens the scene colours in every theme.

### The raccoon holds the keys

New words come one building (unit) at a time. When every word before the next building
has been met, `gateOf(save)` returns the fight that opens it, and `finishRound()` adds the
unit to `save.areas` on a win. Rules from the learner:

- Stations are grouped by `districts` in `vocab.json` (`from`/`to` stations, or a `tier`).
  The first way into a district is a longer fight over the whole district before it,
  recorded in `save.gates`. It is the same gate, never a second one. Don't change a
  district `id`: progress is saved against it.
- Home always shows the next three unlocks (`nextUnlocks()`).
- Losing never blocks: it leads to a short practice of the missed words
  (`buildRescue()`) and straight back to a weaker raccoon (`save.gateTries`).
- Whatever is already open or met stays open. A gate only holds back new words.
- To unlock something else along the path, hang it on `save.areas` or `areaOpen()`.

### The fight adjusts to him

He never lost and asked for tight fights that an item can save. `save.fight` holds the raccoon's strength (0-16) and the
learner's own speed, and `fightNext()` moves both after every fight. The aim is two wins in three, four in five with items.

- The clock is his usual time times `fightPace()`, so it is tight for anyone. A stronger raccoon also has more points and asks
  for more spelling. A mistake costs a heart and gives him a point back.
- Simulate many fights for weak, average and strong players before changing a number.
- Losing at a gate still makes the next try easier (`round.tries`).
- Everything in a fight must fit a small phone without scrolling, because the clock runs.

### The shop

`shop` in `vocab.json` is keyed by word id, so a new item needs no code. The word must be
a noun with a picture (`em`), and a clue must never contain the German word.

```jsonc
"b020": {"price": 3, "effect": "first", "clues": ["Barks, and raccoons hate it", "Man's best friend."]}
```

- The sign says what an item does, never its name, letter count or article colour. Ten items
  are on the shelves, and one box at the bottom takes article and word together ("der Kaffee").
- The learner asked for no help at all: no letter tiles, no der/die/das buttons, no typo hints.
  The shop has its own keyboard (`Keys`) because the phone's would suggest the word.
- `readOrder()` finds the item he meant by the closest spelling. A wrong spelling or article
  takes that item off the shelf until tomorrow, shows the word, and costs no bottles.
- Only words already met are on sale (`onSale()`).
- Boxes that use `Keys` go through `useTyped()`, so letters and delete work at the cursor, for our keys and a real
  keyboard alike. He also plays on a Windows computer: try typing changes with a real keyboard and mouse too.
- `Restock` counts down to the next filling, at his own midnight (`shopDay()`).
- The shelves fill once a day and never again that day, even when sold out (`needsStock()`). He wants a reason to check daily.
- Bottles come from finished rounds (`finishRound()`): 3, or 5 when the goal is reached. The feed
  gives 2 or 3 for every ten answers. They are never taken away or sold.
- Effects are in `EFFECTS` and work inside `RaccoonFight`. He taps an item when he wants it, and each one must be seen
  working. Only tapped items are used up (`round.gear`).

### How it should look

The learner wants it simple: a few flat shapes, like the city and its buildings. A detailed
Berlin train was turned down as tacky. Put new art next to the city scene before showing it. He said the same
of Rooftop chase when it had an emoji cat and a floating raccoon: reuse the city's own shapes
(houses, windows, skyline, `RaccoonShape`, `CatShape`) and keep emoji for words, not scenery.

### The feed

The feed (`/* ---------- feed ---------- */` in `index.html`) picks its own words
from `vocab.json`, so new words join it with no code change. Two optional extras:

- A word with a picture (`em`) shows it. The feed only uses words from open tiers.
- It never ends: no last card, because the learner asked for that. The mix is planned in stretches
  of `FEED_ROUND` cards, bottles come every `FEED_TANK` answers, repeats are `FEED_GAP` cards apart, and
  a word being learned rests `FEED_REST` cards between questions.
- Rules are the `tips` from the lessons, picked by `pickTip()` and saved in `save.tips`, so the feed and
  the lessons share one record. A question on it follows a few cards later.
- A rule or grammar card holds for a few seconds the first time (`feedHold()`). Fun facts never do.
- A word climbs four steps (`FEED_STEPS`, `feedClimb()`), shown as four windows: true or false, the German, spelling,
  then one harder question. Then it is finished, rests for days (`w.next`), and a new word comes straight away.
  `FEED_ACTIVE` words are learned at a time. He asked for this after the feed kept repeating the same words and
  never moved on, so check repeats over several visits when you change it. New words come along the path even while the raccoon's door is shut.
- Harder cards are rare (`FEED_HARD_MAX` a stretch) and use our own `Keys`, never the phone's keyboard.
- Three cards a stretch are tiny games (`FEED_GAMES`), using only words already met.
- Extras never go round in circles; he complained of seeing the same ones "loads". A riddle or a fact's question
  got right once is finished for good (`hookOk`, `r`). Otherwise it stays away for the days in `EXTRA_REST`, which is
  saved, so closing the feed doesn't reset it. A rule comes at most once a day. When extras run low, words fill the feed.
  Check repeats over many days, not one visit, when you change this.
- A riddle must make him use or work out German: give the parts in German and ask what the word means. Never explain the
  word and then ask a puzzle in English; he turned one down for that. His rule for the whole app: "every layer is german and addiction".
- A miss brings its rule back (`feedComeback()`): the rule about three cards later, even one he had finished, then the
  same word, then another word it fits. Several misses on one rule bring it back once. `ARTICLE_RULES` and `formRule()`
  match a word to a tip id; a fact or riddle names its own with `"tip"`. A new tip about endings needs a line there.
  A word no rule explains is simply shown again with its article: never force a rule.
- Riddles are in `FEED_HOOKS`. A riddle `id` is
  saved against progress, so never reuse or change one.

- `facts` in `vocab.json` are read once. Odd words, sayings and grammar (`k` word, satz, gram) come back as true or false
  until right once. Trivia (`land`) is never asked (`factAsks()`): the learner only wants to read it. No code change is needed for a new one.
  der/die/das and other rules belong in `tips`, not here. `yes` and `no` come back days later, so each names its own word or phrase (never "You say it when …"). Every fact must be true and checked against a source; leave it out if you can't.
- The raccoon in the feed only takes words with a `save.miss` entry (got wrong before).

```jsonc
{"id": "f002", "k": "land", "lv": "A1", "pic": "👑",   // k: land | word | satz | gram
 "t": "The city of Kassel is called the raccoon capital of Europe.",  // 125 characters at most
 "de": "...",                                          // optional: German to listen to
 "yes": "Kassel is famous for raccoons.",              // a true statement
 "no": "Kassel is famous for penguins."}               // a clearly false one
```

Feed progress is `save.feed`. It counts towards the streak, XP and day stats, and for half
towards the words (`FEED_WEIGHT`, `feedCredit()`): tapping an option is easier than typing.
Two right game answers in a day are one review, so it takes four from the feed. A new word
lights its window after `FEED_MEETS` right answers. Don't let the feed write `save.prog`
any other way.

## Hard constraints

**The app is one HTML file.** No build step, no bundler, no npm dependencies at
runtime. React is vendored inline. Anything you add must work when the file is
served as static content. Don't introduce JSX — the code is written as
`React.createElement` calls (aliased to `e` in newer components) because nothing
transpiles it.

**Data loads before the first render.** `ITEMS`, `CARDS`, `ITEM_BY_ID`,
`LEARN_ITEMS`, `LEARN_TOPICS`, `USED_LEVELS`, `UNITS`, `TIERS`, `TIPS`, `SHOP` and `FACTS` are `let` bindings filled by
`initVocab()` after `vocab.json` arrives, then the app renders. Read them inside
components or functions, never at module scope — at module scope they are still
empty. If you need a new derived collection, build it inside `initVocab()`.

**Caching decides whether users ever see your work.** `sw.js` serves
`index.html` and `vocab.json` **network-first** so releases and new words
actually reach installed copies; icons and the manifest are cache-first. If you
add a file that changes between releases, it must go on the network-first path
or users will be pinned to a stale copy. Bump `CACHE` when you change `sw.js`.

**Progress is user data.** It lives in `localStorage` under `taeglich:v1`.
Adding a field to `DEFAULT_SAVE` is safe — saves are merged over the defaults on
load, so old saves gain new fields. Renaming or removing one is not: it destroys
history that only exists on that person's device. Treat missing fields as
expected and fall back gracefully (see `dayStatsFor`, which handles days
recorded before per-day stats existed).

**Reminders depend on a code the user pasted into GitHub.** `PushSetup` in
`index.html` builds it, `tools/send-reminder.mjs` reads it from the `PUSH_CODE`
secret, and `sw.js` writes the notification text. Keep `save.notif.push`, the
code's `v: 1` format and the `push` handler working, or reminders stop silently
until the user sets them up again.

**`ProgressTransfer` moves a save between browsers.** It exports the whole save except
`notif`, which belongs to one browser's push subscription. Import keeps the replaced
save under `taeglich:v1:before-import`.

## Adding a feature

1. Components live in `index.html`, roughly grouped by screen with
   `/* ---------- name ---------- */` banners. Match the surrounding style:
   `React.createElement`, the `C` colour tokens, `MONO`/`SERIF` fonts, and the
   bilingual `Deutsch · english` label convention.
2. Colours come from `C` (`C.signal`, `C.paper`, `C.muted`, `C.ok`, `C.warn`,
   `C.bad`, …) which map to CSS variables. Never hardcode a hex — it breaks the
   other themes (neon, day, dark) and the four accent options.
3. Screens are registered in `App`'s `screen` state and reached with `nav(name)`;
   `navBack()` uses browser history so Android's back button works.
4. Games are one entry in `GAMES`, `GAME_SKILLS` and `GAME_STEPS` plus a component in
   `GAME_VIEWS`; they get a `round` and call `onEnd` once. All rounds finish in `finishRound()`, which owns bags, bests and
   newly opened tiers. Anything that counts as practice goes through `touchDay()`,
   which owns the streak and its freezes.
5. New persisted state goes in `DEFAULT_SAVE` and is written through `commit()`,
   which saves and mirrors to the notification worker.

## Testing

There is no test runner. Verify changes by driving the real app — Playwright and
Chromium are available:

```js
const { chromium } = require('playwright');
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
```

Seed `localStorage` with `page.addInitScript` to reach a specific state (a
part-finished day, a mastered level, a long streak) instead of clicking there.
Always assert on `pageerror` — a silent exception leaves a blank screen.
