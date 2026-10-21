# Minecraft server

What the bot needs from the server, and how to run one. Running and maintaining the server (backups, autostart, updates) is ordinary administration and not part of this project; the server itself (jar, world) is never committed.

Everyone plays **Minecraft Java Edition**, so a plain vanilla server is enough — no Geyser/Bedrock bridge.

## Requirements

| Setting | Value | Why |
|---|---|---|
| Edition | Java, **vanilla** | Mineflayer is a Java protocol client; vanilla behaves exactly like the normal game (Paper is lighter but changes some mechanics). |
| Version | **one pinned version** from Mineflayer's tested list — `1.21.11` for now | Block names, entity types and protocol differ between versions. Server, players' clients and the bot use the same version. |
| `online-mode` | `false` | The bot has no Microsoft account. The server must therefore never be exposed to the internet. |
| Bot permissions | `/op MineBot` **or** `spawn-protection=0` | Spawn protection silently blocks digging, placing and opening chests for non-op players near spawn. Op also allows test commands (`/give`, `/tp`, `/summon`). |
| Network | LAN, port 25565/TCP open in the firewall for the private network | The bot runs on another PC. |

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

## Setting up on Windows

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
- Possible later addition: a start script in `scripts/` that downloads the pinned `server.jar` and writes the test `server.properties`.
