# Minecraft server

What the bot needs from the server, and how to run one. Running and maintaining the server (backups, autostart, updates) is ordinary administration and not part of this project; the server itself (jar, world) is never committed.

Everyone plays **Minecraft Java Edition**, so a plain vanilla server is enough — no Geyser/Bedrock bridge.

## Requirements

| Setting | Value | Why |
|---|---|---|
| Edition | Java, **vanilla** | Mineflayer is a Java protocol client; vanilla behaves exactly like the normal game (Paper is lighter but changes some mechanics). |
| Version | **one pinned version** from Mineflayer's tested list — `1.21.11` for now | Block names, entity types and protocol differ between versions. Server, players' clients and the bot use the same version. |
| `online-mode` | `false` | The bot has no Microsoft account. The server must therefore never be exposed to the internet. |
| Bot permissions | `/op MineBot` (required) | The bot finds an owner who is out of sight with `/data get entity`, sets its spawn with `/spawnpoint` and shows what it heard with `/tellraw` — all need op. Op also lifts spawn protection (which silently blocks digging, placing and opening chests near spawn) and allows test commands (`/give`, `/summon`). |
| Network | LAN, port 25565/TCP open in the firewall for the private network | The bot runs on another PC. |

### Hardware

The server renders nothing, so GPU/VRAM doesn't matter (the server PC's GTX 1060 6 GB renders the player's game client, which runs on the same machine). What counts:

| Resource | Need (a few players + the bot, vanilla) |
|---|---|
| RAM | 2–4 GB for the server (`-Xmx3G`) plus the OS; the server PC has 16 GB, plenty of headroom. |
| CPU | Single-core speed — the main server loop (ticks) runs on one thread. Any reasonably modern CPU is enough. |
| Disk | SSD preferred — faster world generation and saves. |
| Network | Wired LAN preferred; Wi-Fi works. |

If someone also plays on the server PC, keep the server at `-Xmx3G` and leave the rest for the client.

Check the tested versions of the installed Mineflayer with:

```bash
node -e "console.log(require('mineflayer').testedVersions)"
```

Changing the pinned version means updating it here, in the bot config, and checking the `mineflayer` skill notes still hold.

### `server.properties`

```properties
online-mode=false
spawn-protection=0
difficulty=normal
gamemode=survival
view-distance=8
simulation-distance=8
# Pathfinder occasionally produces movement that vanilla flags as flying and kicks for:
allow-flight=true
# Offline mode lets anyone on the LAN join with any name; whitelist the known names:
white-list=true
enforce-whitelist=true
```

Then on the server console: `whitelist add <player>`, `whitelist add MineBot`, `op MineBot`.

## Automatic setup

[scripts/setup-server.ps1](../scripts/setup-server.ps1) does all the steps below: installs Java with winget if missing, downloads the pinned `server.jar` and checks its SHA-1, asks to accept the EULA, writes `server.properties`, writes `whitelist.json`/`ops.json` with offline UUIDs (the bot is opped), adds the firewall rule and creates `start.bat`. It can be run again safely; it updates files and never touches the world.

Player names, bot name, version and port come from `config.json` — the same git-ignored config the bot uses. Copy `config.example.json` to `config.json` and fill in `players` and `owner`; real names never go into the repo. The script looks for `config.json` next to itself first, then in the repo root, so the server PC needs either the repo with `config.json` copied in, or just `setup-server.ps1` and `config.json` in one folder.

Player names are case-sensitive — in offline mode the UUID is derived from the exact name.

