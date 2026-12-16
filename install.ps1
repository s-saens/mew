# Install the native Mew CLI in the current Windows user's profile.
param(
    [string]$Version = $env:MEW_INSTALL_VERSION,
    [switch]$InstallOnly,
    [switch]$NoModifyPath
)

function Get-MewInstallItem($Path, [switch]$Directory) {
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if ($null -eq $item) { return }
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.PSIsContainer -ne $Directory.IsPresent) {
        throw "Preserving an unexpected installation item: $Path"
    }
    return $item
}

function Get-MewReleaseVersion {
    $latest = $null
    for ($page = 1; ; $page++) {
        $url = "https://api.github.com/repos/s-saens/mew/releases?per_page=100&page=$page"
        $releases = Invoke-RestMethod -UseBasicParsing -Uri $url -UserAgent 'mew-powershell-installer' -TimeoutSec 30
        foreach ($release in $releases) {
            if ($release.draft -or $release.prerelease -or $release.tag_name -cnotmatch '^v((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))$') { continue }
            $version = $Matches[1]
            $assets = @($release.assets | Where-Object { $_.state -ceq 'uploaded' } | ForEach-Object { $_.name })
            if ('install.ps1', 'SHA256SUMS', 'mew-cli-standalone.tar.gz', 'mew-runtime-win32-x64.tar.gz' |
                Where-Object { $_ -cnotin $assets }) { continue }
            if (!$latest -or [version]$version -gt [version]$latest) { $latest = $version }
        }
        if ($releases.Count -lt 100) { break }
    }
    if (!$latest) { throw 'No published Mew release includes the native Windows PowerShell installer.' }
    return $latest
}

function Get-MewChecksum($Manifest, $Name) {
    $pattern = '^([0-9A-Fa-f]{64})\s+\*?' + [regex]::Escape($Name) + '$'
    $matchesFound = @(Get-Content -LiteralPath $Manifest | Select-String -CaseSensitive -Pattern $pattern)
    if ($matchesFound.Count -ne 1) { throw "Expected exactly one release checksum for $Name." }
    return $matchesFound[0].Matches[0].Groups[1].Value.ToLowerInvariant()
}

function Assert-MewHash($Path, $Expected) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ine $Expected) {
        throw "SHA-256 verification failed: $([IO.Path]::GetFileName($Path))."
    }
}

function Expand-MewCli($Tar, $Archive, $Destination) {
    $details = & $Tar -tvzf $Archive
    if ($LASTEXITCODE -ne 0 -or !$details -or ($details -match '^[^d-]')) {
        throw 'The CLI archive contains links or unsupported entries.'
    }
    $entries = & $Tar -tzf $Archive
    if ($LASTEXITCODE -ne 0 -or !$entries) { throw 'The CLI archive could not be listed.' }
    $seen = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in $entries) {
        $name = $entry.TrimEnd('/')
        if ($name -cnotmatch '^(?:package\.json|LICENSE|(?:bin|src|node_modules)(?:/[A-Za-z0-9_@.\-]+)*)$' -or !$seen.Add($name)) {
            throw "Unexpected CLI archive entry: $entry"
        }
        foreach ($component in $name.Split('/')) {
            if ($component.EndsWith('.') -or $component -match '^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)') {
                throw "Invalid Windows path in CLI archive: $entry"
            }
        }
    }
    [void][IO.Directory]::CreateDirectory($Destination)
    & $Tar -xzf $Archive -C $Destination
    if ($LASTEXITCODE -ne 0) { throw 'The CLI archive could not be unpacked.' }
}

function Assert-MewCli($Directory, $Version, $Checksum) {
    [void](Get-MewInstallItem (Join-Path $Directory 'bin') -Directory)
    foreach ($relative in 'package.json', 'bin/mew.mjs', '.mew-archive-sha256', '.mew-install-channel') {
        if (!(Get-MewInstallItem (Join-Path $Directory $relative))) { throw "Missing CLI installation file: $relative" }
    }
    $package = Get-Content -LiteralPath (Join-Path $Directory 'package.json') -Raw | ConvertFrom-Json
    if ($package.name -cne 'mew-ide' -or $package.version -cne $Version -or
        [IO.File]::ReadAllText((Join-Path $Directory '.mew-archive-sha256')).Trim() -cne $Checksum -or
        [IO.File]::ReadAllText((Join-Path $Directory '.mew-install-channel')).Trim() -cne 'powershell') {
        throw "The CLI installation does not match Mew $Version. Existing files were preserved."
    }
}

