# Build the portable ZIP and a GUI extractor from the very same payload.
param([string]$OutputDirectory = (Join-Path $PSScriptRoot '../dist'))
$ErrorActionPreference = 'Stop'
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + [IO.Path]::PathSeparator + $env:PSModulePath
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -Force
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -Force
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
& (Join-Path $PSScriptRoot 'package-source.ps1') -CheckOnly
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Encoding UTF8 -Raw | ConvertFrom-Json).version
$releaseTag = 'v' + ($version -replace '^(\d+\.\d+)\.0$', '$1')
$files = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'source-files.json') -Encoding UTF8 -Raw | ConvertFrom-Json
$dest = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)).FullName
if ((Get-Item -LiteralPath $dest).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Output directory cannot be a link.' }
$base = "CodeInBed-$releaseTag"
$zipName = "$base-windows.zip"
$exeName = "$base-setup.exe"
foreach ($file in @($zipName,$exeName)) {
    foreach ($suffix in @('', '.sha256')) {
        if (Test-Path -LiteralPath (Join-Path $dest ($file + $suffix))) { throw "Already exists: $file$suffix. Choose another output directory." }
    }
}
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Install .NET Framework 4.8 to build Windows packages.' }
$workName = 'codeinbed-build-' + [guid]::NewGuid().ToString('N')
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$work = Join-Path $temp $workName
$null = New-Item -ItemType Directory -Path $work
$ico = Join-Path $root 'bedside.ico'
$helperSource = Join-Path $PSScriptRoot 'DesktopShortcut.cs'
$helper = Join-Path $work 'DesktopShortcut.exe'
$launcher = Join-Path $work 'CodeInBed.exe'
$launchSource = Join-Path $PSScriptRoot 'Launcher.cs'
$metadata = Join-Path $work 'Product.cs'
$manifest = Join-Path $work 'Files.txt'
$payload = Join-Path $work $zipName
$installer = Join-Path $work $exeName
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
try {
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
    $license = Join-Path (Split-Path -Parent $node) 'LICENSE'
    $signature = Get-AuthenticodeSignature -LiteralPath $node
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )O=OpenJS Foundation(,|$)') {
        throw 'Use a signed Windows x64 Node.js release from the OpenJS Foundation.'
    }
    if ((& $node -p "process.platform==='win32'&&process.arch==='x64'&&Number(process.versions.node.split('.')[0])>=22") -ne 'true') {
        throw 'Use Windows x64 Node.js 22 or newer to create the release.'
    }
    if (!(Test-Path -LiteralPath $license -PathType Leaf) -or !(Select-String -LiteralPath $license -SimpleMatch 'Copyright Node.js contributors' -Quiet)) {
        throw 'The matching Node.js LICENSE must be next to node.exe.'
    }
    $metadataText = @"
