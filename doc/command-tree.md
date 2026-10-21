# Command tree

How a spoken or typed command becomes actions. Basal classifies the command through a shallow tree of categories; anything it can't place confidently goes to the LLM. Overall architecture: [architecture.md](architecture.md).

## Flow

```
"zabij tego zombie"
   │
   ▼ [0] critical keywords ("stop", "stój", "uciekaj")  → act immediately, no model
   ▼ [1] Basal: COMBAT | FOOD | MINING | MOVEMENT | TALK | … | UNKNOWN
   ▼ [2] Basal (COMBAT): ATTACK_NEAREST | ATTACK_STRONGEST | SHOOT_BOW | FLEE | … | UNKNOWN
   ▼ leaf action + parameters → task queue → behavior

UNKNOWN or low confidence → bot says "Muszę się zastanowić…" → LLM (with the category, if known)
   → a spoken reply  or  a list of leaf actions for the task queue
```

## Rules

- **Two levels**, at most 10 options per node (Basal's limit). Deeper trees add places where a wrong turn can't be undone.
- **Every node has `UNKNOWN`.** The command goes to the LLM when Basal picks `UNKNOWN` *or* when the best option's probability is below a threshold (start with 0.6, tune on the test set).
- **The category is passed to the LLM** when the fallback happens at level 2 — "this is about combat" makes its job easier.
- **Critical keywords bypass the tree** (level 0). `stop` must work even if Basal is down.
- **Game state goes with the text.** Commands like "atakuj go" or "chodź tam" need context: nearest entities, what the player holds, where they look, current task. Basal gets a short textual state together with the command.

## Action vocabulary

The leaves of the tree are the only actions that exist. Both Basal and the LLM produce leaves — the LLM never invents new actions, it only composes a scenario from existing ones, which is validated against a JSON schema.

Adding a skill = adding a leaf (behavior code + tree entry); both Basal and the LLM can use it immediately.

Initial tree (to be refined as skills are built):

| Category | Leaves |
|---|---|
| `MOVEMENT` | `FOLLOW`, `STOP`, `COME_HERE`, `STAY`, `GO_TO` |
| `COMBAT` | `ATTACK_NEAREST`, `ATTACK_STRONGEST`, `DEFEND_PLAYER`, `SHOOT_BOW`, `FLEE` |
| `FOOD` | `EAT`, `GIVE_FOOD`, `FIND_FOOD` |
| `MINING` | `COLLECT`, `MINE_DOWN`, `RETURN_ITEMS` |
| `INVENTORY` | `REPORT_INVENTORY`, `EQUIP_BEST`, `DROP_ITEMS` |
| `TALK` | `JOKE`, `STATUS`, `GREETING` |
| `UNKNOWN` | → LLM |

## Parameters

Basal picks the leaf, not its arguments ("zbierz **16** drewna"). The model card recommends doing exact values in code, so parameters are extracted separately:

- numbers and item names — regex plus a Polish → Minecraft name dictionary (`drewno` → any `*_log`, `kamień` → `stone`/`cobblestone`);
- defaults when missing (`COLLECT` without a count → e.g. 16);
- anything the extractor can't resolve → LLM.

## Compound commands

"Zbierz drewno i wróć do mnie" contains two actions; a single-choice classifier would drop one. Before the tree, Basal answers a yes/no question — *does the command contain several steps?* — and if yes, the command goes straight to the LLM, which returns a scenario: `[COLLECT(log, 16), COME_HERE]`.

## Autonomy is a separate tree

The command tree answers "what did the player ask for?". Reacting to the situation without a command ("a zombie appeared", "health is low") is a different question — *should the current task be interrupted, and with what?* — with a different input (game state, no text). It uses its own Basal questions but the **same leaves**. The two must not be mixed into one tree.

## Optimisation (later)

`/v1/systemone` accepts several questions about one shared state in a single request. The level-1 question and all level-2 questions can be asked at once and only the sub-answer for the chosen category used — one round trip instead of two.

## Evaluation

- Collect 100–200 real utterances (e.g. "zabij go", "daj coś do jedzenia", "chodź tu szybko") and label each with the expected leaf and parameters → `test/commands.jsonl`.
- Measure: correct leaf, sent to LLM, wrong leaf. A wrong leaf is worse than a fallback.
- Use the same set to compare Basal with the rule-based classifier (roadmap stage 3) and to tune the confidence threshold.
