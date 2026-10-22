<#
.SYNOPSIS
    Sets up a vanilla Minecraft Java server for MineBot (see doc/server.md).

.DESCRIPTION
    Installs Java if missing (winget, Eclipse Temurin), downloads the pinned server.jar
    from Mojang and verifies its SHA-1, accepts the EULA after asking, writes
    server.properties, whitelists the players and the bot, ops the bot, opens the
    firewall port for private networks and writes start.bat.

    Safe to run again: existing files are updated, not replaced; the world is never touched.

    Players, bot name, version and port come from config.json next to the script, or else
    in the repo root (copy config.example.json); parameters given on the command line override it.

.EXAMPLE
    # Main server on the other PC (run as administrator for the firewall rule):
    powershell -ExecutionPolicy Bypass -File scripts\setup-server.ps1

.EXAMPLE
    # Throwaway test server in server/ next to the repo: flat, peaceful, everyone opped:
    powershell -ExecutionPolicy Bypass -File scripts\setup-server.ps1 -Test
#>
[CmdletBinding()]
param(
    # Player names allowed to join (case-sensitive: offline UUIDs are derived from the exact name).
    # Default: "players" and "owner" from config.json.
    [string[]]$Players,
    [string]$BotName,
    [string]$Version,
    # Server folder. Default: C:\MinecraftServer, or <repo>\server with -Test.
    [string]$Path,
    # Max heap. Default: 3G, or 2G with -Test.
    [string]$Memory,
    [int]$Port,
    # Default: config.json next to the script, else in the repo root.
    [string]$Config,
    # Throwaway dev server: flat world, peaceful, all players opped, no firewall rule.
    [switch]$Test,
    # Accept the Minecraft EULA without asking.
    [switch]$AcceptEula,
    [switch]$SkipFirewall,
    # Start the server when setup is done.
    [switch]$Start
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'  # Invoke-WebRequest is very slow with the progress bar in PS 5.1
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repoRoot = Split-Path $PSScriptRoot -Parent
if (-not $Config) {
    # Next to the script first, so the script and config.json can be copied to the server PC on their own.
    $Config = Join-Path $PSScriptRoot 'config.json'
    if (-not (Test-Path $Config)) { $Config = Join-Path $repoRoot 'config.json' }
}
if (Test-Path $Config) {
    $cfg = Get-Content $Config -Raw | ConvertFrom-Json
    if (-not $Players) { $Players = @($cfg.players) + $cfg.owner }
    if (-not $BotName) { $BotName = $cfg.bot.username }
    if (-not $Version) { $Version = $cfg.server.version }
    if (-not $Port) { $Port = $cfg.server.port }
} elseif (-not $Players) {
    Write-Host "No $Config and no -Players given." -ForegroundColor Red
    Write-Host "Copy config.example.json to config.json, put your player names in it and run again."
    exit 1
}
$Players = @($Players | Where-Object { $_ })
if (-not $Players) { throw "No player names - fill in `"players`" in $Config or pass -Players." }
if (-not $BotName) { $BotName = 'MineBot' }
if (-not $Version) { $Version = '1.21.11' }
if (-not $Port) { $Port = 25565 }

if (-not $Path) {
    if ($Test) { $Path = Join-Path $repoRoot 'server' } else { $Path = 'C:\MinecraftServer' }
}
if (-not $Memory) {
    if ($Test) { $Memory = '2G' } else { $Memory = '3G' }
}
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false

function Write-Step([string]$Text) { Write-Host "`n==> $Text" -ForegroundColor Cyan }

function Write-TextFile([string]$File, [string]$Text) {
    # Set-Content in PS 5.1 writes a BOM, which breaks the first key of a .properties file.
    [IO.File]::WriteAllText($File, $Text, $Utf8NoBom)
}

function Confirm-Choice([string]$Question) {
    $answer = Read-Host "$Question [t/N]"
    return $answer -match '^(t|tak|y|yes)$'
}

# Offline-mode UUID, the same as the server computes: UUID v3 of "OfflinePlayer:<name>".
function Get-OfflineUuid([string]$Name) {
    $md5 = [Security.Cryptography.MD5]::Create()
    $bytes = $md5.ComputeHash([Text.Encoding]::UTF8.GetBytes("OfflinePlayer:$Name"))
    $bytes[6] = ($bytes[6] -band 0x0f) -bor 0x30
    $bytes[8] = ($bytes[8] -band 0x3f) -bor 0x80
    $hex = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    return '{0}-{1}-{2}-{3}-{4}' -f $hex.Substring(0, 8), $hex.Substring(8, 4), $hex.Substring(12, 4), $hex.Substring(16, 4), $hex.Substring(20, 12)
}

function Get-JavaMajor([string]$Java) {
    # java -version prints to stderr; cmd keeps PS 5.1 from turning that into errors.
    $output = cmd /c "`"$Java`" -version 2>&1"
    if (($output | Out-String) -match 'version "(\d+)(?:\.(\d+))?') {
        if ($Matches[1] -eq '1') { return [int]$Matches[2] }  # 1.8 -> 8
        return [int]$Matches[1]
    }
    return 0
}

function Find-Java([int]$Major) {
    $candidates = @()
    $cmd = Get-Command java -ErrorAction SilentlyContinue
    if ($cmd) { $candidates += $cmd.Source }
    if ($env:JAVA_HOME) { $candidates += Join-Path $env:JAVA_HOME 'bin\java.exe' }
    $candidates += Get-ChildItem 'C:\Program Files\Eclipse Adoptium\*\bin\java.exe', 'C:\Program Files\Java\*\bin\java.exe' -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending | ForEach-Object { $_.FullName }
    foreach ($java in $candidates) {
        if ((Test-Path $java) -and (Get-JavaMajor $java) -ge $Major) { return $java }
    }
    return $null
}

function Update-JsonList([string]$File, [object[]]$Entries) {
    # Merge by name so entries added by hand or by server commands survive.
    $list = @()
    if (Test-Path $File) {
        $existing = Get-Content $File -Raw | ConvertFrom-Json
        if ($existing) { $list = @($existing) }
    }
    foreach ($entry in $Entries) {
        $list = @($list | Where-Object { $_.name -ne $entry.name }) + $entry
    }
    Write-TextFile $File (ConvertTo-Json -InputObject @($list) -Depth 3)
}

# --- Version info -----------------------------------------------------------------

Write-Step "Looking up Minecraft $Version"
$manifest = Invoke-RestMethod 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
$entry = $manifest.versions | Where-Object { $_.id -eq $Version } | Select-Object -First 1
if (-not $entry) { throw "Version $Version not found in Mojang's version manifest." }
$versionInfo = Invoke-RestMethod $entry.url
$download = $versionInfo.downloads.server
$javaMajor = [int]$versionInfo.javaVersion.majorVersion
Write-Host "Needs Java $javaMajor."

# --- Java -------------------------------------------------------------------------

Write-Step "Checking Java $javaMajor+"
$java = Find-Java $javaMajor
if (-not $java) {
    $package = "EclipseAdoptium.Temurin.$javaMajor.JDK"
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "Java $javaMajor not found and winget is unavailable. Install a 64-bit JDK $javaMajor (e.g. Eclipse Temurin) and run again."
    }
    if (-not (Confirm-Choice "Java $javaMajor not found. Install $package with winget?")) {
        throw "Java $javaMajor is required."
    }
    winget install --id $package --exact --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    $java = Find-Java $javaMajor
    if (-not $java) { throw "Java was installed but not found. Open a new PowerShell window and run again." }
}
Write-Host "Using $java"

# --- server.jar -------------------------------------------------------------------

Write-Step "Downloading server.jar to $Path"
New-Item -ItemType Directory -Force $Path | Out-Null
$jar = Join-Path $Path 'server.jar'
if ((Test-Path $jar) -and (Get-FileHash $jar -Algorithm SHA1).Hash -eq $download.sha1) {
    Write-Host 'Already up to date.'
} else {
    $tmp = "$jar.download"
    Invoke-WebRequest $download.url -OutFile $tmp -UseBasicParsing
    if ((Get-FileHash $tmp -Algorithm SHA1).Hash -ne $download.sha1) {
        Remove-Item $tmp
        throw 'Downloaded server.jar has a wrong SHA-1 checksum.'
    }
    Move-Item $tmp $jar -Force
    Write-Host 'Downloaded and verified.'
}

# --- EULA -------------------------------------------------------------------------

Write-Step 'Minecraft EULA'
$eulaFile = Join-Path $Path 'eula.txt'
if ((Test-Path $eulaFile) -and (Get-Content $eulaFile -Raw) -match 'eula=true') {
    Write-Host 'Already accepted.'
} else {
    if (-not $AcceptEula) {
        Write-Host 'Running the server requires accepting the Minecraft EULA: https://aka.ms/MinecraftEULA'
        if (-not (Confirm-Choice 'Do you accept it?')) { throw 'The EULA was not accepted.' }
    }
    Write-TextFile $eulaFile "eula=true`n"
    Write-Host 'Accepted.'
}

# --- server.properties ------------------------------------------------------------

Write-Step 'Writing server.properties'
$settings = [ordered]@{
    'online-mode'         = 'false'
    'spawn-protection'    = '0'
    'allow-flight'        = 'true'  # pathfinder movement sometimes looks like flying to vanilla
    'white-list'          = 'true'
    'enforce-whitelist'   = 'true'
    'gamemode'            = 'survival'
    'difficulty'          = 'normal'
    'view-distance'       = '8'
    'simulation-distance' = '8'
    'server-port'         = "$Port"
    'motd'                = 'MineBot'
}
if ($Test) {
    $settings['level-type'] = 'minecraft\:flat'
    $settings['difficulty'] = 'peaceful'
    $settings['spawn-monsters'] = 'false'
}
$propsFile = Join-Path $Path 'server.properties'
$lines = New-Object System.Collections.Generic.List[string]
if (Test-Path $propsFile) { $lines.AddRange([string[]](Get-Content $propsFile)) }
foreach ($key in $settings.Keys) {
    $line = "$key=$($settings[$key])"
    $index = -1
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match "^$([regex]::Escape($key))=") { $index = $i; break }
    }
    if ($index -ge 0) { $lines[$index] = $line } else { $lines.Add($line) }
}
Write-TextFile $propsFile (($lines -join "`n") + "`n")
if ($Test -and (Test-Path (Join-Path $Path 'world'))) {
    Write-Host 'Note: the world already exists; level-type only applies to a new world.' -ForegroundColor Yellow
}

