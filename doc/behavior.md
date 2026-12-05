# Behavior on its own

What the bot does without being told, next to the [commands](commands.md) it is given. Which reaction wins when several apply (safety → defending the player → the task → following) and why each rule is the way it is: [architecture.md](architecture.md#priorities).

## Fighting

- It fights hostile mobs near you or itself — but only with a sword or axe and some armor (an iron chestplate or about a full leather set).
- With a weapon and no armor it fights only a mob already on it and runs from skeletons. With no weapon it runs from mobs near it and leaves the ones near you to you.
- It never attacks a creeper (`atakuj creepera` is refused, `strzel do creepera` works) and runs from one that comes within 8 blocks — unless it has a shield: then it stops, faces the creeper and blocks the blast (the blast still breaks blocks around it).
- It always flees from a warden, and from a creeper when it has no shield.
- Before every fight it takes its best sword or axe in hand.

## Health and food

- It eats when hungry, or when hurt with too little food to heal.
- At 5 hearts or less it runs from a mob — but a zombie or spider already on it is fought, since it would catch up anyway.
- Running away it never digs, takes no drop that would hurt, and swims only when there is no way round.

## Finding you

- When you are too far away to see, it asks the server for your position (`/data get entity` — the bot must be op) and walks there, however far. If it gets no closer for 30 s, it says it can't reach you and writes the spot to `logs/stuck.log`. From deep in a mine (more than 16 blocks below you) it first climbs to your height, 16 blocks at a time — taking stairs or a cave going up where there are any, else digging a staircase through natural rock — and then walks over to you.
- When you go through a nether portal while it follows you, it walks into the same portal after you (it can't follow you into the End).
- It remembers every portal it has gone through, both ends, so once led through it later finds its way: with no portal nearby it walks to the nearest one it knows, and if it can't get to the portal (no closer for a minute) it asks you to come for it. Otherwise it never steps into a portal.

## Gifts and gear

- An item you throw (Q) is taken as a gift — the bot goes and picks it up.
- Armor and a shield it gets go on at once if they beat what it wears.

## Getting around

- It opens wooden doors and gates on its way and closes them behind itself (iron doors stay closed).
- It walks round sweet berry bushes.
- Across a gap, lava or water it can put down a bridge of dirt, cobblestone, cobbled deepslate or netherrack it carries — over water only when that beats swimming, which walking almost always prefers. It keeps a stack of them for that.
- It never breaks building blocks (planks, cobblestone, bricks…). Natural terrain it digs only as a last resort — e.g. to get out of a hole — or when mining. Note: a build made of dirt or natural stone looks like terrain to it.

## Water and lava

- It swims to the nearest bank when it gets stuck in water — or, in a flooded shaft with the ground out of reach, digs a step into a natural wall (stone, dirt; never a built one) just above the water and climbs into it. Nothing is dug where water or lava lies behind the wall.
- When it runs low on air under water it drops whatever it is doing and swims up (or to the bank, under ice or a cave ceiling).
- It gets out of lava straight away.
- While mining it leaves blocks under deep water alone, and gives up a block (or, going back for its things, an item) that took it out of air.

## Sleep

- When you lie down in a bed, it goes to sleep too — otherwise the night couldn't be skipped while the bot is online.

## Logs

- Damage it takes with no mob around, and every death with the server's death message and the weapon and armor it had, go to `logs/hazards.jsonl`.
- With Basal on, every game event (a mob shows up, the bot or you get hurt, it starts or stops fighting) also asks Basal what it would do. Its answer goes to `logs/situations.jsonl` next to what the rules did, but doesn't steer the bot yet ([basal-experiments.md](basal-experiments.md#7-situations-shadow-mode)).
