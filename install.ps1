#requires -Version 5.1
<#
.SYNOPSIS
  Installs everything Sarecurity needs on Windows (Node.js LTS + npm packages), then optionally starts it.
  Also works as a one-line GitHub bootstrap:  irm "https://raw.githubusercontent.com/sareoo/sarecurity-app/main/install.ps1" | iex

.DESCRIPTION
  1. When run from a URL (irm ... | iex), downloads the repository zip from GitHub into
     %LOCALAPPDATA%\Programs\Sarecurity (keeping any existing data folder), then continues below.
  2. Checks for a compatible Node.js (22.22.2+, 24.15+ or 26+).
  3. If missing or too old, installs the current Node.js LTS using, in order:
       winget  ->  Chocolatey (when running as admin)  ->  a portable per-user copy from nodejs.org
     The portable download is verified against the official SHA256 checksums and needs no admin rights.
  4. Installs the npm packages (npm ci) and creates the data folder.
  5. Optional: registers a scheduled task so Sarecurity starts automatically, and/or starts it now.

  Works in Windows PowerShell 5.1 and PowerShell 7+.

.EXAMPLE
  irm "https://raw.githubusercontent.com/sareoo/sarecurity-app/main/install.ps1" | iex
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\install.ps1
.EXAMPLE
  .\install.ps1 -Start -Port 8080
.EXAMPLE
  .\install.ps1 -Service -BindHost 0.0.0.0 -AppPassword 'S0me-Strong-Pass'
#>
[CmdletBinding()]
param(
  [switch]$Start,                 # start the server when done
  [int]$Port = 3000,              # port for -Start / -Service
  [string]$BindHost = '127.0.0.1',# interface to listen on (0.0.0.0 = all)
  [string]$AppPassword,           # enables HTTP Basic auth (user "admin") for -Start / -Service
  [switch]$Service,               # register a scheduled task that starts Sarecurity automatically
  [switch]$PortableNode,          # skip winget/choco and use the portable nodejs.org build
  [string]$TlsCert,               # PEM certificate file: serve HTTPS directly (recommended for teams)
  [string]$TlsKey,                # PEM private key file for -TlsCert
  [switch]$TrustProxy,            # behind a reverse proxy that terminates HTTPS (sets TRUST_PROXY)
  [switch]$DryRun,                # show what would happen without changing anything
  [string]$Repo,                  # GitHub owner/repo (web one-liner; can also come from $r)
  [string]$Branch = 'main',       # GitHub branch for the web one-liner (can also come from $b)
  [string]$InstallDir             # install folder for the web one-liner (default %LOCALAPPDATA%\Programs\Sarecurity)
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # makes Invoke-WebRequest much faster on 5.1
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}

$AppDir = $PSScriptRoot
$IsWin = ($PSVersionTable.PSEdition -eq 'Desktop') -or $IsWindows

function Write-Step([string]$m) { Write-Host "==> $m" -ForegroundColor Cyan }
function Write-Ok([string]$m)   { Write-Host "    $m" -ForegroundColor Green }
function Write-Warn2([string]$m){ Write-Host "    $m" -ForegroundColor Yellow }

if (-not $IsWin) {
  Write-Host 'This script is for Windows. On Linux or macOS run:  bash ./install.sh' -ForegroundColor Yellow
  exit 1
}

function Copy-SarecurityTree([string]$From, [string]$To, [switch]$Top) {
  New-Item -ItemType Directory -Force -Path $To | Out-Null
  foreach ($item in Get-ChildItem -LiteralPath $From -Force) {
    if ($Top -and $item.Name -in @('data', '.git')) { continue }
    $target = Join-Path $To $item.Name
    if ($item.PSIsContainer) {
      Copy-SarecurityTree -From $item.FullName -To $target
    } else {
      Copy-Item -LiteralPath $item.FullName -Destination $target -Force
    }
  }
}

