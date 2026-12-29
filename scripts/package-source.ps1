# Windows PowerShell 5.1 / PowerShell 7. No npm dependencies or running service required.
param(
    [switch]$CheckOnly,
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '../dist')
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path -Parent $PSScriptRoot
$files = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'source-files.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$sources = @{}

function Get-ReleaseSha256([IO.Stream]$Stream) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($Stream)).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Get-ReleaseFileSha256([string]$FilePath) {
    $fileStream = [IO.File]::OpenRead($FilePath)
    try { return Get-ReleaseSha256 $fileStream }
    finally { $fileStream.Dispose() }
}

# Never walk a directory to populate the archive. Reject links in every component.
foreach ($name in $files) {
    if ($name -notmatch '^[\p{L}0-9_.-]+(/[\p{L}0-9_.-]+)*$' -or
        $name -match '(^|/)(\.{1,2}|\.git|\.runtime|\.scratch|node_modules|dist)(/|$)' -or
        $sources.ContainsKey($name)) {
        throw "Invalid or duplicate release path: $name"
    }
    $path = $root
    foreach ($part in $name.Split('/')) {
        $path = Join-Path $path $part
        $item = Get-Item -LiteralPath $path -Force
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Name -cne $part) {
            throw "Release path must match exactly and contain no links: $name"
        }
    }
    if ($item.PSIsContainer) { throw "Expected a file: $name" }
    $sources[$name] = $path
}

# Source ZIPs also support rebuilding without Git. In a checkout, compare the
# complete index (including staged additions) to the reviewed list.
if (Test-Path -LiteralPath (Join-Path $root '.git')) {
    $encoding = [Console]::OutputEncoding
    try {
        [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
        $tracked = @(git -C $root -c core.quotepath=false ls-files --cached)
        if ($LASTEXITCODE -ne 0) { throw 'Cannot read the Git index.' }
    } finally {
        [Console]::OutputEncoding = $encoding
    }
    $diff = @(Compare-Object -CaseSensitive -ReferenceObject $files -DifferenceObject $tracked)
    if ($diff.Count) {
        $diff | Format-Table | Out-Host
        throw 'Git index differs from scripts/source-files.json (<= missing, => unexpected).'
    }
    git -C $root diff --quiet --no-ext-diff --
    if ($LASTEXITCODE -ne 0) { throw 'Unstaged changes found. Review the diff and stage the intended release files first.' }
}
$version = (Get-Content -LiteralPath $sources['package.json'] -Raw -Encoding UTF8 | ConvertFrom-Json).version
$releaseTag = 'v' + ($version -replace '^(\d+\.\d+)\.0$', '$1')
if ($version -notmatch '^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$') { throw 'Invalid release version.' }
Write-Host "Checked $($files.Count) release files for CodeInBed $version."
if ($CheckOnly) { return }

Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$directory = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory))
if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Output directory cannot be a link.' }
$filename = "CodeInBed-$releaseTag-source.zip"
$target = Join-Path $directory.FullName $filename
$temporary = Join-Path $directory.FullName ([IO.Path]::GetRandomFileName())
try {
    $zip = [IO.Compression.ZipFile]::Open($temporary, 'Create', [Text.Encoding]::UTF8)
    try {
        foreach ($name in $files) {
            $entry = $zip.CreateEntry("CodeInBed/$name")
            $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $inputFile = [IO.File]::OpenRead($sources[$name])
            try {
                $outputFile = $entry.Open()
                try { $inputFile.CopyTo($outputFile) }
                finally { $outputFile.Dispose() }
            } finally { $inputFile.Dispose() }
        }
    } finally { $zip.Dispose() }

    # Reopen the completed ZIP and verify both names and uncompressed bytes.
    $zip = [IO.Compression.ZipFile]::OpenRead($temporary)
    try {
        if ($zip.Entries.Count -ne $files.Count) { throw 'Unexpected archive size.' }
        for ($i = 0; $i -lt $files.Count; $i++) {
            $entry = $zip.Entries[$i]
            $name = $files[$i]
            if ($entry.FullName -cne "CodeInBed/$name") { throw "Wrong archive path: $name" }
            $stream = $entry.Open()
            try { $hash = Get-ReleaseSha256 $stream }
            finally { $stream.Dispose() }
            if ($hash -ne (Get-ReleaseFileSha256 $sources[$name])) {
                throw "Contents changed during packaging: $name"
            }
        }
    } finally { $zip.Dispose() }

    $digest = Get-ReleaseFileSha256 $temporary
    $record = "$digest  $filename"
    foreach ($existing in @($target, "$target.sha256")) {
        if ((Test-Path -LiteralPath $existing) -and
            ((Get-Item -LiteralPath $existing -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Existing release files cannot be links.'
        }
    }
    if ((Test-Path -LiteralPath "$target.sha256") -and [IO.File]::ReadAllText("$target.sha256").Trim() -cne $record) {
        throw 'Existing SHA256 file differs. Check the release directory or use -OutputDirectory.'
    }
    if (Test-Path -LiteralPath $target) {
        if ((Get-ReleaseFileSha256 $target) -ne $digest) {
            throw "A different $filename exists. Use -OutputDirectory or change the release version."
        }
    } else {
        [IO.File]::Move($temporary, $target)
    }
    if (-not (Test-Path -LiteralPath "$target.sha256")) {
        [IO.File]::WriteAllText("$target.sha256", $record + [char]10, [Text.Encoding]::ASCII)
    }
    Write-Host "$target SHA256 $digest"
} finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
}
