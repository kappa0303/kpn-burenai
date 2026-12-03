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
function Test-ProcessTreeOwner([int] $OwnerId, [int] $RootId) {
    $seen = @{}
    while ($OwnerId -gt 0 -and -not $seen.ContainsKey($OwnerId)) {
        if ($OwnerId -eq $RootId) { return $true }
        $seen[$OwnerId] = $true
        $parent = Get-CimInstance Win32_Process -Filter "ProcessId=$OwnerId" -ErrorAction SilentlyContinue
        if (-not $parent) { return $false }
        $OwnerId = [int] $parent.ParentProcessId
    }
    return $false
}
function Test-ServiceReady([string] $Name, [int] $ProcessId) {
    $ports = switch ($Name) {
        'api' { @(8787) }
        'web' { @(5173) }
        'emulators' { @(9099, 8180) }
    }
    foreach ($port in $ports) {
        $listeners = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
        if ($listeners.Count -eq 0) { return $false }
        foreach ($listener in $listeners) {
            if (-not (Test-ProcessTreeOwner $listener.OwningProcess $ProcessId)) {
                throw "Port $port is owned by another process."
            }
        }
    }
    $urls = switch ($Name) {
        'api' { @('http://127.0.0.1:8787/api/health') }
        'web' { @('http://127.0.0.1:5173/api/health') }
        'emulators' { @('http://127.0.0.1:9099/', 'http://127.0.0.1:8180/') }
    }
    foreach ($url in $urls) {
        try { $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop }
        catch {
            # Emulator roots may return 404 after the HTTP service is ready.
            if ($Name -ne 'emulators' -or -not $_.Exception.Response) { return $false }
        }
    }
    return $true
}
function Test-JavaVersion {
    $java = Get-Command java.exe -ErrorAction SilentlyContinue
    if (-not $java) { throw 'Java 21 が必要です。https://adoptium.net/ から導入してください。' }
    $versionText = (& $java.Source -version 2>&1 | Out-String)
    if ($versionText -notmatch 'version "21(?:[.+"]|$)') { throw 'Java 21 が必要です。' }
    Write-Info 'Java 21 を確認しました。'
}
# Compare the process handle's creation time to CIM's microsecond precision.
function Test-ProcessIdentity($Process, $Info) {
    if (-not $Info -or -not $Info.CreationDate -or $Process.HasExited) { return $false }
    $difference = $Process.StartTime.ToUniversalTime().Ticks - $Info.CreationDate.ToUniversalTime().Ticks
    return ($difference -ge 0 -and $difference -lt 10)
}
function Get-VerifiedProcess($Info) {
    if (-not $Info) { return }
    $candidate = $null
    try {
        $candidate = [Diagnostics.Process]::GetProcessById([int] $Info.ProcessId)
        # Keep the handle open through Kill so a recycled PID cannot redirect it.
        $null = $candidate.Handle
        if (Test-ProcessIdentity $candidate $Info) {
            $verified = $candidate
            $candidate = $null
            return $verified
        }
    } catch {
        Write-Warning "PID $($Info.ProcessId) の識別に失敗しました。停止対象から除外します。"
    } finally {
        if ($candidate) { $candidate.Dispose() }
    }
}
function Add-VerifiedDescendants($Parent, $Children, $Targets) {
    if ($Parent.HasExited) { return }
    foreach ($info in $Children[[int] $Parent.Id]) {
        if (-not $info.CreationDate -or $info.CreationDate.ToUniversalTime() -lt $Parent.StartTime.ToUniversalTime()) { continue }
        $child = Get-VerifiedProcess $info
        if (-not $child) { continue }
        if ($Parent.HasExited) { $child.Dispose(); return }
        $Targets.Add($child)
        Add-VerifiedDescendants $child $Children $Targets
    }
}
function Stop-VerifiedTree($Process) {
    $targets = [Collections.Generic.List[Diagnostics.Process]]::new()
    try {
        try {
            $children = @{}
            foreach ($info in Get-CimInstance Win32_Process) {
                $parentId = [int] $info.ParentProcessId
                if (-not $children.ContainsKey($parentId)) { $children[$parentId] = [Collections.Generic.List[object]]::new() }
                $children[$parentId].Add($info)
            }
            Add-VerifiedDescendants $Process $children $targets
        } catch {
            Write-Warning '子プロセスの確認が途中で失敗しました。識別できたプロセスだけを停止します。'
        }
        $failed = $false
        # Stop the root and then the descendants in traversal order.
        foreach ($target in @($Process) + $targets.ToArray()) {
            try {
                if (-not $target.HasExited) {
                    $target.Kill()
                    if (-not $target.WaitForExit(5000)) { throw '終了待ちがタイムアウトしました。' }
                }
            } catch {
                if (-not $target.HasExited) {
                    $failed = $true
                    Write-Warning "PID $($target.Id) を停止できませんでした。"
                }
            }
        }
        if ($failed) { throw '開発プロセスの停止が完了しませんでした。' }
    } finally {
        foreach ($target in $targets) { $target.Dispose() }
    }
}
function Start-LocalProcess([string] $Name, [string[]] $NpmArguments) {
    Test-NodeVersion
    if (-not (Test-Path $NpmCli)) { throw '先に setup を実行してください。' }
    if (-not (Test-Path $StateDir)) { New-Item -ItemType Directory -Path $StateDir | Out-Null }
    $statePath = Get-StatePath $Name
    if (Test-Path $statePath) {
        $oldState = Get-Content -Raw $statePath | ConvertFrom-Json
        $oldId = 0
        if (-not [int]::TryParse([string] $oldState.pid, [ref] $oldId) -or $oldId -le 0) {
            throw "状態ファイルの PID が無効です。.kpn-dev\$Name.json を確認してください。"
        }
        $old = Get-CimInstance Win32_Process -Filter "ProcessId=$oldId"
        if ($old) { throw "$Name の状態ファイルに有効な PID $oldId があります。stop を実行してください。" }
        Remove-Item $statePath -Force
    }
    $arguments = @('"' + $NpmCli + '"', '--prefix', '"' + $Root + '"') + $NpmArguments
    $outPath = Join-Path $StateDir "$Name.out.log"
    $errPath = Join-Path $StateDir "$Name.err.log"
    $tempPath = "$statePath.$([guid]::NewGuid()).tmp"
    $saved = $false
    $handleAcquired = $false
    $process = Start-Process -FilePath $Node -ArgumentList $arguments -WorkingDirectory $Root -PassThru -WindowStyle Hidden -RedirectStandardOutput $outPath -RedirectStandardError $errPath
    try {
        $null = $process.Handle
        $handleAcquired = $true
        $processInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)"
        if (-not $processInfo.CommandLine -or -not (Test-ProcessIdentity $process $processInfo)) {
            throw '起動プロセスの識別情報を取得できません。'
        }
        $state = [ordered]@{ pid = $process.Id; commandLine = $processInfo.CommandLine; startedUtc = $processInfo.CreationDate.ToUniversalTime().ToString('o') }
        $state | ConvertTo-Json | Set-Content -Encoding UTF8 -LiteralPath $tempPath
        [IO.File]::Move($tempPath, $statePath)
        $saved = $true
        $deadline = (Get-Date).AddSeconds(60)
        do {
            $process.Refresh()
            if ($process.HasExited) { throw "$Name exited before it was ready." }
            if (Test-ServiceReady $Name $process.Id) {
                Write-Info "$Name ready (PID $($process.Id)). Logs: .kpn-dev\$Name.*.log"
                return
            }
            Start-Sleep -Milliseconds 500
        } while ((Get-Date) -lt $deadline)
        throw "$Name readiness timed out."
    } catch {
        try {
            if (-not $handleAcquired) { throw '起動プロセスのハンドルを確認できません。' }
            Stop-VerifiedTree $process
            if ($saved) { Remove-Item -LiteralPath $statePath -Force }
        } catch {
            Write-Warning "$Name の起動失敗後の後始末が完了しませんでした。"
        }
        throw
    } finally {
        Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
        $process.Dispose()
    }
}
function Stop-LocalProcess([string] $Name) {
    $statePath = Get-StatePath $Name
    if (-not (Test-Path $statePath)) { Write-Info "$Name is not tracked as running."; return }
    $state = Get-Content -Raw $statePath | ConvertFrom-Json
    $processId = 0
    if (-not [int]::TryParse([string] $state.pid, [ref] $processId) -or $processId -le 0) {
        throw "状態ファイルの PID が無効です。.kpn-dev\$Name.json を確認してください。"
    }
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$processId"
    if ($process) {
        $sameCommand = [string]::Equals([string] $process.CommandLine, [string] $state.commandLine, [StringComparison]::Ordinal)
        $belongsToProject = ([string] $process.CommandLine).IndexOf($Root, [StringComparison]::OrdinalIgnoreCase) -ge 0
        $sameStart = $false
        if ($state.startedUtc -and $process.CreationDate) {
            $sameStart = $process.CreationDate.ToUniversalTime().ToString('o') -eq $state.startedUtc
        }
        if (-not $sameCommand -or -not $belongsToProject -or -not $sameStart) { throw "PID $($state.pid) のプロセスが起動時と一致しません。誤停止を避けるため停止しません。.kpn-dev\$Name.json を確認してください。" }
        $verified = Get-VerifiedProcess $process
        if (-not $verified) { throw "PID $processId の識別を確認できません。状態ファイルを保持します。" }
        try { Stop-VerifiedTree $verified }
        finally { $verified.Dispose() }
    }
    Remove-Item $statePath -Force
    Write-Info "$Name stopped."
}
$stateLock = $null
try {
    if ($Action -in @('start', 'stop', 'emulators-start', 'emulators-stop')) {
        $null = [IO.Directory]::CreateDirectory($StateDir)
        $stateLock = [IO.File]::Open((Join-Path $StateDir 'process.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    }
    switch ($Action) {
        'check' {
            Test-NodeVersion
            if (-not $NpmCli -or -not (Test-Path $NpmCli)) { throw 'npm.cmd が見つかりません。Node.js のインストールを修復してください。' }
            $java = Get-Command java.exe -ErrorAction SilentlyContinue
            if ($java) { Test-JavaVersion }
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
            try { Start-LocalProcess 'web' @('run', 'dev:web') } catch {
                try { Stop-LocalProcess 'api' }
                catch { Write-Warning 'web の起動失敗後に API を停止できませんでした。' }
                throw
            }
            Write-Info 'Web: http://127.0.0.1:5173  API: http://127.0.0.1:8787'
        }
        'stop' { try { Stop-LocalProcess 'web' } finally { Stop-LocalProcess 'api' } }
        'emulators-start' {
            Test-JavaVersion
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
finally { if ($stateLock) { $stateLock.Dispose() } }