# --- Whitelist and ops ------------------------------------------------------------

Write-Step 'Whitelisting players'
# "powershell -File" passes "A,B" as one string, so split it here.
$names = @($Players | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ }) + $BotName | Select-Object -Unique
Update-JsonList (Join-Path $Path 'whitelist.json') ($names | ForEach-Object {
    [pscustomobject]@{ uuid = (Get-OfflineUuid $_); name = $_ }
})
if ($Test) { $opNames = $names } else { $opNames = @($BotName) }
Update-JsonList (Join-Path $Path 'ops.json') ($opNames | ForEach-Object {
    [pscustomobject]@{ uuid = (Get-OfflineUuid $_); name = $_; level = 4; bypassesPlayerLimit = $false }
})
Write-Host "Whitelisted: $($names -join ', ')"
Write-Host "Opped: $($opNames -join ', ')"

# --- Start script -----------------------------------------------------------------

Write-Step 'Writing start.bat'
$startBat = Join-Path $Path 'start.bat'
Write-TextFile $startBat "@echo off`r`ncd /d `"%~dp0`"`r`n`"$java`" -Xms2G -Xmx$Memory -jar server.jar nogui`r`npause`r`n"
Write-Host $startBat

# --- Firewall ---------------------------------------------------------------------

if (-not $Test -and -not $SkipFirewall) {
    Write-Step "Opening port $Port/TCP for private networks"
    $ruleName = 'Minecraft server'
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue) {
        Write-Host 'Rule already exists.'
    } elseif ($isAdmin) {
        New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private | Out-Null
        Write-Host 'Rule added.'
    } else {
        Write-Host 'Not running as administrator - skipped. Run the script again as administrator, or run:' -ForegroundColor Yellow
        Write-Host "  New-NetFirewallRule -DisplayName `"$ruleName`" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private"
    }
    $public = Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' }
    foreach ($p in $public) {
        Write-Host "Network '$($p.Name)' is Public - the rule doesn't apply to it. Set it to Private in Windows settings." -ForegroundColor Yellow
    }
}

# --- Summary ----------------------------------------------------------------------

Write-Step 'Done'
$ips = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | ForEach-Object { $_.IPv4Address.IPAddress }
Write-Host "Server folder: $Path"
Write-Host "Start it with: $startBat"
Write-Host "Address for the bot config and players: $($ips -join ', '):$Port"
Write-Host "Players need a launcher installation with version $Version."
Write-Host 'Never forward this port on the router: online-mode=false lets anyone use any name.' -ForegroundColor Yellow

if ($Start) {
    Write-Step 'Starting the server'
    Start-Process -FilePath $startBat -WorkingDirectory $Path
}
