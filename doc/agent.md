# Agent

A design, partly built (stage 4). It grows the agent loop in [architecture.md](architecture.md#llm)
into a recursive planner whose plans live in files, can be put aside and picked up again, and
reach many more commands than Basal can hold. Agreed on in conversation in October 2026.
Step 1 of the [build order](#build-order) — the plan executor with hand-written plans — is in
`src/plans/` (November 2026, [What is built](#what-is-built)); the LLM doesn't plan yet.

## Why

- **Commands will outgrow Basal.** The main question has 24 options; past 26 Basal's confidence
  changes meaning (its calibration buckets), and many future commands — building, farming,
  trading, the Nether — don't need an instant answer. Basal keeps the frequent and urgent ones;
  the rest are reached through the LLM. (Which commands to move out was left open: measure first
  where their utterances go when they leave Basal's list, see [basal-experiments.md](basal-experiments.md).)
- **Long tasks need plans.** "Zrób żelazną zbroję" is mine iron → smelt it → craft; "zabij smoka"
  is dozens of steps across dimensions. A small local model (8–11B) can't write such a plan in one
  go, but it can make one small decision at a time.

## The idea

A plan is a tree of goals, each goal a file. At any goal the agent makes one of these decisions:

1. **Execute it** — the goal is one command the bot already has (`COLLECT iron 14`).
2. **Queue it** — one command, but for later.
3. **Split it** — write sub-goals as files under it; each is decided the same way when its turn comes.

So the agent is recursive: every file is analysed again and gets one of the three decisions.

Suggested simplification: a node is either a **command** (a leaf) or a **plan** (a node with
children); "now or later" is the scheduler's business, not the model's. Fewer choices, fewer mistakes.

```
plans/1-zelazna-zbroja/
  goal.json                 "zrób żelazną zbroję" — plan, in progress
  1-zelazo/goal.json        "mieć 24 sztabki żelaza" — plan, in progress
    1-wykop/goal.json       COLLECT iron 24 — done
    2-przetop/goal.json     SMELT iron — in progress
  2-zbroja/goal.json        CRAFT iron_helmet, … — pending
```

A goal file holds: the goal in words, its kind (command or plan), the command and its parameters
(validated against the command list), status (`pending`, `in_progress`, `done`, `failed`,
`suspended`), attempts, a **done condition the code can check** ("24 iron ingots in the
inventory"), the order of its children, and notes (why it failed).

## Rules that keep it from looping or planning in a vacuum

1. **Split lazily.** Only the goal whose turn it is gets decided, with the game state of that
   moment. A tree written up front goes stale: the mine has no iron, the bot died, the player gave
   it something.
2. **Code decides "done", not the model.** Every goal has a condition checked in the game. A small
   model readily reports success.
3. **Failures go up.** A goal that fails (after a retry or two) hands the decision to its parent:
   another way, or give up. When the root gives up, the bot says what it lacks.
4. **Limits.** Maximum depth, number of goals and LLM calls per plan; a child must be clearly
   smaller than its parent (small models split forever: "make armor" → "get materials for armor"
   → "get materials" …).
5. **The game state is the input.** The LLM can't see the game: each decision gets a short
   summary — inventory, dimension, health, time of day, remembered places (home, mine, chest),
   what is nearby.
6. **Under the existing priorities.** Reflexes (flee, eat, defend) still interrupt everything; a
   command from the player comes before the plan. The agent is one more source of tasks, and
   everything it starts is interruptible and resumable.
7. **Remember plans that worked.** A successful split ("zrób żelazną zbroję") is saved as a recipe;
   next time it comes from memory, without the LLM. Over time the bot needs the model less (the
   skill library that made Voyager work).
8. **Closed vocabulary.** The model only ever chooses commands from the list, its answer is
   constrained by a JSON schema (Ollama's `format`) and validated again by the bot. Free text goes
   only to speech and chat.

## Basal's part

A cheap first pass before the LLM: "is this simply a command?", picking from short lists, yes/no
checks on a node. Its `tool` question type chooses among tool definitions — a way to narrow
hundreds of commands to the few the LLM needs to see. Its confidence still needs calibration before
it decides anything on its own.

## Putting plans aside and picking them up again

A bigger command from the player ("zetnij drzewo", "chodź za mną") **suspends** the running plan
instead of abandoning it — a change from the loop in architecture.md, where a new command abandoned
the plan.

> **Gracz:** Zrób żelazną zbroję.
> **Bot:** Plan 1: żelazna zbroja. Najpierw kopię żelazo…
> **Gracz:** Chodź tu, zetnij drzewo.
> **Bot:** Odkładam plan 1 (żelazna zbroja, zrobione 2 z 5 kroków).
> **Gracz:** Kontynuuj plan.
> **Bot:** Wracam do planu 1: żelazna zbroja. Mam już 14 żelaza, teraz przetapiam.

- **Commands** (rules and Basal — they must be instant, and they're simple):
  - `kontynuuj plan` — the last one put aside; `kontynuuj plan 2`, `kontynuuj plan zbroja` — by
    number or by name;
  - `jakie masz plany?` — number, name and progress, in the chat and briefly by voice;
  - `porzuć plan 2` — removes it, so the list doesn't grow forever.
- **On resuming, check the state first.** Goals whose done condition already holds are skipped
  (the player gave it iron); goals that lost their materials (it died) go back to planning.
- **Short interruptions resume by themselves**, as tasks do today: a fight, eating, "daj mi rudy",
  "co robisz?" don't put the plan aside.
- **One reminder:** after finishing the player's command, the bot mentions a suspended plan once —
  "Mam odłożony plan: żelazna zbroja. Powiedz »kontynuuj plan«, żeby wrócić." — not after every command.
- **Plan numbers never shift.** Plan 2 stays plan 2 when plan 1 ends or is dropped.
- **Plans survive restarts** — files, like home and the mine — in a git-ignored directory, since
  they describe your game.

## How far this goes: the Ender Dragon

Asked whether the bot could kill the dragon if an LLM wrote it a strategy: not today, and not with
a list of commands alone. Missing skills: placing blocks (portals), using items (eyes of ender,
filling the frame), entering other dimensions, finding structures (fortress, stronghold),
fighting endermen without looking at them, shooting crystals (the bow targets mobs only), building
up to caged crystals, avoiding the void and the dragon's breath. And the long, state-dependent plan
needs exactly this recursive agent with feedback. Research agents with large cloud models
(Voyager with GPT-4) reached diamond tools, not the dragon.

Realistic on the way: the dragon **together** — the player leads (portals, stronghold), the bot
follows through portals, shoots crystals (a crystal as a bow target is a small change), defends
from endermen and keeps away from the edges.

## What is built

Step 1, November 2026 (`src/plans/`, tests in `test/plans.test.js`; not tried in game yet):

- **Plans are flat lists of steps for now**, each step a command with a done condition — the
  tree comes with recursion (step 4). **One JSON file per plan** in `data/plans/` (git-ignored),
  not a file per goal: a flat plan is one unit, and one file is written atomically. Plan numbers
  come from `data/plans/next.json` and are never given again.
- **Hand-written recipes** (`src/plans/recipes.js`): `żelazny kilof` (8 steps: wood, wooden
  pickaxe, cobblestone, stone pickaxe, iron, cobblestone for a furnace, smelting, the pickaxe),
  `kamienny kilof` (4), `żelazna zbroja` (13: up to the stone pickaxe, coal for fuel, 24 iron,
  smelting, four pieces, putting them on). Started by the rules — "zrób żelazny kilof",
  "potrzebuję żelaznej zbroi" — before Basal (like "stój"), or by the LLM fallback (`PLAN`).
- **Done conditions** (`src/plans/conditions.js`) count what the bot carries or wears: items,
  a resource as the player means it (raw iron, ore and ingots are all "żelazo"), a name suffix
  (`_planks`), nested `anyOf` / `allOf`; none = done once the step ran. A step whose condition
  already holds is skipped when its turn comes; a plan whose last step already holds is done
  ("Mam już: żelazny kilof."); with only the last step left the command runs as a plain task, no plan.
  Collect and craft are asked only for what the condition still lacks (Collect gathers `count` more).
- **Running** (`src/plans/planRunner.js`): when the task queue is empty, the task manager asks the
  runner for the next step and queues it, tagged with the plan and step; reflexes pre-empt it as any
  task. A step whose condition doesn't hold after it ran is tried once more, then the plan fails
  and the bot names the step. "kontynuuj plan" on a failed plan checks every step again from the
  start (it may have died and lost things); on a suspended one it keeps the steps done.
- **Interruptions**: answers ("co robisz?", inventory questions), defending, and in-between commands
  (give, equip) leave the plan running; every other command, "stój" and death put it aside. After the
  player's own command finishes, a plan put aside is mentioned once. "co robisz?" starts with
  "Plan 1, żelazny kilof, krok 3 z 8."
- **Commands** (rules only, ahead of Basal): `kontynuuj plan [n | nazwa]`, `wróć do planu 2`,
  `jakie masz plany?`, `porzuć plan [n | nazwa]`; without a number or a name, the latest plan.

## Build order

1. **Plan executor without the LLM:** goals in files, statuses, done conditions, resuming after a
   restart, putting plans aside and picking them up (`kontynuuj plan`, `jakie masz plany?`), tested
   on hand-written plans ("zrób żelazny kilof").
2. **Game state summary** for the model.
3. **LLM for one goal** (Ollama, local): JSON schema, the command list with parameters, a test on a
   medium task; VRAM measured with `nvidia-smi` next to the game.
4. **Recursion:** lazy splitting, limits, failures going up.
5. **Recipe memory**, and commands reachable only through the LLM.
6. **Basal** as the first pass and for short choices.

Step 1 is useful on its own — a task queue with conditions and resumable plans — before any model is involved.
