$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '../../../install.ps1')

function Assert-Equal($Actual, $Expected) {
    if ($Actual -cne $Expected) { throw "Expected '$Expected' but got '$Actual'." }
}

function Assert-Rejected([scriptblock]$Action, [string]$Message) {
    try { & $Action } catch {
        if ($_.Exception.Message -like "*$Message*") { return }
        throw
    }
    throw "Expected failure: $Message"
}

$assets = @(('install.ps1', 'SHA256SUMS', 'mew-cli-standalone.tar.gz', 'mew-runtime-win32-x64.tar.gz') | ForEach-Object {
    [pscustomobject]@{ name = $_; state = 'uploaded' }
})
function Invoke-RestMethod {
    param([switch]$UseBasicParsing, $Uri, $UserAgent, $TimeoutSec)
    return ,@(
        [pscustomobject]@{ tag_name = 'v0.1.5'; assets = $assets[1..3] }
        [pscustomobject]@{ tag_name = 'v0.1.7'; prerelease = $true; assets = $assets }
        [pscustomobject]@{ tag_name = 'mew-windows-v0.1.9'; assets = $assets }
        [pscustomobject]@{ tag_name = 'mew-cli-v0.1.8'; assets = $assets }
        [pscustomobject]@{ tag_name = 'v0.1.6'; assets = $assets }
    )
}
Assert-Equal (Get-MewReleaseVersion) '0.1.6'
# Windows PowerShell 5.1 rejects Split-Path -LiteralPath combined with -Parent/-Leaf.
Assert-Equal ([IO.File]::ReadAllText((Join-Path $PSScriptRoot '../../../install.ps1')) -match 'Split-Path\s+-LiteralPath') $false