# ---------------------------------------------------------------- GitHub one-liner bootstrap
$CalledFromWeb = [string]::IsNullOrWhiteSpace($PSScriptRoot) -or -not (Test-Path (Join-Path $PSScriptRoot 'package.json'))
if ($CalledFromWeb) {
  $defaultRepo = 'sareoo/sarecurity-app'
  if (-not $Repo) {
    $callerRepo = Get-Variable -Name r -ValueOnly -ErrorAction SilentlyContinue
    if ($callerRepo) { $Repo = [string]$callerRepo } elseif ($env:SARECURITY_REPO) { $Repo = $env:SARECURITY_REPO } else { $Repo = $defaultRepo }
  }
  if ($Branch -eq 'main') {
    $callerBranch = Get-Variable -Name b -ValueOnly -ErrorAction SilentlyContinue
    if ($callerBranch) { $Branch = [string]$callerBranch }
  }
  $Repo = ([string]$Repo).Trim().TrimEnd('/')
  if ($Repo -match '^https?://github\.com/([^/]+/[^/]+?)(?:\.git)?$') { $Repo = $Matches[1] }
  elseif ($Repo -match '^github\.com/([^/]+/[^/]+?)(?:\.git)?$') { $Repo = $Matches[1] }
  if (-not $Repo -or $Repo -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$') {
    throw "Set a valid GitHub repository, for example: `$r='sareoo/sarecurity-app'; irm `"https://raw.githubusercontent.com/`$r/main/install.ps1`" | iex"
  }
  $Branch = ([string]$Branch).Trim()
  if (-not $Branch) { $Branch = 'main' }
  $targetDir = if ($InstallDir) { $InstallDir } elseif ($env:SARECURITY_INSTALL_DIR) { $env:SARECURITY_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Programs\Sarecurity' }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('sarecurity-download-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    $archiveUrl = if ($env:SARECURITY_ARCHIVE_URL) { $env:SARECURITY_ARCHIVE_URL } else { "https://github.com/$Repo/archive/refs/heads/$Branch.zip" }
    $zip = Join-Path $tmp 'sarecurity.zip'
    Write-Step "Downloading Sarecurity from GitHub ($Repo, $Branch)"
    try {
      Invoke-WebRequest -Uri $archiveUrl -OutFile $zip -UseBasicParsing -Headers @{ 'User-Agent' = 'Sarecurity-Installer' }
    } catch {
      throw "Could not download $archiveUrl . Check the GitHub repository name and branch, and that the repository is accessible. $($_.Exception.Message)"
    }
    $extract = Join-Path $tmp 'extract'
    Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force
    $root = Get-ChildItem -LiteralPath $extract -Directory | Select-Object -First 1
    $source = if ($root) { $root.FullName } else { $extract }
    if (-not (Test-Path (Join-Path $source 'install.ps1')) -or -not (Test-Path (Join-Path $source 'package.json'))) {
      throw "The downloaded archive does not look like a Sarecurity repository (missing install.ps1 or package.json)."
    }
    Write-Step "Installing Sarecurity into $targetDir"
    Copy-SarecurityTree -From $source -To $targetDir -Top
    Write-Ok 'Files downloaded (existing data folder preserved)'
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
  $AppDir = $targetDir
  $Start = $true
}

if (-not (Test-Path (Join-Path $AppDir 'package.json'))) { throw "package.json not found next to install.ps1 ($AppDir)" }

# ---------------------------------------------------------------- helpers
function Test-NodeVersion([string]$v) {
  if ($v -notmatch '^v?(\d+)\.(\d+)\.(\d+)') { return $false }
  $maj = [int]$Matches[1]; $min = [int]$Matches[2]; $pat = [int]$Matches[3]
  if ($maj -ge 26) { return $true }
  if ($maj -eq 24) { return $min -ge 15 }
  if ($maj -eq 22) { return ($min -gt 22) -or ($min -eq 22 -and $pat -ge 2) }
  return $false
}

function Update-SessionPath {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = (@($machine, $user) | Where-Object { $_ }) -join ';'
}

function Get-NodeExe {
  $n = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($n) { return $n.Source }
  return $null
}

function Get-NodeVersion {
  $exe = Get-NodeExe
  if (-not $exe) { return $null }
  try { return (& $exe --version).Trim() } catch { return $null }
}

function Test-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  return (New-Object Security.Principal.WindowsPrincipal $id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-NodeArch {
  $a = $env:PROCESSOR_ARCHITEW6432
  if (-not $a) { $a = $env:PROCESSOR_ARCHITECTURE }
  switch ($a) {
    'AMD64' { 'x64' }
    'ARM64' { 'arm64' }
    default { throw "Unsupported CPU architecture '$a'. Sarecurity needs 64-bit Windows (x64 or ARM64)." }
  }
}

function Get-LatestLts {
  $index = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
  $rel = $index | Where-Object { $_.lts -and (Test-NodeVersion $_.version) } | Select-Object -First 1
  if (-not $rel) { throw 'Could not find a suitable Node.js LTS release on nodejs.org' }
  return $rel.version
}

function Install-NodeWinget {
  $w = Get-Command winget.exe -ErrorAction SilentlyContinue
  if (-not $w) { return $false }
  Write-Step 'Installing Node.js LTS with winget'
  if ($DryRun) { Write-Ok '[dry run] winget install --id OpenJS.NodeJS.LTS -e'; return $true }
  & $w.Source install --id OpenJS.NodeJS.LTS -e --silent --accept-source-agreements --accept-package-agreements | Out-Host
  if ($LASTEXITCODE -ne 0) {
    # Already installed but old -> upgrade instead
    & $w.Source upgrade --id OpenJS.NodeJS.LTS -e --silent --accept-source-agreements --accept-package-agreements | Out-Host
  }
  Update-SessionPath
  return [bool](Test-NodeVersion (Get-NodeVersion))
}

function Install-NodeChoco {
  $c = Get-Command choco.exe -ErrorAction SilentlyContinue
  if (-not $c -or -not (Test-Admin)) { return $false }
  Write-Step 'Installing Node.js LTS with Chocolatey'
  if ($DryRun) { Write-Ok '[dry run] choco upgrade nodejs-lts -y'; return $true }
  & $c.Source upgrade nodejs-lts -y --no-progress | Out-Host
  Update-SessionPath
  return [bool](Test-NodeVersion (Get-NodeVersion))
}

function Install-NodePortable {
  $ver = Get-LatestLts
  $arch = Get-NodeArch
  $name = "node-$ver-win-$arch"
  $base = "https://nodejs.org/dist/$ver"
  $dest = Join-Path $env:LOCALAPPDATA 'Programs\nodejs'
  Write-Step "Installing portable Node.js $ver ($arch) to $dest"
  if ($DryRun) { Write-Ok "[dry run] download $base/$name.zip, verify SHA256, extract, add to user PATH"; return $true }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("sarecurity-node-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    $zip = Join-Path $tmp "$name.zip"
    Invoke-WebRequest -Uri "$base/$name.zip" -OutFile $zip -UseBasicParsing
    $sums = (Invoke-WebRequest -Uri "$base/SHASUMS256.txt" -UseBasicParsing).Content
    $line = ($sums -split "`n") | Where-Object { $_ -match "\s$([regex]::Escape("$name.zip"))\s*$" } | Select-Object -First 1
    if (-not $line) { throw "Checksum for $name.zip not found" }
    $expected = ($line -split '\s+')[0].ToLower()
    $actual = (Get-FileHash -Algorithm SHA256 -Path $zip).Hash.ToLower()
    if ($expected -ne $actual) { throw "Checksum mismatch for $name.zip (expected $expected, got $actual)" }
    Write-Ok 'Checksum verified'

    Expand-Archive -Path $zip -DestinationPath $tmp -Force
    if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
    New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
    Move-Item -Path (Join-Path $tmp $name) -Destination $dest
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }

  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $parts = @($userPath -split ';' | Where-Object { $_ -and ($_.TrimEnd('\') -ne $dest.TrimEnd('\')) })
  [Environment]::SetEnvironmentVariable('Path', (@($dest) + $parts) -join ';', 'User')
  Update-SessionPath
  $env:Path = "$dest;$env:Path"
  Write-Ok 'Added to your user PATH (open a new terminal to pick it up elsewhere)'
  return [bool](Test-NodeVersion (Get-NodeVersion))
}

$AppVersion = try { (Get-Content (Join-Path $AppDir 'package.json') -Raw | ConvertFrom-Json).version } catch { '?' }
$dataDir = Join-Path $AppDir 'data'
Write-Host "Sarecurity $AppVersion installer  ($AppDir)" -ForegroundColor White

function Stop-AppProcesses {
  # Stops node processes running this copy of Sarecurity (started by the scheduled task or by hand).
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='cmd.exe'" -ErrorAction SilentlyContinue)
  $wrappers = @($procs | Where-Object { $_.Name -eq 'cmd.exe' -and $_.CommandLine -and $_.CommandLine -like "*$AppDir*" -and $_.CommandLine -like '*server.js*' })
  $wrapperIds = @($wrappers | ForEach-Object { $_.ProcessId })
  $nodes = @($procs | Where-Object { $_.Name -eq 'node.exe' -and (($_.CommandLine -like "*$AppDir*server.js*") -or ($wrapperIds -contains $_.ParentProcessId)) })
  foreach ($p in @($nodes) + @($wrappers)) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {} }
  return $nodes.Count
}

function Wait-ForPort([int]$p, [int]$seconds = 30) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) {
    $c = New-Object System.Net.Sockets.TcpClient
    try { $c.Connect('127.0.0.1', $p); return $true } catch { Start-Sleep -Milliseconds 500 } finally { $c.Dispose() }
  }
  return $false
}

# ---------------------------------------------------------------- 0. upgrade safety
$existingTask = Get-ScheduledTask -TaskName 'Sarecurity' -ErrorAction SilentlyContinue
$dbFile = Join-Path $dataDir 'db.json'
if (Test-Path $dbFile) {
  # Back up every workspace and the team settings: db.json (owner), system.json (team, sign-in,
  # shared settings) and users\<id>\db.json (team members). Branding images are left in place.
  Write-Step 'Existing data found: backing it up first'
  $backupRoot = Join-Path $dataDir 'backups'
  $backup = Join-Path $backupRoot ('backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  if ($DryRun) { Write-Ok "[dry run] copy db.json, system.json and users\ to $backup" } else {
    New-Item -ItemType Directory -Force -Path $backup | Out-Null
    Copy-Item $dbFile $backup
    $sysFile = Join-Path $dataDir 'system.json'
    if (Test-Path $sysFile) { Copy-Item $sysFile $backup }
    $usersDir = Join-Path $dataDir 'users'
    if (Test-Path $usersDir) { Copy-Item $usersDir (Join-Path $backup 'users') -Recurse }
    Get-ChildItem $backupRoot -Directory -Filter 'backup-*' | Sort-Object Name -Descending | Select-Object -Skip 10 | Remove-Item -Recurse -Force
    Get-ChildItem $backupRoot -File -Filter 'db-*.json' -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -Skip 10 | Remove-Item -Force
    Write-Ok "Backup: $backup (the last 10 are kept)"
  }
}
if ($existingTask -and -not $DryRun) {
  Write-Step 'Stopping the running Sarecurity background task while files are updated'
  try { Stop-ScheduledTask -TaskName 'Sarecurity' -ErrorAction Stop } catch {}
  $n = Stop-AppProcesses
  Write-Ok "Stopped ($n node process(es)); it will be restarted after the update"
}

# ---------------------------------------------------------------- 1. Node.js
Write-Step 'Checking Node.js'
$current = Get-NodeVersion
if ($current -and (Test-NodeVersion $current)) {
  Write-Ok "Node.js $current is installed and compatible"
} else {
  if ($current) { Write-Warn2 "Node.js $current is too old (need 22.22.2+, 24.15+ or 26+)" } else { Write-Warn2 'Node.js is not installed' }
  $ok = $false
  if (-not $PortableNode) {
    try { $ok = Install-NodeWinget } catch { Write-Warn2 "winget failed: $($_.Exception.Message)" }
    if (-not $ok) { try { $ok = Install-NodeChoco } catch { Write-Warn2 "Chocolatey failed: $($_.Exception.Message)" } }
  }
  if (-not $ok) { $ok = Install-NodePortable }
  if (-not $ok) { throw 'Node.js could not be installed. Install Node.js 24 LTS from https://nodejs.org and run this script again.' }
  if (-not $DryRun) { Write-Ok "Using Node.js $(Get-NodeVersion)" }
}

# ---------------------------------------------------------------- 2. npm packages
Write-Step 'Installing npm packages'
$nodeExe = Get-NodeExe
# Call npm-cli.js through node directly: avoids npm.ps1 execution-policy problems.
$npmCli = if ($nodeExe) { Join-Path (Split-Path $nodeExe) 'node_modules\npm\bin\npm-cli.js' } else { $null }
$npmArgs = if (Test-Path (Join-Path $AppDir 'package-lock.json')) { @('ci', '--omit=dev', '--no-audit', '--no-fund') } else { @('install', '--omit=dev', '--no-audit', '--no-fund') }
if ($DryRun) {
  Write-Ok "[dry run] npm $($npmArgs -join ' ')  (in $AppDir)"
} else {
  Push-Location $AppDir
  try {
    if ($npmCli -and (Test-Path $npmCli)) { & $nodeExe $npmCli @npmArgs } else { & npm.cmd @npmArgs }
    if ($LASTEXITCODE -ne 0) { throw "npm $($npmArgs[0]) failed (exit code $LASTEXITCODE)" }
  } finally { Pop-Location }
  Write-Ok 'Packages installed'
}

if (-not $DryRun) { New-Item -ItemType Directory -Force -Path $dataDir | Out-Null }

# ---------------------------------------------------------------- 3. auto-start task
if ($Service) {
  Write-Step 'Registering scheduled task "Sarecurity"'
  if ($BindHost -ne '127.0.0.1' -and $BindHost -ne 'localhost' -and -not $AppPassword) {
    Write-Warn2 'Listening beyond localhost without -AppPassword: anyone on the network could use the app.'
  }
  $envs = "set `"PORT=$Port`"&& set `"HOST=$BindHost`""
  if ($TrustProxy) { $envs += "&& set `"TRUST_PROXY=true`"" }
  if ($AppPassword) { $envs += "&& set `"APP_PASSWORD=$AppPassword`"" }
  if ($TlsCert -and $TlsKey) { $envs += "&& set `"TLS_CERT=$((Resolve-Path $TlsCert).Path)`"&& set `"TLS_KEY=$((Resolve-Path $TlsKey).Path)`"" }
  $cmdLine = "/c $envs&& `"$nodeExe`" `"$AppDir\server.js`" >> `"$dataDir\server.log`" 2>&1"
  if ($DryRun) {
    Write-Ok "[dry run] task runs: cmd.exe $cmdLine"
  } else {
    $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument $cmdLine -WorkingDirectory $AppDir
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
    $user = "$env:USERDOMAIN\$env:USERNAME"
    if (Test-Admin) {
      $trigger = New-ScheduledTaskTrigger -AtStartup
      $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType S4U -RunLevel Limited
      Write-Ok 'Starts at boot (runs as you, no login needed)'
    } else {
      $trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
      $principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
      Write-Ok 'Starts when you log on (run as Administrator to start at boot instead)'
    }
    Register-ScheduledTask -TaskName 'Sarecurity' -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName 'Sarecurity'
    Write-Ok "Task registered and started. Logs: $dataDir\server.log"
    Write-Ok 'Remove it later with:  Unregister-ScheduledTask -TaskName Sarecurity'
  }
} elseif ($existingTask -and -not $DryRun) {
  Write-Step 'Restarting the existing Sarecurity background task with the updated files'
  Start-ScheduledTask -TaskName 'Sarecurity'
}

if (($Service -or $existingTask) -and -not $DryRun) {
  $checkPort = $Port
  if (-not $Service -and $existingTask) {
    # Use the port the existing task was registered with.
    $arg = ($existingTask.Actions | Select-Object -First 1).Arguments
    if ($arg -match 'PORT=(\d+)') { $checkPort = [int]$Matches[1] }
  }
  if (Wait-ForPort $checkPort 30) { Write-Ok "Sarecurity is up and listening on port $checkPort" }
  else { Write-Warn2 "Sarecurity did not start listening on port $checkPort within 30s. Check $dataDir\server.log" }
}

# ---------------------------------------------------------------- 4. done / start
$scheme = if ($TlsCert -and $TlsKey) { 'https' } else { 'http' }
$url = "$($scheme)://$(if ($BindHost -eq '0.0.0.0') { 'localhost' } else { $BindHost }):$Port"
Write-Host ''
Write-Host "Sarecurity $AppVersion is installed." -ForegroundColor Green
if ($Start -and $existingTask -and -not $Service) {
  Write-Warn2 'Skipping -Start: the Sarecurity background task is already running this install.'
  $Start = $false
}
if (-not $Service -and -not $Start -and -not $existingTask) {
  Write-Host "Start it with:  npm start      (then open $url)"
  Write-Host 'Or run:         .\install.ps1 -Start'
}
if ($Start -and -not $Service -and -not $DryRun) {
  Write-Step "Starting Sarecurity on $url  (Ctrl+C to stop)"
  $env:PORT = "$Port"; $env:HOST = $BindHost
  if ($TrustProxy) { $env:TRUST_PROXY = 'true' }
  if ($AppPassword) { $env:APP_PASSWORD = $AppPassword }
  if ($TlsCert -and $TlsKey) { $env:TLS_CERT = (Resolve-Path $TlsCert).Path; $env:TLS_KEY = (Resolve-Path $TlsKey).Path }
  Push-Location $AppDir
  try { & $nodeExe (Join-Path $AppDir 'server.js') } finally { Pop-Location }
}
