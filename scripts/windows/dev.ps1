[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('check', 'setup', 'start', 'stop', 'emulators-start', 'emulators-stop', 'test', 'emulator-test', 'auth-test', 'seed', 'reset', 'health', 'extension')]
    [string] $Action
)
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$StateDir = Join-Path $Root '.kpn-dev'
$NodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
$NpmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
$Node = if ($NodeCommand) { $NodeCommand.Source } else { $null }
$NpmCli = if ($NpmCommand) { Join-Path (Split-Path $NpmCommand.Source) 'node_modules\npm\bin\npm-cli.js' } else { $null }

function Write-Info([string] $Message) { Write-Host "[kpn] $Message" }
function Invoke-Npm([string[]] $Arguments) {
    if (-not $Node -or -not (Test-Path $NpmCli)) { throw 'Node.js/npm が見つかりません。Node.js 22.13 以上を導入してください。' }
    Push-Location $Root
    try {
        & $Node $NpmCli @Arguments
        if ($LASTEXITCODE -ne 0) { throw "npm command failed ($LASTEXITCODE)" }
    } finally { Pop-Location }
}
function Test-NodeVersion {
    if (-not $Node) { throw 'Node.js が見つかりません。https://nodejs.org/ から22.13以上を導入してください。' }
    $versionText = (& $Node -p 'process.versions.node').Trim()
    if ([version] $versionText -lt [version] '22.13') { throw "Node.js 22.13 以上が必要です (installed: $versionText)." }
    Write-Info "Node.js $versionText"
}
function Get-StatePath([string] $Name) { Join-Path $StateDir "$Name.json" }
function Start-LocalProcess([string] $Name, [string[]] $NpmArguments) {
    Test-NodeVersion
    if (-not (Test-Path $NpmCli)) { throw '先に setup を実行してください。' }
    if (-not (Test-Path $StateDir)) { New-Item -ItemType Directory -Path $StateDir | Out-Null }
    $statePath = Get-StatePath $Name
    if (Test-Path $statePath) {
        $oldState = Get-Content -Raw $statePath | ConvertFrom-Json
        $old = Get-CimInstance Win32_Process -Filter "ProcessId=$($oldState.pid)" -ErrorAction SilentlyContinue
        if ($old) { throw "$Name はすでに起動中です (PID $($oldState.pid)). stop を実行してください。" }
        Remove-Item $statePath -Force
    }
    $arguments = @('"' + $NpmCli + '"', '--prefix', '"' + $Root + '"') + $NpmArguments
    $outPath = Join-Path $StateDir "$Name.out.log"
    $errPath = Join-Path $StateDir "$Name.err.log"
    $process = Start-Process -FilePath $Node -ArgumentList $arguments -WorkingDirectory $Root -PassThru -WindowStyle Hidden -RedirectStandardOutput $outPath -RedirectStandardError $errPath
    Start-Sleep -Milliseconds 800
    if ($process.HasExited) { throw "$Name の起動に失敗しました。.kpn-dev\$Name.err.log を確認してください。" }
    $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)"
    $state = [ordered]@{ pid = $process.Id; commandLine = $processInfo.CommandLine; startedUtc = [DateTime]::UtcNow.ToString('o') }
    $state | ConvertTo-Json | Set-Content -Encoding UTF8 $statePath
    Write-Info "$Name started (PID $($process.Id)). Logs: .kpn-dev\$Name.*.log"
}
function Stop-LocalProcess([string] $Name) {
    $statePath = Get-StatePath $Name
    if (-not (Test-Path $statePath)) { Write-Info "$Name is not tracked as running."; return }
    $state = Get-Content -Raw $statePath | ConvertFrom-Json
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$($state.pid)" -ErrorAction SilentlyContinue
    if ($process) {
        $sameCommand = [string]::Equals([string] $process.CommandLine, [string] $state.commandLine, [StringComparison]::Ordinal)
        $belongsToProject = ([string] $process.CommandLine).IndexOf($Root, [StringComparison]::OrdinalIgnoreCase) -ge 0
        if (-not $sameCommand -or -not $belongsToProject) { throw "PID $($state.pid) のプロセスが起動時と一致しません。誤停止を避けるため停止しません。.kpn-dev\$Name.json を確認してください。" }
        & taskkill.exe /PID $state.pid /T /F | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "taskkill failed ($LASTEXITCODE)" }
    }
    Remove-Item $statePath -Force
    Write-Info "$Name stopped."
}
try {
    switch ($Action) {
        'check' {
            Test-NodeVersion
            if (-not $NpmCli -or -not (Test-Path $NpmCli)) { throw 'npm.cmd が見つかりません。Node.js のインストールを修復してください。' }
            $java = Get-Command java.exe -ErrorAction SilentlyContinue
            if ($java) { Write-Info "Java: $((& $java.Source -version 2>&1 | Select-Object -First 1))" }
            else { Write-Info 'Java 21 は Emulator の実行時に必要です。' }
            foreach ($name in @('GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_CONFIG', 'GCLOUD_PROJECT')) {
                if (Test-Path "Env:$name") { Write-Warning "$name is set. Local safety checks may reject startup; its value was not displayed." }
            }
            Write-Info "Repository: $Root"
            Write-Info '設定値や資格情報は表示・保存しません。'
        }
        'setup' { Test-NodeVersion; Invoke-Npm @('ci', '--ignore-scripts'); Write-Info '依存関係をセットアップしました。' }
        'start' {
            Start-LocalProcess 'api' @('run', 'dev:api')
            try { Start-LocalProcess 'web' @('run', 'dev:web') } catch { Stop-LocalProcess 'api'; throw }
            Write-Info 'Web: http://127.0.0.1:5173  API: http://127.0.0.1:8787'
        }
        'stop' { Stop-LocalProcess 'web'; Stop-LocalProcess 'api' }
        'emulators-start' {
            $java = Get-Command java.exe -ErrorAction SilentlyContinue
            if (-not $java) { throw 'Java 21 が必要です。https://adoptium.net/ から導入してください。' }
            Start-LocalProcess 'emulators' @('run', 'emulators')
            Write-Info 'Auth Emulator: 127.0.0.1:9099  Firestore Emulator: 127.0.0.1:8180'
        }
        'emulators-stop' { Stop-LocalProcess 'emulators' }
        'test' {
            Invoke-Npm @('run', 'lint')
            Invoke-Npm @('run', 'typecheck')
            Invoke-Npm @('test')
            Invoke-Npm @('run', 'build')
            Invoke-Npm @('run', 'test:emulator:auth')
        }
        'emulator-test' { Invoke-Npm @('run', 'test:emulator') }
        'auth-test' { Invoke-Npm @('run', 'test:emulator:auth') }
        'seed' { Invoke-Npm @('run', 'emulator:seed') }
        'reset' { Invoke-Npm @('run', 'emulator:reset') }
        'health' {
            $response = Invoke-WebRequest -Uri 'http://127.0.0.1:5173/api/health' -UseBasicParsing -TimeoutSec 5
            if ($response.StatusCode -ne 200) { throw "Health check returned $($response.StatusCode)." }
            Write-Info 'Web と開発 API のヘルスチェックに成功しました。'
        }
        'extension' {
            $chrome = Get-Command chrome.exe -ErrorAction SilentlyContinue
            if (-not $chrome) { throw 'chrome.exe が PATH にありません。Chrome から chrome://extensions を開いてください。' }
            Start-Process -FilePath $chrome.Source -ArgumentList 'chrome://extensions'
            Start-Process -FilePath explorer.exe -ArgumentList ('"' + (Join-Path $Root 'prototypes\w01-p\extension') + '"')
            Write-Info 'Chrome の拡張機能画面と展開フォルダーを開きました。Load unpacked を選びます。'
        }
    }
} catch { Write-Error $_; exit 1 }
