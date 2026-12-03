# Exercise startup failures without launching any real processes.
$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [Management.Automation.Language.Parser]::ParseFile(
    (Join-Path $PSScriptRoot 'dev.ps1'), [ref] $tokens, [ref] $errors
)
if ($errors) { throw ($errors -join "`n") }
foreach ($definition in $ast.FindAll({
    param($item)
    $item -is [Management.Automation.Language.FunctionDefinitionAst] -and
        $item.Name -in @('Start-LocalProcess', 'Get-StatePath', 'Test-ProcessIdentity')
}, $false)) {
    . ([scriptblock]::Create($definition.Extent.Text))
}

$Root = [IO.Path]::GetTempPath()
$StateDir = Join-Path $Root ("kpn-rollback-" + [guid]::NewGuid())
$Node = 'mock-node'
$NpmCli = Join-Path $StateDir 'npm-cli.js'
$started = Get-Date
$process = [pscustomobject]@{ Id = 111; Handle = [IntPtr] 1; HasExited = $false; StartTime = $started }
$process | Add-Member ScriptMethod Dispose { $script:disposed = $true }
function Test-NodeVersion {}
function Start-Process { return $process }
function Get-CimInstance {
    if ($failure -eq 'CIM') { throw 'CIM injected failure' }
    return [pscustomobject]@{ CommandLine = 'synthetic command'; CreationDate = $started }
}
function Stop-VerifiedTree($Target) {
    if (-not [object]::ReferenceEquals($Target, $process)) { throw 'Wrong rollback process' }
    $script:rolledBack = $true
}

try {
    $null = New-Item -ItemType Directory -Path $StateDir
    $null = New-Item -ItemType File -Path $NpmCli
    foreach ($failure in @('CIM', 'State')) {
        $script:rolledBack = $false
        $script:disposed = $false
        $statePath = Get-StatePath 'api'
        # Force the atomic rename to fail after the temporary file has been written.
        if ($failure -eq 'State') {
            function Set-Content {
                param($Encoding, $LiteralPath, [Parameter(ValueFromPipeline)] $Value)
                process {
                    Microsoft.PowerShell.Management\Set-Content -Encoding $Encoding -LiteralPath $LiteralPath -Value $Value
                    $null = New-Item -ItemType Directory -Path $statePath
                }
            }
        }
        $caught = $false
        try { Start-LocalProcess 'api' @('run', 'dev:api') }
        catch {
            $caught = if ($failure -eq 'CIM') { $_.Exception.Message -eq 'CIM injected failure' }
                      else { $_.Exception.InnerException -is [IO.IOException] }
        }
        if (-not ($caught -and $rolledBack -and $disposed)) { throw "$failure rollback assertion failed" }
        if (Get-ChildItem -Path $StateDir -Filter '*.tmp') { throw 'Temporary state was left behind' }
        if ($failure -eq 'State' -and -not (Test-Path -LiteralPath $statePath -PathType Container)) {
            throw 'Rollback removed state it did not save'
        }
    }
} finally {
    Remove-Item -LiteralPath $StateDir -Recurse -Force
}
Write-Host 'Startup rollback tests passed.'
