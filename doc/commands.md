# Commands

What the bot understands, typed in game chat or spoken, in Polish. How a sentence becomes a command (rules, Basal, the LLM): [command-tree.md](command-tree.md). What the bot does without being told: [behavior.md](behavior.md).

## Giving commands

Only the player named `owner` in `config.json` can give commands. The bot ignores everything that isn't a command — in push-to-talk mode it answers "Nie rozumiem." instead.

A command cut in two by a pause still works: "Zbierz szesnaście" … "żelaza". When it's unclear what to collect or give ("zbierz szesnaście", "daj mi"), the bot asks and waits 20 s for the rest; pieces that aren't a command on their own are joined with the next one said within 3 s (up to three). A full command said on its own always wins. "Nie," with a pause after it takes back what you said before ("Nie, przyjdź do mnie." comes); "nie" straight before a command still forbids it ("nie atakuj").

## Command list

| Say | Bot |
|---|---|
| `chodź`, `za mną` | follows you |
| `chodź tu`, `do mnie`, `wróć` | comes to where you stand |
| `idź tam`, `chodź tam`, `stań tam` | walks onto the block you look at (up to 64 blocks, while it sees you) and waits there; `chodź` makes it follow again |
| `zostań`, `czekaj` | waits in place |
| `stój`, `stop`, `przestań` | stops everything at once, waits, doesn't pick fights for 10 s |
| `broń mnie` | follows and defends you |
| `atakuj`, `zabij` | attacks the nearest hostile mob |
| `zabij świnkę`, `upoluj krowę`, `atakuj szkieleta` | goes for the nearest mob of that kind (32 blocks); after an animal it walks onto where it fell, for the meat. Only animals kept for food (pig, cow, sheep, chicken, rabbit) and hostile mobs can be named — never wolves, cats, horses, villagers or golems, and never a mob with a name tag |
| `szukaj jedzenia`, `zdobądź mięso` | hunts the nearest animal kept for food and picks up the meat |
| `strzelaj z łuku`, `strzel do szkieleta` | shoots arrows at the named mob or the nearest hostile one (40 blocks), raising the bow for distance, until it is dead, out of range, or the arrows run out; needs a bow and arrows |
| `uciekaj` | runs away from the nearest hostile mob |
| `weź to`, `podnieś`, `łap` | picks up the nearest item lying on the ground (8 blocks) |
| `zbierz 16 drewna`, `wykop węgiel`, `zetnij drzewo`, `nakop 10 kamienia`, `znajdź żelazo`, `szukaj diamentów`, `szukaj wszystkich rud`, `wykop cenne rudy` | mines a resource until it has that many more (default 4–16); see below |
| `zbierz plony`, `pozbieraj jedzenie z grządek`, `zbierz zboże i posiej`, `obrób grządki` | harvests the ripe crops on farmland, looking 10 blocks around itself after every crop, so it works its way along the field until nothing ripe is left near it (never more than 32 blocks from where you asked) — wheat, carrots, potatoes, beetroots, only at their last growth stage — picks up what they drop and plants each one back from its inventory: "Zebrałem 23 pszenicy, posiałem 20." (or "Nic jeszcze nie dojrzało."). Young crops, farmland and everything else it leaves alone; it never jumps or drops onto farmland (that tramples it) and never bridges the water channels. Fights interrupt it and it carries on afterwards |
| `daj mi rudy` | gives you the ores and valuables `jakie masz rudy?` lists (raw iron and gold, diamonds…); in the middle of a task it comes, hands them over and goes back to the task — so do `daj mi …` and `załóż zbroję`, while questions (`co masz?`, `ile masz…?`, `co robisz?`) are answered without stopping it at all |
| `przynieś 16 skóry`, `przynieś skórę` | goes looking for cows and wild horses in widening rings (up to 200 blocks, 10 minutes), kills them, and brings you the leather; never a named animal, a calf or a tamed horse |
| `daj mi drewno`, `daj mi pochodnie`, `daj mi wszystko` | comes to you and throws you that resource or item — or everything except what it wears, armor, shield, weapons, tools and 16 pieces of food |
| `co masz?`, `pokaż ekwipunek` | says how many kinds of items it carries and lists them — only to you, coloured by kind (blue gear, gold valuables, green food, gray common blocks) with a legend — leaving out junk (flowers, seeds, cobwebs…) and what it wears |
| `co robisz?`, `czym się zajmujesz?` | says what it is busy with — "Szukam żelaza, mam już 5 z 16.", "Walczę z potworem: szkielet. Potem dalej: szukam żelaza…", "Idę za tobą." — without stopping it |
| `masz chleb?`, `ile masz kilofów?` | what it has of any item, by its name in the Polish game: "Mam: chleb (3)." / "Nie mam: chleb." |
| `ile masz żelaza?` | how much of one resource it has — raw, ore and ingots together: "Mam 9 sztuk żelaza." |
| `jakie masz rudy?`, `masz jedzenie?`, `jakie masz inne przedmioty?` | the same for ores and valuables, food, or everything else; "Nie mam jedzenia." when there is none |
| `zrób pochodnie`, `zrób 16 pochodni`, `zrób kilof`, `zrób skrzynię` | crafts the item and everything on the way from what it carries — logs → planks → sticks → pickaxe; "zrób kilof" makes the best pickaxe it can. Bigger recipes use the nearest crafting table within 32 blocks, or it makes one and puts it down next to itself. What it lacks it names instead of starting: "Do zrobienia: żelazny kilof brakuje mi: sztabka żelaza (3)." It doesn't smelt yet |
| `przetop żelazo`, `zrób sztabki złota`, `upiecz mięso`, `zrób węgiel drzewny`, `przetop piasek` | smelts it in the nearest furnace (32 blocks) — or makes one from 8 cobblestone and puts it down — burning coal, charcoal, planks or logs (never anything valuable); waits by it, 10 s an item, and takes out what is done. One kind at a time, up to a stack |
| `jak zrobić kompostownik?`, `z czego się robi łuk?`, `przepis na pochodnię` | answers at once from the game's own recipes, without stopping its work: "Kompostownik: 7× płyta (dowolny rodzaj), na stole rzemieślniczym." — never from the LLM's memory, which made up recipes |
| `tu jest twoja skrzynia`, `to jest twoja skrzynia` | the chest (or barrel) next to you becomes its own (`data/places.json`); `zapomnij skrzynię` forgets it |
| `odłóż rzeczy do skrzyni`, `schowaj wszystko`, `włóż kamień do skrzyni` | walks to its chest and puts in what it gathered — not its gear, tools, food or torches, and plain blocks (cobblestone, dirt…) only with `wszystko`; a named item goes in alone. A full chest it reports |
| `weź 12 węgla ze skrzyni`, `wyjmij żelazo ze skrzyni` | takes it from the chests of the home it is near, as it saw them last (it looks through a home whenever it comes back to it); without a number, a stack: "Wziąłem ze skrzyni: węgiel (12)." |
| `to skrzynia na żelazo` (`na miedź`, `na złoto`, `na węgiel`, `na inne rudy`) | the chest you look at becomes that chest of your metal smelter (`data/places.json`); `zapomnij skrzynię na węgiel` forgets one, `zapomnij hutę` all of them — see [Metal smelter](#metal-smelter) |
| `obsługuj hutę`, `zanieś rudy do huty` | keeps your metal smelter going until another command: fills it with ores and coal, digs more when they run out, looks again every 2 minutes — see [Metal smelter](#metal-smelter) |
| `załóż zbroję`, `ubierz się` | puts on the best armor and shield it has and takes its best sword (or axe) in hand |
| `wróć po rzeczy`, `idź po swoje rzeczy` | goes back to where it died (the last 3 spots, newest first) and picks up the items lying there, following ones that drift in water — in the Nether or back in the overworld through a portal it went through before (or one in sight); after a death it tells you where it died (not after dying in lava or the void, where items are gone) |
| `poszukaj skrzyń`, `idź szukać skarbów`, `przeszukaj skrzynie w okolicy` | a trip for the chests of the world (dungeons, mineshaft minecarts, villages, buried treasure…): it looks through every chest and barrel within 96 blocks, takes what is valuable (diamonds, ingots, ores, enchanted books and gear, golden apples, name tags, saddles, music discs…), then walks on 96 blocks at a time the way you look (out of your sight: the way it searched least) — 4 legs, 10 minutes, until dusk or a full pack — and comes back the way it went and hands you the loot. Armor and weapons better than its own, a bow it lacks and arrows for it, it keeps and puts on. It never takes from a chest within 64 blocks of a home or its own chest, digs a buried chest free, leaves a chest by a spawner alone unless armed to fight, steps round pressure plates and tripwires, and remembers the chests it opened (`data/loot.json`), so the next trip finds new ones. Not at dusk |
| `tu jest kopalnia`, `ustaw wejście do kopalni tutaj` | remembers where you stand as the mine entrance (kept in `data/places.json`, so also after a restart); ores and stone are then mined from there — the bot walks to it first — instead of a new hole wherever it is. `zapomnij kopalnię` forgets it |
| `tu jest dom`, `ustaw dom tutaj` | remembers where you stand as home (`data/places.json`, survives restarts); `zapomnij dom` forgets it |
| `tu jest dom 2`, `tu jest drugi dom`, `wróć do domu 2`, `prowadź do drugiego domu`, `zapomnij dom 2` | more homes, by number (a digit, `dwa`, `drugi`…); a home without a number is home 1. Home commands below work with any of them; it empties its pockets only into a chest by the home it came to |
| `wróć do domu`, `idź do domu` | walks home on its own and waits there (the base mode becomes "stay" — `chodź` makes it follow you again). With its chest within 32 blocks of home, it then puts everything into it except armor, shield, weapons, tools, food, torches, bow, arrows and common blocks (stone, cobblestone, dirt, gravel, sand…; `odłóż wszystko` puts those in too) |
| `prowadź do domu`, `zaprowadź mnie do domu` | leads you home: if you fall more than 10 blocks behind it stops and waits ("Czekam na ciebie."), if you are more than 24 blocks away or out of sight it walks back to you, and goes on once you are within 6 blocks; at home it empties its pockets into the chest the same way, then keeps following you |
| `ustaw spawn tutaj`, `ustaw spawn tu` | sets its respawn point where you stand (`/spawnpoint`, no bed needed) |
| `ustaw spawn` | walks to the nearest free bed (32 blocks) and sets its respawn point there; without a usable bed, where you stand |
| `idź spać`, `śpij` | sleeps in the nearest free bed (at night) |
| `zrób sobie żelazną zbroję`, `przygotuj się na noc`, `zaplanuj łuk` — or `zrób żelazny kilof` with no iron | a plan the local LLM writes from what the bot carries ("Muszę się zastanowić…"), e.g. stone → stone pickaxe → iron → coal → smelting → iron pickaxe; each step is a command the rules check, and after a failed step the LLM rewrites the rest. Needs the LLM (`roles.llm`) |
| `kontynuuj plan`, `kontynuuj plan 2`, `wróć do planu zbroja` | resumes a plan put aside — any other command, `stój` or dying puts the running plan aside (answers, `daj mi …` and fights don't) |
| `jakie masz plany?`, `porzuć plan 2` | lists the plans with their progress / drops one (plans are kept in `data/plans/` across restarts) |

## Item names

Besides the resources below, the bot knows every item by its name in the Polish game ("Dębowe deski", "Złoże złota", "Pochodnia"), in any word order and ending: `daj mi desek dębowych`, `masz pochodnie?`, `nakop andezytu`. A word several names share means all of them (`daj mi deski` — planks of every wood). The names come from the game's language file, downloaded from Mojang on the first start into `data/lang/` (git-ignored); without it the bot knows only the resources below. In the chat, its lists use the Polish names too.

## Mining

With a mine shown (`tu jest kopalnia`), ores and stone come from around its entrance — except ore within 8 blocks of the bot, which it mines where it is first, going to the mine only for the rest; wood, sand, dirt, gravel and clay from wherever the bot is. Resources: drewno, kamień, węgiel, żelazo, miedź, złoto, diamenty, redstone, lapis, szmaragdy, ziemia, piasek, żwir, glina; `rudy` is any ore and `cenne rudy` any but coal and copper — and any other natural block by its game name (`wykop andezyt`, `nakop diorytu`); it won't mine what players build with ("Tego nie wykopię…"); ancient debris and the Nether's quartz and gold ore are found only in the Nether — asked for elsewhere, the bot goes there through the nearest portal it has crossed before (or one in sight) and mines them there; the count can be a number or words (`pięć`, `sześćdziesiąt cztery`, `stack` = 64). The bot looks within 32 blocks and digs only through natural terrain (stone, dirt, sand, ores…) — never planks, cobblestone, bricks or other building blocks — and takes logs only from trees (natural leaves around them), not from log walls. It digs no holes round a home: within 24 blocks of one it breaks no terrain on its walks and mines nothing but a tree's logs (the ground round a mine you showed stays open). Stone and ores need a pickaxe: throw it one (Q). Going down it digs a staircase, never a vertical shaft, so you can both walk back up. When its inventory is nearly full it drops what is worth least — junk (cobwebs, flowers, seeds, rotten flesh…), then common blocks (dirt, gravel, cobblestone…, keeping one stack to climb out of holes with), then gear worse than what it has — never what it is collecting, food, its best gear or anything valuable, and never something worth more to make room for something worth less (room for stone costs only junk). What it drops is listed to you, coloured the same way. Underground, wherever it is dark it puts a torch down (mobs spawn only in darkness), and when it has none it makes them from coal or charcoal and a stick — or planks, or a log. Setting off to mine with neither torches nor what they are made of, it first cuts three logs from a tree within 24 blocks and mines two coal within 32 (or, with no coal near, smelts a log into charcoal) — with no tree near it says so and goes without. Ore comes in veins: with enough of it, the bot still mines the rest of the vein it is in (blocks touching or one block from what it mined, at most 12 more) — never ore elsewhere. It stops when it has enough, finds no more, or its inventory is still full; fights and other commands interrupt it and it continues afterwards.

## Metal smelter

A smelter you build and the bot keeps going (design and reasons: [command-tree.md](command-tree.md#metal-smelter)).

**Build it:** three blast furnaces in a row, for iron, copper and gold, each with a chest over it and a hopper between the chest and the furnace's top. Behind the furnaces a coal chest feeds a row of hoppers that pass the coal into the furnaces' backs. Hoppers under the furnaces carry the ingots into a double chest. A fifth chest may take the ores no furnace smelts (diamonds, redstone, lapis, emeralds).

**Show it once:** look at each chest and say `to skrzynia na żelazo` (`na miedź`, `na złoto`, `na węgiel`, `na inne rudy`). The bot answers "Dobrze, to skrzynia huty na żelazo." A chest that was its own chest stops being its own, and it asks for a new one.

**Then say `obsługuj hutę`.** The bot:

1. takes what it lacks from the chests of the home it is near (never from the smelter's own chests): raw ores, up to four stacks, and coal for them;
2. puts the raw ores and ore blocks into their chests, and into the coal chest at least the coal the waiting ores need (one coal smelts 8), keeping 4 for torches: "Włożyłem do huty: …";
3. when the iron or gold chest is empty or coal is short, goes digging: down to the level of diamonds and gold first when iron or gold is short, until it has at least 16 iron and 8 gold, with the coal they need; copper only when it is close by: "Brakuje w hucie, idę wykopać: …";
4. comes back and serves again; when nothing is short it says "W hucie są rudy i węgiel. Będę do niej zaglądać co dwie minuty." and looks again every 2 minutes.

It goes on until another command. Two trips in a row that find no ore end it ("Dwa razy nie znalazłem rud dla huty, przestaję ją obsługiwać."). It never opens a furnace: the hoppers take the ingots out, and a lever on the hopper under a furnace keeps the ingots in it for you to take (with the experience).
