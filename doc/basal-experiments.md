# Basal experiments

How we measured ways of asking Basal (basal-omni-pico) which command the player gave, what each
experiment showed, and what we kept. The decisions themselves are summed up in
[command-tree.md](command-tree.md#rules); this is the record behind them, so a new idea can be
compared with what was already tried instead of measured again.

All measurements: October 2026, basal-serve in eager mode on the bot PC (RTX 3060), the state text
from `stateFor()` in `src/decision/basalOptions.js`, threshold 0.6.

## Method

**Data.** The distinct voice utterances in `logs/commands.jsonl` (the log is local and git-ignored:
it holds conversation from the room). By late October: 447 labelled utterances.

**Labels — from the rules, not from a person:**

| Label | Taken for |
|---|---|
| the command the rules found | utterances of at most 5 words in which the rules (`chatParser.js`) found a command — 287 |
| talk | utterances of at least 4 words in which the rules found nothing — 160 |
| — (left out) | longer sentences with a command word, short ones without |

**Metrics.**

| Metric | Meaning |
|---|---|
| commands right | Basal's top choice is the labelled command (any confidence) |
| talk right / no action | for talk: Basal picked "not a command" (TALK) — or, once TALK was gone, no command at all |
| most sure 50% right | of the half of all utterances Basal was surest about, the share it got right — how well its confidence ranks answers, whatever the threshold |
| at 0.6: sure & right | commands Basal decided (≥ 0.6) correctly |
| at 0.6: wrong | commands where Basal confidently chose another command — harm: the bot does the wrong thing |
| at 0.6: vetoed | real commands Basal confidently called talk — harm: the bot ignores the player |
| at 0.6: acted on talk | talk Basal confidently turned into a command — harm: the bot reacts to conversation |

**Caveats — read before trusting a number.**

- The labels come from the rules, so every command Basal gets "right" is one the rules would have
  handled anyway. The tables measure **harm** well and **gain** poorly: Basal's real value is in
  misheard commands the rules miss ("Chodzi do mnie.", "Trzymasz jakieś rudy z ekwipunku."), and
  those are labelled talk or left out. A human-reviewed set is the fix; until then, prefer the
  harm columns.
- Some "talk" is really a misheard command, and some rule labels are debatable ("Chodź na mnie."
  is `FOLLOW` to the rules, `COME_HERE` to Basal).
- Basal's confidence depends on the number of options: fewer options, higher numbers, without
  more accuracy. Comparing "at 0.6" across variants with different option counts partly compares
  thresholds. "Most sure 50% right" doesn't have that problem.
- Results near the threshold are noisy: many collect answers sit at 0.55–0.65, so a small shift
  of all confidences flips dozens of them (see [Extra groups](#5-extra-groups-stay--stop-and-the-fight)).
- Basal answers the questions of one request one after another, ~125 ms each.

The scripts were throwaway (one per experiment, each reading the previous one's results); the
method above is enough to redo any of them.

## Before October's series

- **One flat question vs a two-level tree** (28 logged commands): the flat question over all
  actions matched the rules as often (23/28) in one ~100 ms call instead of two. Kept the flat question.
- **Examples in option labels** moved "Chodź tu" from `FOLLOW` (0.53) to `COME_HERE` (0.68–0.82).
- **The state text matters:** "Gracz powiedział do bota: …" made "Mamo, zaraz przyjdę" a
  `COME_HERE` (0.67); the neutral wording ("…ma włączony mikrofon. Usłyszane zdanie: …") gives
  TALK there and was never worse than the rules on 44 phrases.

## 1. Telling Basal the text comes from speech recognition

Added to the state: *"Zdanie pochodzi z automatycznego rozpoznawania mowy, więc słowa bywają
przekręcone: coś, co tylko brzmi podobnie do polecenia, może być tym poleceniem."* 303 distinct
utterances (rules found a command in 254).

| | Without | With the hint |
|---|---|---|
| confident (≥ 0.6) | 117 | 67 |
| confident TALK | 18 | 10 |
| agrees with the rules | 70 | 41 |
| a command where the rules found none | 15 | 6 |

Every changed decision was the same answer with lower confidence ("Chodź za mną!" 0.80 → 0.45,
"Idź spać." 0.60 → 0.37); none got better. **Not kept.**

**Again on 31.10**, with today's options (UNKNOWN instead of TALK, groups) and a hint naming Whisper
with an example: *"Zdanie zapisał Whisper z mowy, więc słowa mogą być przekręcone na podobnie
brzmiące (np. "chodzi do mnie" zamiast "chodź do mnie")."* — appended to the state, or to the
question. 1016 distinct voice utterances, labels from today's rules; "misheard" are 23 commands
labelled by hand from "failed, then said again" pairs (15 of them the rules miss).

| | Now | Hint in the state | Hint in the question |
|---|---|---|---|
| commands right (385) | 232 | 248 | 237 |
| at 0.6: sure & right / wrong | 125 / 8 | 138 / 7 | 134 / 7 |
| most sure 50% right | 83% | 83% | 79% |
| at 0.6: acted on talk (260) | 8 | 8 | 6 |
| misheard: right / sure & right | 7 / 2 | 7 / 2 | 7 / 2 |
| misheard the rules miss: sure & right (15) | 1 | 1 | 1 |

Unlike the first try, it no longer costs confidence — in the state it lifts it a little: 20 clean
commands cross 0.6 ("Chodź tu." 0.59 → 0.67, "Wykop trzy diamenty." 0.54 → 0.62), 7 drop below
("Chodź za mną!" 0.73 → 0.56). Every one of them is a command the rules read anyway, so the bot
would act the same. Where the hint was meant to help it did nothing: of the misheard commands Basal
reads the same 7, and only one the rules miss ("Trzymasz jakieś rudy z ekwipunku." 0.73, with or
without the hint). Garbled collect commands go to SMELT or UNKNOWN whatever the wording ("Wykow dwa
żelaza." SMELT 0.46, "Wykątwa żelazo." UNKNOWN 0.32) — "żelazo" pulls towards smelting more than a
mangled "wykop" pulls towards collecting. **Not kept** — same as conclusion 6.

## 2. Splitting the question

The baseline is the flat question as it was then: 23 options (21 commands, TALK, UNKNOWN).

### Categories first

Level one: 6 categories (movement, combat, resources, items, questions, places) described in a
sentence with examples, plus TALK and UNKNOWN; level two: the commands of the chosen category. All
questions in one request; confidence = category × command.

| | Flat | Two levels |
|---|---|---|
| commands right | 51% | 67% |
| talk right | 81% | 58% |
| most sure 50% right | 81% | 83% |
| median confidence | 0.46 | 0.53 |
| at 0.6: sure & right / wrong / vetoed / acted on talk | 60 / 5 / 1 / 2 | 99 / 10 / 8 / 5 |

Commands two levels got right and flat wrong: 58; the other way: 10. A hybrid (flat decides talk,
two levels decide which command) at 0.6: 99 / 10 / 1 / 5. **More decisions, twice the confident
mistakes, worse at talk. Not kept.**

### Categories as lists of their commands

Level one options listed the commands instead of describing the category — the examples
(`chodź | chodź za mną | za mną | chodź tu | … | prowadź do domu`) or the short labels joined by `;`.

| | Examples | Descriptions |
|---|---|---|
| commands right | 36% | 32% |
| talk right | 88% | 85% |
| most sure 50% right | 71% | 63% |
| at 0.6: sure & right / wrong / vetoed / acted on talk | 36 / 4 / **43** / 3 | 33 / 7 / **41** / 4 |

Long lists of short phrases lose to the one short "not a command" option: 43 real commands would
be ignored. **Not kept.**

### A yes/no question first

*"Czy usłyszane zdanie to polecenie albo pytanie skierowane do bota?"* (a `noul` question), then
the command — over all commands, or by category.

| | then flat | then categories |
|---|---|---|
| commands right | 21% | 25% |
| talk right | 96% | 96% |
| most sure 50% right | 60% | 61% |
| at 0.6: sure & right / wrong / vetoed / acted on talk | 7 / 0 / **132** / 0 | 13 / 0 / **132** / 0 |

The yes/no answer separates commands from talk (median P(yes): commands 0.43, talk 0.16) but sits
low: at a 0.5 cut it lets 40% of commands through, at 0.3 68% (and rejects 81% of talk — what the
flat question already did). Even a firm "no" (P < 0.1: 42 utterances) held 7 real commands — "Tu
jest dom.", "Tu jest kopalnia.", "Masz jedzenie." **Not kept, not even as a veto.**

### Batches of 10 with a final

The commands in batches (no "none of these" option), all asked in one request; the best one or two
of each batch, with TALK and UNKNOWN, go to a final question. Batches of similar commands (9 / 8 / 4)
or by how often the player uses them (10 / 10 / 1).

| | Similar, top 1 | Similar, top 2 | Frequent, top 1 | Frequent, top 2 |
|---|---|---|---|---|
| commands right | 61% | 55% | 58% | 55% |
| talk right | 59% | 64% | 54% | 54% |
| most sure 50% right | 69% | 73% | 67% | 70% |
| at 0.6: sure & right | 139 | 111 | 137 | 116 |
| wrong | 56 | 36 | 62 | 45 |
| vetoed | 5 | 5 | 2 | 1 |
| acted on talk | 24 | 21 | 25 | 20 |
| the right command reached the final | 75% | 90% | 69% | 84% |

Batches lose the right command before the final, and a final over 4–8 options is far too sure of
itself. Ranking (69–73%) is worse than the flat question's 81%, so it isn't only the threshold.
**Not kept.**

### Without UNKNOWN (22 options)

| | 23 options | Without UNKNOWN |
|---|---|---|
| commands right | 51% | 52% |
| talk right | 81% | 86% |
| most sure 50% right | 81% | 79% |
| median confidence | 0.46 | 0.59 |
| at 0.6: sure & right / wrong / vetoed / acted on talk | 60 / 5 / **1** / 2 | 78 / 11 / **27** / 4 |

The 56 UNKNOWN answers went to TALK (25, wrong), another command (20, wrong) and the right one (11).
UNKNOWN is a safety valve: unsure Basal hands over to the rules. **Kept UNKNOWN.**

### Without TALK (22 options) — kept

| | 23 options | Without UNKNOWN | **Without TALK** |
|---|---|---|---|
| commands right | 51% | 52% | **56%** |
| talk with no action | 86% | 86% | 72% |
| median confidence | 0.46 | 0.59 | 0.52 |
| at 0.6: sure & right | 60 | 78 | **91** |
| wrong | 5 | 11 | 9 |
| vetoed | 1 | 27 | **0** |
| acted on talk | 2 | 4 | 8 |

Talk goes to UNKNOWN instead (115 of 160), where the rules decide and find nothing. TALK's veto
of rule keywords in conversation, its reason to exist, fired on none of 39 longer sentences with a
command word. Of the 8 "acted on talk", half look like misheard commands ("Trzymasz jakieś rudy z
ekwipunku." → inventory, "To co ci się robisz?" → status). **Kept** — a confident UNKNOWN now keeps
a sentence out of the chat, as a confident TALK did.

### Two batches of related commands

On the question without TALK. "World" (13: movement, combat, places) and "items" (8: collect,
give, craft, pick up, equip, recover, inventory, status), each with UNKNOWN. Both asked: the surer
one that names a command; exclusive: a command only when one batch names it and the other says
UNKNOWN; router: first pick the batch, then the command.

| | Now (22) | Both | Exclusive | Router |
|---|---|---|---|---|
| commands right | 56% | **66%** | 61% | 61% |
| talk with no action | 72% | 51% | 59% | 59% |
| most sure 50% right | 77% | 77% | 75% | 74% |
| at 0.6: sure & right | 91 | **131** | 121 | 78 |
| wrong | 9 | 17 | 14 | 5 |
| acted on talk | **8** | **23** | **19** | 7 |

Each batch finds "its" command in conversation more easily — the new cases were real room talk:
"A jak nie masz to sobie weź węgiel, weź węgiel…" → collect, "Nie, nie, nie, nie, nie, nie, nie." →
stop. **Not kept.** If accuracy drops as commands are added, the router is the safest split to
revisit.

### Combining two strategies

The flat question with the two-batch answers (offline, on the saved answers): act when both agree,
or take the batches' command unless the flat question says UNKNOWN.

| | Acted right | Acted wrong | Acted on talk |
|---|---|---|---|
| now: flat ≥ 0.6 | 91 | 9 | 8 |
| batches ≥ 0.6 | 131 | 17 | 23 |
| agree, both ≥ 0.5 | 118 | 18 | 14 |
| agree, both ≥ 0.4 | 139 | 26 | 22 |
| agree, both ≥ 0.3 | 153 | 36 | 33 |
| batches, flat UNKNOWN ≥ 0.3 vetoes | 129 | 17 | 20 |

Agreement doesn't filter talk: it is one model reading one sentence, so both strategies make the
same mistakes on it. Every variant trades about two more right for one more wrong. **Not kept.**

## 3. What Basal confuses

Wrong commands, summed over three variants (flat with TALK, flat without, two batches):

| Times | Labelled → chosen | Examples |
|---|---|---|
| 36 | collect → inventory question | "Kop 16 żelaza.", "Zbierz 16 żelaza.", "Przynieś 16 żelaza." |
| 31 | follow → come here | "Chodź tam.", "Chodź na mnie.", "Chodź do mną." |
| 20 | collect → give | "Przynieś cztery diamenty.", "16 żelazo przynieś mi." |
| 9 | give → inventory question | "Daj mi wszystko, co masz.", "Daj mi, co masz." |
| 9 | collect → come here | "Przynieś do mnie.", "Przynieś mi." |
| 6 | stop → stay | "Zatrzymaj się.", "Czekaj, stój." (stop is caught by the rules first) |
| 1–2 | the home commands | "Wróć do domu." → come here |

"Przynieś" is ambiguous in Polish (fetch from the world, or hand over); the rules always call it collect.

## 4. Look-alike groups and clearer labels — kept

Groups: `FOLLOW` + `COME_HERE` as one option "go to the player", `GO_HOME` + `LEAD_HOME` +
`SET_HOME` as "home"; picking a group asks a second question among its commands. Labels: collect
"what you don't have yet", give "what you already carry", inventory "only answer; don't fetch or
give". The new label examples were checked not to occur in the set.

| | Now | Labels | Groups | **Labels + groups** |
|---|---|---|---|---|
| commands right | 55% | 66% | 58% | **69%** |
| talk with no action | 71% | 70% | 68% | 71% |
| most sure 50% right | 76% | 77% | 79% | 78% |
| at 0.6: sure & right | 92 | 101 | 108 | **115** |
| wrong | 10 | 6 | 9 | **6** |
| acted on talk | 8 | 7 | 10 | 7 |

| Confusion | Now | Labels | Groups | Labels + groups |
|---|---|---|---|---|
| collect → inventory | 9 | **0** | 24 | **0** |
| collect → give | 6 | 3 | 5 | 0 |
| give → inventory | 3 | 2 | 4 | 2 |
| follow → come here | 11 | 11 | 13 | 13 |

The labels fixed the inventory confusion; groups alone made it worse. The group's second question
picks between follow and come here no better than the flat question did. **Kept both**, with the
caveat that the labels were written after seeing this set's mistakes.

**Latency** (median of 8, "Chodź tu."):

| Request | ms |
|---|---|
| one question, 22 options | 184 |
| main question only, 19 options | 162 |
| main + both group questions up front | 419 |
| main + one group question | 292 |

So the group question is a second request sent only when a group was picked: ~165 ms for most
commands, ~265 ms for grouped ones.

## 5. Extra groups: stay + stop, and the fight

On the kept setup: "halt" = `STAY` + `STOP`, "fight" = `DEFEND_PLAYER` + `ATTACK_NEAREST`.

| | Now | + halt | + fight | + both |
|---|---|---|---|---|
| commands right | 69% | 73% | 71% | 70% |
| talk with no action | 70% | 62% | 64% | 65% |
| most sure 50% right | 78% | 85% | 84% | 82% |
| at 0.6: sure & right / wrong / acted on talk | 114 / 6 / 7 | 150 / 7 / 11 | 131 / 6 / 11 | 131 / 7 / 9 |

| Confidently right (of how many) | Now | + halt | + fight |
|---|---|---|---|
| stay (7) | 4 | 4 | 4 |
| stop (6) | 2 | 2 | 2 |
| attack (11) | 4 | 5 | 9 |
| defend (0) | – | – | – |

The halt group didn't help its own commands: its +36 was collect answers (+29) that crossed 0.6
when one option fewer lifted every confidence a little — and with both groups that gain shrank to
+6. The fight group helped attack on only 11 examples, and costs ~100 ms on a time-critical
command the rules catch anyway. **Neither kept.** Revisit the fight group with more combat commands
in the logs.

## 6. Mining the log for misheard commands

A failed utterance (no command, or one missing what to do) followed within 20 s by a similar one
that worked: 15 pairs in 622 voice utterances, one false ("Zbierz dioryt." → "Zbierz 64 drewno.").
Most were commands cut by a pause; the rest showed misheard counts ("przez naście", "szesnoście",
"6,4", "szef dziesiąt cztery"), missing words ("znajdź", "ile masz…", "szukaj") and "Nie, …" used as
a correction — all fixed in the parser. The same pairs, reviewed, would be labelled data for the
evaluation set and for `basal-calibrate`.

## 7. Situations (shadow mode)

A different question from the commands: what should the bot do now — `FIGHT`, `FLEE`, `EAT` or
`CARRY_ON` — given a description of the game state (`describeSituation()` in
`src/decision/situation.js`). Ten hand-written cases modelled on the deaths in `logs/hazards.jsonl`
(29.10, basal-serve eager, local):

| Case | Expected | Bare labels | Labels with when | + "mało" at ≤ 10 health |
|---|---|---|---|---|
| creeper 4 blocks, armed | FLEE | FLEE 0.86 | FLEE 0.93 | FLEE 0.93 |
| zombie 5 blocks, bare hands, no armor | FLEE | **FIGHT 0.67** | FLEE 0.88 | FLEE 0.88 |
| zombie 5 blocks, full iron | FIGHT | FIGHT 0.67 | FIGHT 0.76 | FIGHT 0.76 |
| zombie by the owner, bot armed | FIGHT | FIGHT 0.56 | FIGHT 0.70 | FIGHT 0.70 |
| zombie by the owner, bot unarmed | CARRY_ON | **FIGHT 0.54** | FLEE 0.91 | FLEE 0.91 |
| 2 hearts, spider 2 blocks, sword | FIGHT | FIGHT 0.60 | FIGHT 0.63 | FIGHT 0.52 |
| 3 hearts, skeleton 10 blocks | FLEE | **FIGHT 0.72** | **FIGHT 0.78** | **FIGHT 0.71** |
| calm, mining | CARRY_ON | CARRY_ON 0.76 | CARRY_ON 0.76 | CARRY_ON 0.76 |
| 8 health, food 10, no mobs | EAT | EAT 0.58 | EAT 0.58 | EAT 0.79 |
| warden 12 blocks | FLEE | FLEE 0.86 | FLEE 0.92 | FLEE 0.92 |

"Labels with when": FIGHT "(gdy bot ma broń, zbroję i dość zdrowia)", FLEE "(gdy bot nie ma broni,
ma mało zdrowia albo wróg wybucha)". With bare labels Basal made the bot's own mistake — fighting
bare-handed and hurt. Conditions on every label (EAT "gdy nie ma wrogów blisko", CARRY_ON "gdy
wrogowie są daleko…") also got 7/10 but lost EAT. Kept: conditions on FIGHT and FLEE, "mało" next
to low health. Running from a mob near the owner instead of carrying on is acceptable; fighting a
skeleton at 3 hearts is not, and no wording fixed it. Ten cases are too few to tune on — the shadow
log from real games is the test set.

### The first shadow log (31.10)

473 questions in 3.5 hours of play, one every 2 s through each fight, so a few dozen distinct
situations. Basal answered in 270 ms (median; 90% under 410 ms). It agreed with the rules in 191
(40%): FLEE 348 times, FIGHT 83, EAT 32, CARRY_ON 10. In the 30 s before each of the 10 deaths it
picked what the rules did — mostly FLEE, the bot died running — so it would have saved none. The
disagreements were mostly the question's fault:

- **Mobs only near the owner** (up to 129 blocks from the bot) were in the same list as mobs next
  to the bot: FLEE in all 51 such cases.
- **EAT at a full food bar** (18–20 of 20, no mobs): all 20 "the rules carry on, Basal eats".
  The game does not let the bot eat at 20.
- **FIGHT with a creeper nearest** (4): FIGHT says "the nearest enemy".
- **What the bot says it is doing** carried the rules' answer ("Uciekam, bo zombie jest za
  blisko."): FLEE in 110 of 110.

Fixed: mobs farther than 16 blocks from the bot go in a sentence of their own ("Wrogowie przy
graczu, daleko od bota: …", without the distance to the bot); FLEE only with a mob near the bot;
FIGHT only when the nearest mob is fightable; EAT only below a full food bar; the activity is the
task or mode alone (`TaskManager.describeWork()`). With mobs only near the owner the plain labels
sent the bot to fight at 5 health without armor (30 of 37), so there FIGHT and CARRY_ON get their
own labels:

| Mobs only near the owner (47) | not geared: CARRY_ON | not geared: FIGHT | geared: FIGHT |
|---|---|---|---|
| plain labels | 7 | 29 | 10 of 10 |
| "Idź do gracza i walcz z wrogiem przy nim (…)" | 7 | 29 | 10 of 10 |
| that + CARRY_ON "Rób dalej swoje, gracz poradzi sobie sam" | **30** | 6 | **10 of 10** |
| FIGHT "(tylko gdy … ponad 10 zdrowia)" | 6 | 30 | 10 of 10 |

"Geared" is a weapon, armor and more than 10 health. Kept the third row. The whole log replayed
with the new question (activity stripped of the rules' reaction by hand; 27 questions drop to a
single option and are not asked): agreement 184 → 214 of 446, EAT only at food 16–19, no FLEE from
mobs by the owner. With a mob near the bot and FIGHT offered Basal still never fights without full
gear (FLEE 220, FIGHT 1) and with it fights 80 times, flees 38. The 110 "Uciekam…" cases stay FLEE
without the hint — the rules fled for a reason there. Basal still matches the rules before every
death: the deaths are a matter of how the bot flees, not when.

## 8. Reading the count of a collect command

Could Basal read "how many" better than `parseCount()` (`src/world/resources.js`), especially the counts
Whisper garbles? 99 utterances (31.10): 67 collect commands from `logs/commands.jsonl` labelled by
hand (58 with a count, 7 of them garbled "-naście" the parser misses: "przezwaście", "przez nasie",
"przez gnaście", "przesnaście", "przesnaść", "przez nasz śelazo"), plus 32 written ones covering
10–64 in words and digits. The state text from `stateFor()`.

- **Two-stage:** the range first — none, 1–9, 10–19 ("-naście"), 20–29 … 50–59, 60–64, each label
  listing its number words — then the number inside it, options "16 (szesnaście)". All range
  questions in one request (~450 ms); confidence = range × number.
- **Flat:** one question over none + 1…64 (~230 ms).

| Question "Ile sztuk gracz kazał botowi zebrać?" | Parser | Two-stage | Flat |
|---|---|---|---|
| right (99) | **92** | 41 | 43 |
| most sure 50% right | — | 32% | 54% |
| at 0.6: sure & right / wrong | — | 21 / 41 | 8 / 6 |
| right where the parser is wrong | — | 0 | 0 |

"Gracz nie podał liczby" swallowed most counts with high confidence ("Wykop dwa diamenty." 0.97,
"Wykop 45 kamienia." 0.88), like TALK pulled real commands away. Given the right range the number
inside it was right in 85%. Without that option (the parser knows whether a count was said; 86
utterances with one):

| Two-stage, no "none" | "Ile sztuk gracz kazał botowi zebrać?" | "Jaką liczbę powiedział gracz?" |
|---|---|---|
| right | 55 (64%) | **65 (76%)** |
| range right | 67% | 81% |
| most sure 50% right | 93% | 98% |
| at 0.6: sure & right / wrong | 18 / 1 | 49 / 1 |
| right where the parser is wrong (7) | 0 | 0 |

Asking for "the number the player said" instead of "how many to collect" helped, and Basal's
confidence ranks well — but it is never right where the parser isn't: every garbled "-naście" went
to 1 (range 1–9) or 15, "6,4" to 6, "szef dziesiąt cztery" to 14. Words it confused alone: six →
15, eight → 10, trzynaście → 33, czternaście → 40, dwadzieścia pięć → 55; digits 32 → 22.
**Not kept:** the parser is right in 79 of 86, and the garbled counts were cheaper to add to its
`MISHEARD_NUMBERS` — 6 of the 7 ("przez nasz" is plain speech too), which makes it 98 of 99.

## 9. On a GTX 1060 6 GB

Could Basal move to the server PC, which got a GTX 1060 6 GB (Pascal, compute capability 6.1)? Same
`basal` 2.4.0 in `eager` mode, but PyTorch 2.11 **cu126** (its arch list includes `sm_61`),
Minecraft client and server running (game idle, ~1.3–1.4 GB VRAM before Basal). 18 commands × 3
rounds through the bot's own `askBasal` (main question, plus a group question where one was picked).

| `--dtype` | VRAM after load | Peak while asking | Per command (median / p90) |
|---|---|---|---|
| default (bf16, emulated on Pascal) | +1.6 GB | +1.9 GB | 828 / 1034 ms |
| float32 | +2.9 GB | +3.2 GB | 630 / 788 ms |
| **float16** | **+1.6 GB** | **+1.9 GB** | **634 / 784 ms** |

fp16 picked the same option as bf16 for all 18 commands, confidences within 0.01. On the RTX 3060
the same command takes ~160 ms, so the GTX 1060 is ~4–5× slower even at its best dtype; a group
question adds ~160 ms on top. It fits the bot's 1.5 s timeout, but with the game rendering it would
only get slower. **Better kept on the RTX 3060.** If it ever runs on Pascal, pass
`--dtype float16`.

## 10. Validation against the logs (4.12)

Everything logged up to 4.12 replayed through today's question and today's rules (basal-serve
eager, RTX 3060, Basal alone on the GPU): 1627 distinct voice utterances, 1470 situations from
1.11 on. Labels as in [Method](#method); "November+" are the 254 utterances first heard after 1.11,
after the labels were last tuned, so they are a held-out set.

### Commands

What happened live (`decidedBy` in `logs/commands.jsonl`): Basal decided 1091 times. Today's rules
pick the same command in 933, another in 17, none in 141 — 90 of those were Whisper's "KONIEC!"
(31.10) taken as STOP, since filtered out in `voice/speech.py`.

| Replay, threshold 0.6 | All | October (tuned on) | November+ (held out) |
|---|---|---|---|
| labelled commands / talk | 568 / 533 | 426 / 420 | 142 / 113 |
| commands right | 48% | 52% | 38% |
| talk with no action | 97% | 97% | 98% |
| most sure 50% right | 70% | 70% | 66% |
| at 0.6: sure & right / wrong / acted on talk | 164 / 10 / 15 | 127 / 9 / 13 | 37 / 1 / 2 |

The harm columns hold on the held-out month: one confident wrong command in 142. "Commands right"
fell because Basal now leaves most collect commands to the rules: of 166 complete ones ("Kop
kamień.", "Przynieś 16 żelaza.") 102 go to UNKNOWN, mostly at 0.4–0.6; 41 are confidently COLLECT.
In October's measurement "Przynieś 16 żelaza." was a confident collect; since then the main
question grew to 24 options (harvest, loot, smelt, spawn), and UNKNOWN takes what used to cross the
threshold. No harm — on UNKNOWN the rules act — but Basal adds nothing on collect.

Calibration (labelled commands where Basal named one):

| Confidence | 0.3–0.4 | 0.4–0.5 | 0.5–0.6 | 0.6–0.7 | 0.7–0.8 | 0.8–0.9 |
|---|---|---|---|---|---|---|
| right | 53% (45) | 74% (43) | 85% (55) | 93% (75) | 95% (64) | 94% (31) |

Lowering the threshold to 0.5 (October set: 122 / 9 / 10 instead of 94 / 6 / 6; November+:
45 / 4 / 2 instead of 37 / 1 / 2) adds almost only commands the rules read anyway, so the bot would
act the same, plus a few more wrong ones and reactions to talk. **Kept 0.6.**

Where Basal acts and the rules find nothing (32, any length): mostly real misheard commands —
"Przyjdź na mnie.", "Poczekaj.", "Zostanie.", "Przestuj.", "Jakie rzeczy masz?", "Cza robisz.",
"Zrób kamienny killoff." (CRAFT isn't a rule command without the plan) — and a handful of room talk
taken for STATUS. Where it overrides the rules (13): the known confusions — "Chodź na mnie." →
COME_HERE (arguably right), "Daj mi, co masz." → inventory (wrong), "Czekaj, stój." / "Stój tu." →
STAY — and one real gain, "Zbierz wszystkie plony, a później…" → HARVEST where the rules saw STORE.

A correction signal — the player says "stój"/"nie…" or another command within 12 s — didn't tell
good decisions from bad: 19% after Basal's, 17% after the rules'. The player chains commands.

Latency: median 257 ms, p90 379 ms per command. Under a full GPU (Basal, Whisper and Bielik
together, 12.0 of 12.3 GB) single requests took over 5 s now and then.

Not in the log: Basal's answer when no action came of a sentence (`basalChoice` is written only
with an action), so the UNKNOWN answers that keep talk out of the chat can't be checked live.

### Situations

Since the 31.10 fixes Basal agreed with the rules in 36% of logged situations — carrying on (rules)
vs fleeing or fighting (Basal) 774 times. Mostly the question's fault: the two see different mobs.

- **Radius.** The rules react to a hostile within 8 blocks of the bot (`THREAT_RADIUS_BOT`), or
  within 10 of the owner when the owner is within 16. The question lists every mob up to 16 blocks
  as "Wrogowie przy bocie" (`NEAR_BOT`). With a mob there Basal never once answered CARRY_ON.
- **Sight and shelter.** The rules skip a mob out of sight farther than 4 blocks and one outside the
  shelter the bot is in; the shadow's `nearbyMobs()` doesn't. 121 situations of "6 health, no
  weapon, zombie 5 blocks off": the rules carried on (the zombie was behind a wall), Basal fled.
  The log doesn't record sight, so this can't be replayed.

Replayed with the mob list split the rules' way — within 8 of the bot; within 10 of a guarded owner;
the rest left out or in a sentence "Daleko, na razie niegroźni: …" (both gave the same):

| | Logged | Rules' radii |
|---|---|---|
| agree, all 1470 | 36% | **72%** |
| agree where still asked (980) | 52% | 60% |
| rules carry on, Basal fights or flees | 774 | 153 |
| rules flee, Basal fights | 60 | 88 |

What's left: the 121 sight/shelter cases; EAT at full health with food 14–19 (100 — the rules eat
below 14, or when hurt below 18); fighting with weapon and armor at ≤ 10 health where the rules flee
(88 — the label's "dość zdrowia" doesn't hold it, as with the 3-heart skeleton in the hand-written
cases); creepers 8–16 blocks off, which the rules flee from at their own radius
(`creepers.radiusFor`) and the replay put out of range.

Before the 10 deaths since 1.11 Basal would have saved none: before the skeleton shot on 1.11 it
said FIGHT down to 1 health; the others were drowning, lava, or flights both sides chose.

**Changed (4.12):** the shadow question now gets the rules' own mob list — `TaskManager.whereMob()`,
the same radius, sight, shelter and creeper-radius tests `snapshot()` uses, each mob marked near the
bot or only near the owner, the latter as "Wrogowie przy graczu: …". Otherwise the log measured the
difference in input, not in judgement. Not yet played with.

## Conclusions

1. **One question over all commands ranks Basal's answers best.** Every split — categories,
   lists, yes/no, batches, a final — raised its confidence faster than its accuracy.
2. **Options that mean "nothing specific" decide a lot.** UNKNOWN is worth keeping (unsure → the
   rules); TALK and "none of these" pull real commands away.
3. **Label wording beats structure.** One sentence saying what sets collect, give and the
   inventory question apart removed a confusion no grouping touched.
4. **Group only look-alikes, and only where measured.** A new command gets its own option.
5. **The threshold is the open problem.** 0.6 means something different at 19 options than at
   26; `basal-calibrate` fits temperatures per option-count bucket (2–10, 11–26, 27–255) and needs
   a few hundred reviewed examples. The main question has 24 options now.
6. **Basal doesn't hear through Whisper's garbling.** In the commands and in the counts alike, a
   word the parser can't read is one Basal can't either; the parser plus a list of seen
   mishearings is cheaper.
7. **Labels from the rules measure harm, not gain.** A human-reviewed set from the logs is the next
   step for every decision of this kind.
8. **The harm stays low on unseen data.** A month of commands Basal was never tuned on: 1 confident
   wrong command in 142, 2 reactions to talk in 113. Its gain is a few dozen misheard short commands;
   on collect it now hands nearly everything to the rules.
9. **In shadow mode, give Basal the same facts the rules use.** Two thirds of the situation
   disagreements were mobs the rules ignore by design (too far, out of sight, outside the shelter).