function Install-MewWindows($Version) {
    if (!$Version) { $Version = Get-MewReleaseVersion }
    if ($Version -cmatch '^v((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))$') { $Version = $Matches[1] }
    if ($Version -cnotmatch '^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$') { throw 'Specify a stable Mew version such as 0.1.6.' }
    $nodeVersion = '24.21.0'
    $nodeHash = 'ba4e6d110e8c1592a1ecd390f6b05f3da124b13871a5be62b341a07a853c6c32'
    $archiveName = 'mew-cli-standalone.tar.gz'
    $base = "https://github.com/s-saens/mew/releases/download/v$Version"
    $root = Join-Path $env:LOCALAPPDATA 'mew-bootstrap'
    $tar = Join-Path $env:SystemRoot 'System32/tar.exe'
    if (![IO.File]::Exists($tar)) { throw 'Windows tar.exe is required.' }
    [void](Get-MewInstallItem $root -Directory)
    [void][IO.Directory]::CreateDirectory($root)
    $lockPath = Join-Path $root '.install-lock'
    [void](Get-MewInstallItem $lockPath)
    try { $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
    catch [IO.IOException] { throw "Could not lock $root. Close other Mew installers and retry." }
    $temporary = $null
    try {
        $marker = Join-Path $root '.mew-bootstrap'
        if (Get-MewInstallItem $marker) {
            if ([IO.File]::ReadAllText($marker).Trim() -cne 'mew-powershell-v1') { throw "Preserving an unrelated installation at $root." }
        } else {
            if (Get-ChildItem -LiteralPath $root -Force | Where-Object { $_.Name -cne '.install-lock' }) { throw "Preserving an unrelated directory at $root." }
            [IO.File]::WriteAllText($marker, "mew-powershell-v1`r`n")
        }
        $wrapper = Join-Path $root 'mew-ide.cmd'
        if ((Get-MewInstallItem $wrapper) -and @(Get-Content -LiteralPath $wrapper -TotalCount 2)[1] -cne '@rem Mew PowerShell bootstrap launcher') {
            throw "Preserving an unrelated launcher at $wrapper."
        }
        $temporary = Join-Path $root ('.download-' + [guid]::NewGuid().ToString('N'))
        [void][IO.Directory]::CreateDirectory($temporary)
        $manifest = Join-Path $temporary 'SHA256SUMS'
        Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS" -OutFile $manifest -TimeoutSec 30
        $cliHash = Get-MewChecksum $manifest $archiveName
        [void](Get-MewChecksum $manifest 'install.ps1')
        [void](Get-MewChecksum $manifest 'mew-runtime-win32-x64.tar.gz')
        $nodeRoot = Join-Path $root 'node'
        $cliRoot = Join-Path $root 'cli'
        foreach ($directory in $nodeRoot, $cliRoot) {
            [void](Get-MewInstallItem $directory -Directory)
            [void][IO.Directory]::CreateDirectory($directory)
        }
        $node = Join-Path $nodeRoot "node-v$nodeVersion-x64.exe"
        if (!(Get-MewInstallItem $node)) {
            $download = Join-Path $temporary 'node.exe'
            Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$nodeVersion/win-x64/node.exe" -OutFile $download -TimeoutSec 300
            Assert-MewHash $download $nodeHash
            [IO.File]::Move($download, $node)
        }
        Assert-MewHash $node $nodeHash
        $cli = Join-Path $cliRoot $Version
        if (!(Get-MewInstallItem $cli -Directory)) {
            $archive = Join-Path $temporary $archiveName
            Invoke-WebRequest -UseBasicParsing -Uri "$base/$archiveName" -OutFile $archive -TimeoutSec 300
            Assert-MewHash $archive $cliHash
            $staged = Join-Path $temporary 'cli'
            Expand-MewCli $tar $archive $staged
            [IO.File]::WriteAllText((Join-Path $staged '.mew-archive-sha256'), $cliHash)
            [IO.File]::WriteAllText((Join-Path $staged '.mew-install-channel'), 'powershell')
            Assert-MewCli $staged $Version $cliHash
            [IO.Directory]::Move($staged, $cli)
        }
        Assert-MewCli $cli $Version $cliHash
        $command = Join-Path $temporary 'mew-ide.cmd'
        $lines = @(
            '@echo off'
            '@rem Mew PowerShell bootstrap launcher'
            'setlocal DisableDelayedExpansion'
            ('"%~dp0node\node-v{0}-x64.exe" "%~dp0cli\{1}\bin\mew.mjs" --native-windows %*' -f $nodeVersion, $Version)
        )
        [IO.File]::WriteAllLines($command, $lines, [Text.Encoding]::ASCII)
        if ([IO.File]::Exists($wrapper)) { [IO.File]::Replace($command, $wrapper, (Join-Path $temporary 'previous.cmd')) }
        else { [IO.File]::Move($command, $wrapper) }
        $aliasWrapper = Join-Path $root 'mew.cmd'
        $writeAlias = $true
        $existingAlias = Get-Item -LiteralPath $aliasWrapper -Force -ErrorAction SilentlyContinue
        if ($null -ne $existingAlias) {
            if (($existingAlias.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $existingAlias.PSIsContainer -or
                @(Get-Content -LiteralPath $aliasWrapper -TotalCount 2)[1] -cne '@rem Mew PowerShell bootstrap launcher') {
                $writeAlias = $false
                Write-Warning "Preserving an unrelated launcher at $aliasWrapper; use mew-ide.cmd instead."
            }
        }
        $writtenAlias = $null
        if ($writeAlias) {
            $aliasCommand = Join-Path $temporary 'mew.cmd'
            [IO.File]::WriteAllLines($aliasCommand, $lines, [Text.Encoding]::ASCII)
            if ([IO.File]::Exists($aliasWrapper)) { [IO.File]::Replace($aliasCommand, $aliasWrapper, (Join-Path $temporary 'previous-alias.cmd')) }
            else { [IO.File]::Move($aliasCommand, $aliasWrapper) }
            $writtenAlias = $aliasWrapper
        }
        return @{ Node = $node; Entry = (Join-Path $cli 'bin/mew.mjs'); Wrapper = $wrapper; AliasWrapper = $writtenAlias }
    } finally {
        $lock.Dispose()
        if ($temporary) { Remove-Item -LiteralPath $temporary -Recurse -Force }
    }
}

function Merge-MewPath([string]$CurrentPath, [string]$Directory) {
    $normalized = [Environment]::ExpandEnvironmentVariables($Directory).Trim().TrimEnd('\', '/')
    $entries = New-Object 'System.Collections.Generic.List[string]'
    $found = $false
    if ($CurrentPath) {
        foreach ($part in ($CurrentPath -split ';')) {
            $trimmed = $part.Trim()
            if (!$trimmed) { continue }
            $entries.Add($trimmed)
            $candidate = [Environment]::ExpandEnvironmentVariables($trimmed).TrimEnd('\', '/')
            if ($candidate -ieq $normalized) { $found = $true }
        }
    }
    if (!$found) { $entries.Add($Directory) }
    return @{ Path = ($entries -join ';'); Changed = (-not $found) }
}

function Register-MewUserPath([string]$Directory) {
    try {
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        $merged = Merge-MewPath $userPath $Directory
        if ($merged.Changed) {
            [Environment]::SetEnvironmentVariable('Path', $merged.Path, 'User')
        }
        $processMerged = Merge-MewPath $env:Path $Directory
        if ($processMerged.Changed) {
            $env:Path = $processMerged.Path
        }
        return $merged.Changed
    } catch {
        Write-Warning "Could not add $Directory to User Path: $($_.Exception.Message)"
        return $false
    }
}

function Get-MewOSArchitecture {
    $arch = $null
    try {
        $type = [Type]::GetType('System.Runtime.InteropServices.RuntimeInformation, mscorlib', $false)
        if ($null -eq $type) {
            $type = [Type]::GetType('System.Runtime.InteropServices.RuntimeInformation, System.Runtime.InteropServices.RuntimeInformation', $false)
        }
        if ($null -ne $type) {
            $property = $type.GetProperty('OSArchitecture')
            if ($null -ne $property) {
                $arch = [string]$property.GetValue($null, $null)
            }
        }
    } catch { }
    if (!$arch) {
        $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    }
    return $arch
}

function Assert-MewWindowsHost(
    [string]$Architecture = (Get-MewOSArchitecture),
    [bool]$Is64BitProcess = [Environment]::Is64BitProcess,
    [version]$OSVersion = [Environment]::OSVersion.Version
) {
    if ($Architecture -notin @('X64', 'AMD64') -or !$Is64BitProcess -or $OSVersion -lt [version]'10.0.17763') {
        throw 'Run the Mew installer from 64-bit PowerShell on Windows x64 (Windows 10 version 1809 or later).'
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    & {
        $ErrorActionPreference = 'Stop'
        $ProgressPreference = 'SilentlyContinue'
        Assert-MewWindowsHost
        $previousTls = [Net.ServicePointManager]::SecurityProtocol
        try {
            [Net.ServicePointManager]::SecurityProtocol = $previousTls -bor [Net.SecurityProtocolType]::Tls12
            $installation = Install-MewWindows $Version
        } finally { [Net.ServicePointManager]::SecurityProtocol = $previousTls }
        $skipPath = $NoModifyPath -or ($env:MEW_NO_MODIFY_PATH -and $env:MEW_NO_MODIFY_PATH -notin @('0', 'false'))
        $pathUpdated = $false
        if (!$skipPath) {
            $pathUpdated = Register-MewUserPath (Split-Path -LiteralPath $installation.Wrapper -Parent)
        }
        $launchers = if ($installation.AliasWrapper) { "$($installation.AliasWrapper), $($installation.Wrapper)" } else { $installation.Wrapper }
        Write-Host ("Mew launchers: $launchers")
        if ($pathUpdated) {
            Write-Host 'Added Mew to your Windows User Path. Run: mew start | mew status | mew stop (or mew-ide ...)'
        }
        if (!$InstallOnly) { & $installation.Node $installation.Entry --native-windows start }
        if (!$InstallOnly -and $LASTEXITCODE -notin 0, 130, 143) { throw "Mew exited with code $LASTEXITCODE." }
    }
}