using System.Reflection;
[assembly: AssemblyTitle("CodeInBed")]
[assembly: AssemblyProduct("CodeInBed")]
[assembly: AssemblyDescription("CodeInBed Windows launcher")]
[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]
[assembly: AssemblyInformationalVersion("$releaseTag")]
"@
    [IO.File]::WriteAllText($metadata, $metadataText)
    # Install only lockfile dependencies into a new, empty directory. Never
    # package the developer's node_modules, runtime state or working tree.
    foreach ($name in @('package.json','package-lock.json')) { Copy-Item -LiteralPath (Join-Path $root $name) -Destination $work }
    Push-Location -LiteralPath $work
    try {
        & npm.cmd ci --ignore-scripts --omit=dev --no-audit --no-fund --no-bin-links --prefer-offline
        if ($LASTEXITCODE -ne 0) { throw 'Cannot install the locked runtime dependencies.' }
        & node.exe -e "require('qrcode')"
        if ($LASTEXITCODE -ne 0) { throw 'Missing QR runtime.' }
    } finally { Pop-Location }
    & $compiler /nologo /codepage:65001 /target:exe /optimize+ "/win32icon:$ico" "/out:$helper" $helperSource $metadata
    if ($LASTEXITCODE -ne 0) { throw 'Cannot compile the shortcut helper.' }
    & $compiler /nologo /codepage:65001 /target:winexe /optimize+ /main:CodeInBed.Launcher /r:System.Windows.Forms.dll "/win32icon:$ico" "/out:$launcher" $helperSource $launchSource $metadata
    if ($LASTEXITCODE -ne 0) { throw 'Cannot compile the installed launcher.' }
    $sources = [ordered]@{}
    foreach ($name in $files) {
        if ($name -match '^public/' -or $name -match '^[^/]+\.(cmd|mjs|ico|md)$' -or
            $name -in @('LICENSE','package.json','package-lock.json','network-port.ps1','desktop-guide.ps1','scripts/shortcut.cmd','scripts/desktop-shortcut.ps1','scripts/DesktopShortcut.cs')) {
            $sources[$name] = Join-Path $root $name
        }
    }
    $sources['scripts/DesktopShortcut.exe'] = $helper
    $sources['CodeInBed.exe'] = $launcher
    $sources['bin/node.exe'] = $node
    $sources['bin/LICENSE'] = $license
    $deps = Join-Path $work 'node_modules'
    foreach ($item in Get-ChildItem -LiteralPath $deps -Recurse -Force) {
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Dependency cannot be a link.' }
        if ($item.PSIsContainer) { continue }
        $relative = $item.FullName.Substring($work.Length + 1).Replace('\','/')
        if ($relative -eq 'node_modules/.package-lock.json') { continue }
        # Some npm tarballs ship upstream CI configuration, tests and entire
        # coverage reports. Keep runtime code, manifests, notices and licenses.
        if ($relative -match '/(coverage|\.nyc_output|\.cache|\.github|test|tests|test-results|playwright-report|__pycache__)/' -or
            $relative -match '/\.(travis\.yml|eslintignore|eslintrc\.json|prettierignore|jshintrc|npmignore)$' -or
            $relative -match '\.(map|pyc|tmp|bak|har|trace|pdb|tsbuildinfo)$') { continue }
        if ($relative -match '(^|/)(\.git|\.runtime|\.scratch|\.npmrc|\.env[^/]*|auth\.json|pair\.txt|phone\.png|device\.sha256)(/|$)|\.(log|key|pfx|pem|lnk)$') {
            throw "Unexpected dependency file: $relative"
        }
        $sources[$relative] = $item.FullName
    }
    $records = foreach ($name in $sources.Keys) {
        $sha = (Get-FileHash -LiteralPath $sources[$name] -Algorithm SHA256).Hash
        "$sha  $name"
    }
    [IO.File]::WriteAllLines($manifest,[string[]]$records,[Text.UTF8Encoding]::new($false))
    $zip = [IO.Compression.ZipFile]::Open($payload,'Create',[Text.Encoding]::UTF8)
    try {
        foreach ($name in $sources.Keys) {
            $entry = $zip.CreateEntry("CodeInBed/$name",[IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = [DateTimeOffset]::new(2000,1,1,0,0,0,[TimeSpan]::Zero)
            $inputStream = [IO.File]::OpenRead($sources[$name])
            try {
                $outputStream = $entry.Open()
                try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
            } finally { $inputStream.Dispose() }
        }
    } finally { $zip.Dispose() }
    $zip = [IO.Compression.ZipFile]::OpenRead($payload)
    try {
        if ($zip.Entries.Count -ne $sources.Count) { throw 'Incomplete portable ZIP.' }
        foreach ($name in $sources.Keys) {
            $entry = $zip.GetEntry("CodeInBed/$name")
            if ($null -eq $entry -or $entry.Length -ne (Get-Item -LiteralPath $sources[$name]).Length) { throw "Invalid ZIP entry: $name" }
        }
    } finally { $zip.Dispose() }
    & $compiler /nologo /codepage:65001 /target:winexe /optimize+ /main:CodeInBed.Installer /r:System.IO.Compression.dll /r:System.Windows.Forms.dll "/resource:$payload,CodeInBed.Payload" "/resource:$manifest,CodeInBed.Files" "/win32icon:$ico" "/out:$installer" $helperSource $launchSource $metadata (Join-Path $PSScriptRoot 'Installer.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Cannot compile the installer.' }
    foreach ($name in @($zipName,$exeName)) {
        $file = Join-Path $dest $name
        [IO.File]::Copy((Join-Path $work $name),$file,$false)
        $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
        [IO.File]::WriteAllText("$file.sha256", "$hash  $name" + [char]10, [Text.Encoding]::ASCII)
        Write-Host "$name  $hash"
    }
} finally {
    $folder = Get-Item -LiteralPath $work
    if ($folder.Parent.FullName -eq $temp -and $folder.Name -ceq $workName -and $folder.FullName -eq $work -and
        -not ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
        @(Get-ChildItem -LiteralPath $work -Recurse -Force -Attributes ReparsePoint).Count -eq 0) {
        Remove-Item -LiteralPath $folder.FullName -Recurse -Force
    }
}