On the server PC, in a PowerShell **run as administrator** (needed for the firewall rule), from the repo folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-server.ps1
```

(Or `.\setup-server.ps1` in place of `scripts\setup-server.ps1` when the script was copied on its own.) Then start the server with `C:\MinecraftServer\start.bat`. Options: `-Path`, `-Memory`, `-Start`, `-Config`; `-Players`, `-BotName`, `-Version`, `-Port` override `config.json`; `-Test` sets up the dev test server (below).

## Setting up on Windows by hand

On the PC that hosts the server:

1. **Java** — install a 64-bit JDK of the version the chosen Minecraft release requires (Java 21 for 1.21.x), e.g. Eclipse Temurin. Check with `java -version`.
2. **Server jar** — the official download page (minecraft.net → Download → Server) offers only the latest release. A specific version's `server.jar` is linked from that version's entry in Mojang's version manifest (`piston-meta.mojang.com/mc/game/version_manifest_v2.json` → version → `downloads.server`).
3. Put `server.jar` in its own folder, e.g. `C:\MinecraftServer`, and start it once:
   ```bash
   java -Xms2G -Xmx3G -jar server.jar nogui
   ```
   It stops and creates `eula.txt` — set `eula=true` (this accepts the Minecraft EULA).
4. Edit `server.properties` as above and start the server again.
5. **Firewall** — in an administrator PowerShell:
   ```powershell
   New-NetFirewallRule -DisplayName "Minecraft server" -Direction Inbound -Protocol TCP -LocalPort 25565 -Action Allow -Profile Private
   ```
   The network connection must be set to *Private* in Windows settings.
6. Note the server PC's LAN address (`ipconfig` → IPv4, e.g. `192.168.1.20`) — it goes into the bot config. A DHCP reservation in the router keeps it from changing.
7. **Players' clients** — in the Minecraft Launcher create an installation with the pinned version, otherwise the launcher uses the latest release and can't join.

## Test server for development

Testing a behavior needs a running server, but starting the other PC for every change is slow. During development, run a small throwaway server on the bot PC:

- Only while writing and testing code — not together with the game client, Basal and Whisper; 16 GB RAM isn't enough for all of them. Full runs use the server on the other PC.
- Lives in `server/` in the repo folder (git-ignored), `-Xmx2G`.
- A separate world: `level-type=minecraft:flat`, `difficulty=peaceful`, `spawn-monsters=false`; mobs are summoned on demand (`/summon zombie ~5 ~ ~`) so each test is repeatable.
- Same pinned version and the same `online-mode`, `spawn-protection` and `allow-flight` settings as the main server.
- Set up with `scripts\setup-server.ps1 -Test`: every player from `config.json` is opped, no firewall rule, `-Xmx2G`.

## In-game tests

`npm run test:game` runs the scenarios in `gametest/` (`*.scenario.js`, `node:test`) against the test server above, so what the unit tests fake — pathfinder, physics, the server opening a chest — is checked for real. The harness (`gametest/harness.js`) starts the server from `server/` with the Java `start.bat` names, on port 25599 and with a world of its own (`gametest-world`, made anew every run), so a test world you play in is left alone. It connects the owner from `config.json` as a second client (in creative, so mobs leave it alone) and the bot as `npm start` makes it, with the rules only (no Basal, no LLM). The bot keeps its places and logs in a temporary folder (`MINEBOT_HOME`, `src/paths.js`), never in `data/` and `logs/`.

Each scenario resets its scene (mobs and items gone, the bot's inventory empty, health and food full, back to following), builds it with console commands (`/fill`, `/setblock`, `/summon`, `/give`, `/place feature`), gives the command on the chat as the owner and waits, with a time limit, for the outcome in the world: what the bot carries or wears, a mob gone, the bot out of the water. Run it before and after bigger changes, not in CI: it needs Java and takes minutes, and no game client or Basal on the bot PC meanwhile (RAM). It needs the test server set up once (`scripts\setup-server.ps1 -Test`).

Scenarios so far (`gametest/basics.scenario.js`): a helmet the owner throws is picked up and worn; an armed bot kills a zombie; out of a flooded shaft through a step dug into its wall; logs stored in its chest; trees cut, "stój" in between, and cut again when asked. The shaft one found a bug on its first run: the old way out (a block put under itself) never worked in game, and was replaced ([plan.md](plan.md#stage-1--rule-based-bot), stuck recovery). A scenario that shows a bug stays, as a `todo` with the reason, until the bug is fixed.

The console commands a scenario gives are checked: one the server refuses fails the scenario at once. Minecraft 1.21.11 renamed the game rules (`advance_time`, `advance_weather`, `spawn_mobs`, `spawn_monsters`, `immediate_respawn`); the old names were refused without a word, and zombies spawned into the night of the fight scenario.