$previousAppData = $env:LOCALAPPDATA
$temp = Join-Path ([IO.Path]::GetTempPath()) ('mew-ps-test-' + [guid]::NewGuid().ToString('N'))
try {
    $env:LOCALAPPDATA = Join-Path $temp 'Local AppData'
    $source = Join-Path $temp 'package'
    [void][IO.Directory]::CreateDirectory((Join-Path $source 'bin'))
    [IO.File]::WriteAllText((Join-Path $source 'package.json'), '{"name":"mew-ide","version":"0.1.6"}')
    [IO.File]::WriteAllText((Join-Path $source 'bin/mew.mjs'), 'throw new Error("The fixture must not be executed")')
    $fixture = Join-Path $temp 'fixture.tar.gz'
    $tar = Join-Path $env:SystemRoot 'System32/tar.exe'
    & $tar -czf $fixture -C $source package.json bin
    if ($LASTEXITCODE) { throw 'Could not generate the Windows CLI fixture.' }
    $fixtureHash = (Get-FileHash -LiteralPath $fixture -Algorithm SHA256).Hash.ToLowerInvariant()
    $manifest = Join-Path $temp 'manifest'
    $standaloneSum = "$fixtureHash  mew-cli-standalone.tar.gz"
    [IO.File]::WriteAllLines($manifest, @($standaloneSum, "$fixtureHash  install.ps1", "$fixtureHash  mew-runtime-win32-x64.tar.gz"))
    Assert-Equal (Get-MewChecksum $manifest 'mew-cli-standalone.tar.gz') $fixtureHash
    Assert-Rejected { Get-MewChecksum $manifest 'missing.tar.gz' } 'exactly one'
    $duplicate = Join-Path $temp 'duplicate'
    [IO.File]::WriteAllLines($duplicate, @($standaloneSum, $standaloneSum))
    Assert-Rejected { Get-MewChecksum $duplicate 'mew-cli-standalone.tar.gz' } 'exactly one'

    [IO.File]::WriteAllText((Join-Path $source 'unrelated.txt'), 'outside the CLI package whitelist')
    $unexpectedArchive = Join-Path $temp 'unexpected.tar.gz'
    & $tar -czf $unexpectedArchive -C $source unrelated.txt
    Assert-Rejected { Expand-MewCli $tar $unexpectedArchive (Join-Path $temp 'rejected') } 'Unexpected CLI archive entry'

    $downloads = New-Object 'System.Collections.Generic.List[string]'
    function Invoke-WebRequest {
        param([switch]$UseBasicParsing, $Uri, $OutFile, $TimeoutSec)
        $downloads.Add($Uri)
        switch -Wildcard ($Uri) {
            'https://github.com/s-saens/mew/releases/download/v0.1.*/SHA256SUMS' { [IO.File]::Copy($script:manifest, $OutFile) }
            'https://github.com/s-saens/mew/releases/download/v0.1.6/mew-cli-standalone.tar.gz' { [IO.File]::Copy($script:fixture, $OutFile) }
            'https://github.com/s-saens/mew/releases/download/v0.1.8/mew-cli-standalone.tar.gz' { [IO.File]::WriteAllText($OutFile, 'incomplete') }
            'https://nodejs.org/dist/v24.21.0/win-x64/node.exe' { [IO.File]::WriteAllText($OutFile, 'node-fixture') }
            default { throw "Unexpected fixture request: $Uri" }
        }
    }
    $verifyHash = ${function:Assert-MewHash}
    function Assert-MewHash($Path, $Expected) {
        if ([IO.Path]::GetExtension($Path) -ceq '.exe') {
            Assert-Equal $Expected 'ba4e6d110e8c1592a1ecd390f6b05f3da124b13871a5be62b341a07a853c6c32'
            Assert-Equal ([IO.File]::ReadAllText($Path)) 'node-fixture'
        } else { & $verifyHash $Path $Expected }
    }

    $saved = Join-Path $env:LOCALAPPDATA 'mew/data'
    [void][IO.Directory]::CreateDirectory($saved)
    $account = Join-Path $saved 'existing.json'
    [IO.File]::WriteAllText($account, 'keep')
    $installation = Install-MewWindows
    Assert-Equal $downloads.Count 3
    Assert-Equal (Get-Content -LiteralPath $installation.Wrapper)[3] '"%~dp0node\node-v24.21.0-x64.exe" "%~dp0cli\0.1.6\bin\mew.mjs" --native-windows %*'
    Assert-Equal ([IO.File]::ReadAllText($installation.AliasWrapper)) ([IO.File]::ReadAllText($installation.Wrapper))
    Assert-Equal ([IO.File]::ReadAllText((Join-Path (Split-Path $installation.Entry -Parent) '../.mew-install-channel'))) 'powershell'

    # An identical retry reuses the private binaries and only refreshes the manifest.
    Assert-Equal (Install-MewWindows 'v0.1.6').Entry $installation.Entry
    Assert-Equal $downloads.Count 4
    Assert-Equal ([IO.File]::ReadAllText($account)) 'keep'
    $originalWrapper = [IO.File]::ReadAllText($installation.Wrapper)
    Assert-Rejected { Install-MewWindows '0.1.8' } 'SHA-256 verification failed'
    Assert-Equal ([IO.File]::ReadAllText($installation.Wrapper)) $originalWrapper
    Assert-Equal (Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'mew-bootstrap/cli/0.1.8')) $false
    Assert-Equal @(Get-ChildItem -LiteralPath (Split-Path $installation.Wrapper -Parent) -Filter '.download-*' -Force).Count 0

    # Unrelated mew.cmd is preserved while mew-ide.cmd continues to work.
    $aliasPath = $installation.AliasWrapper
    [IO.File]::WriteAllText($aliasPath, 'unrelated-alias')
    $preservedResult = Install-MewWindows '0.1.6'
    Assert-Equal $preservedResult.AliasWrapper $null
    Assert-Equal ([IO.File]::ReadAllText($aliasPath)) 'unrelated-alias'

    # Merge-MewPath appends once and deduplicates case-insensitively and across trailing slashes.
    $dir = 'C:\Users\Alice\AppData\Local\mew-bootstrap'
    $firstMerge = Merge-MewPath 'C:\Windows\System32' $dir
    Assert-Equal $firstMerge.Changed $true
    Assert-Equal $firstMerge.Path "C:\Windows\System32;$dir"
    $secondMerge = Merge-MewPath "C:\Windows\System32;c:\users\alice\appdata\local\mew-bootstrap\" $dir
    Assert-Equal $secondMerge.Changed $false
    Assert-Equal (Merge-MewPath '' $dir).Path $dir

    # Host check works even when PSReadLine is loaded and rejects unsupported hosts.
    $psReadLine = Get-Module -ListAvailable PSReadLine | Select-Object -First 1
    if ($psReadLine) { Import-Module PSReadLine -ErrorAction SilentlyContinue }
    Assert-Equal (Get-MewOSArchitecture) 'X64'
    Assert-MewWindowsHost
    Assert-MewWindowsHost 'AMD64' $true ([version]'10.0.17763')
    Assert-Rejected { Assert-MewWindowsHost 'Arm64' $true ([version]'10.0.22631') } '64-bit PowerShell on Windows x64'
    Assert-Rejected { Assert-MewWindowsHost 'X64' $false ([version]'10.0.22631') } '64-bit PowerShell on Windows x64'
    Assert-Rejected { Assert-MewWindowsHost 'X64' $true ([version]'10.0.17762') } '64-bit PowerShell on Windows x64'

    # Scriptblock invocation exercises the non-dot-sourced entrypoint guard before network calls.
    $rawInstaller = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '../../../install.ps1'))
    Assert-Rejected { & ([scriptblock]::Create($rawInstaller)) -Version '0.1.6/../mew' -InstallOnly } 'Specify a stable Mew version'

    [IO.File]::WriteAllText($installation.Wrapper, 'unrelated')
    Assert-Rejected { Install-MewWindows '0.1.6' } 'Preserving an unrelated launcher'
    Assert-Equal ([IO.File]::ReadAllText($installation.Wrapper)) 'unrelated'
    Assert-Equal $downloads.Count 7
    Assert-Rejected { Install-MewWindows '0.1.6/../mew' } 'Specify a stable Mew version'
} finally {
    $env:LOCALAPPDATA = $previousAppData
    if ([IO.Directory]::Exists($temp)) { Remove-Item -LiteralPath $temp -Recurse -Force }
}
Write-Host 'Windows PowerShell bootstrap tests passed.'
