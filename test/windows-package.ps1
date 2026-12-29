param([string]$Directory = (Join-Path $PSScriptRoot '../dist'))
$ErrorActionPreference = 'Stop'
# npm can inherit PowerShell 7 module paths when it launches Windows PowerShell.
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + [IO.Path]::PathSeparator + $env:PSModulePath
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1') -Force
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1') -Force
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Encoding UTF8 -Raw | ConvertFrom-Json).version
$releaseTag = 'v' + ($version -replace '^(\d+\.\d+)\.0$', '$1')
$base = Join-Path (Resolve-Path -LiteralPath $Directory).Path "CodeInBed-$releaseTag"
Add-Type -AssemblyName System.Windows.Forms, System.IO.Compression, System.IO.Compression.FileSystem
foreach ($suffix in @('setup.exe','windows.zip','source.zip')) {
    $file = "$base-$suffix"
    if ((Get-FileHash -LiteralPath $file).Hash -ine ((Get-Content -LiteralPath "$file.sha256" -Raw).Split(' ')[0])) { throw "Hash mismatch $suffix" }
}
$assembly = [Reflection.Assembly]::LoadFile("$base-setup.exe")
$installer = $assembly.GetType('CodeInBed.Installer')
$launcher = $assembly.GetType('CodeInBed.Launcher')
$stream = $assembly.GetManifestResourceStream('CodeInBed.Payload')
try {
    if ((Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath "$base-windows.zip").Hash) { throw 'Embedded ZIP differs' }
} finally { $stream.Dispose() }
foreach ($suffix in @('source','windows')) {
    $zip = [IO.Compression.ZipFile]::OpenRead("$base-$suffix.zip")
    try {
        $names = $zip.Entries.FullName
        if ($names -match '(^|/)(\.runtime|\.git|\.scratch|\.codex|\.cache|coverage|test-results|playwright-report|__pycache__|auth\.json|\.env[^/]*|\.npmrc|pair\.txt|phone\.png|device\.sha256)(/|$)|\.(log|lnk|pem|pfx|har|trace|db|tmp|bak|pyc|key|pdb)$') { throw 'Unexpected files in package' }
        foreach ($name in @('LICENSE','DISCLAIMER.md','使用说明.md','THIRD_PARTY_NOTICES.md','SECURITY.md','bedside.ico')) {
            if ($names -cnotcontains "CodeInBed/$name") { throw "Missing $name" }
        }
        if ($suffix -eq 'source' -and $names -match '/node_modules/|\.exe$') { throw 'Unexpected binary dependency in source archive' }
        if ($suffix -eq 'windows' -and $names -match '/(test|tests|\.nyc_output|\.github)/|\.tsbuildinfo$') { throw 'Unexpected test or build data in Windows package' }
        Write-Host "$suffix checked $($names.Count) files"
    } finally { $zip.Dispose() }
}
$parent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$name = 'codeinbed-smoke-' + [guid]::NewGuid().ToString('N')
$stage = Join-Path $parent $name
$null = New-Item -ItemType Directory -Path $stage
$desk = [IO.Directory]::CreateDirectory((Join-Path $stage '模拟 桌面')).FullName
$app = $null
$node = $null
try {
    $folder = Join-Path $stage '解压 目录'
    $app = $installer::Locate($folder)
    $node = Join-Path $app 'bin\node.exe'
    if ((Get-AuthenticodeSignature -LiteralPath $node).Status -ne 'Valid') { throw 'Node signature invalid' }
    if (!(Test-Path -LiteralPath (Join-Path $app 'bin\LICENSE'))) { throw 'Missing Node.js license' }
    $deps = & $node -e "for(const d of Object.keys(require(process.argv[1]).packages))if(d)console.log(d)" (Join-Path $app 'package-lock.json')
    if ($LASTEXITCODE -ne 0 -or !$deps) { throw 'Missing dependency list' }
    foreach ($dep in $deps) {
        if (!(Get-ChildItem -LiteralPath (Join-Path $app $dep) -File -Filter 'license*')) { throw "Missing license for $dep" }
    }
    $foreign = Join-Path $stage 'existing'
    $owned = [IO.Directory]::CreateDirectory((Join-Path $foreign "CodeInBed-$releaseTag"))
    $keep = Join-Path $owned.FullName 'saved.txt'
    [IO.File]::WriteAllText($keep,'keep')
    $refused = $false
    try { $null = $installer::Locate($foreign) } catch { $refused = $true }
    if (!$refused -or [IO.File]::ReadAllText($keep) -ne 'keep') { throw 'Unexpected overwrite' }
    # Use a fresh local-only instance and a fake desktop. Never read a real conversation or request a model.
    $runtime = Join-Path $app '.runtime'
    [IO.File]::WriteAllText((Join-Path $runtime 'settings.json'),'{"preferredPort":51831,"codexPath":"Z:\\CodeInBed-Missing\\codex.exe"}')
    $url = $launcher::Prepare($app,$desk)
    $state = Get-Content -LiteralPath (Join-Path $runtime 'endpoint.json') -Raw | ConvertFrom-Json
    if ($state.lan -or $url -ne "http://127.0.0.1:$($state.port)/connect") { throw 'Unexpected launch URL or binding' }
    if ((Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 5).Content -notmatch 'CodeInBed') { throw 'Missing startup page' }
    $notice = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$($state.port)/disclaimer" -TimeoutSec 5
    if ($notice.Content -cne [IO.File]::ReadAllText((Join-Path $app 'DISCLAIMER.md'))) { throw 'Disclaimer does not match' }
    if ($installer::Locate($folder) -ne $app -or $launcher::Prepare($app,$desk) -ne $url) { throw 'Relaunch did not reuse this installation' }
    $second = Get-Content -LiteralPath (Join-Path $runtime 'endpoint.json') -Raw | ConvertFrom-Json
    if ($second.pid -ne $state.pid) { throw 'Duplicate server' }
    $links = @(Get-ChildItem -LiteralPath $desk -Filter '*.lnk')
    if ($links.Count -ne 1) { throw 'Shortcut not unique' }
    $shortcut = $assembly.GetType('CodeInBed.DesktopShortcut')
    $link = $shortcut::Inspect($links[0].FullName)
    if ($link.TargetPath -ne (Join-Path $app 'CodeInBed.exe') -or $link.WorkingDirectory -ne $app -or ($link.IconLocation -replace ',\s*0$','') -ne (Join-Path $app 'bedside.ico')) { throw 'Shortcut path or icon incorrect' }
    foreach ($bad in 'https://example.invalid/','file:///C:/','http://127.0.0.1:47831/other','http://127.0.0.1:70000/') {
        $refused = $false
        try { $null = $launcher::LocalPage($bad) } catch { $refused = $true }
        if (!$refused) { throw 'Unexpected browser destination' }
    }
    if ($launcher::LocalPage("http://127.0.0.1:47831/") -ne 'http://127.0.0.1:47831/') { throw 'Chat URL rejected' }
    Write-Host "Passed first use, local web page, relaunch, desktop icon, existing directory, Node and third-party notices."
} finally {
    if ($node -and (Test-Path -LiteralPath (Join-Path $app '.runtime\endpoint.json'))) {
        & $node (Join-Path $app 'manage.mjs') stop
        if ($LASTEXITCODE -ne 0) { throw 'Could not stop test instance.' }
        Start-Sleep -Milliseconds 350
    }
    $dir = Get-Item -LiteralPath $stage
    if ($dir.Parent.FullName -eq $parent -and $dir.Name -ceq $name -and $dir.FullName -eq $stage -and
        !($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
        @(Get-ChildItem -LiteralPath $stage -Recurse -Force -Attributes ReparsePoint).Count -eq 0) {
        Remove-Item -LiteralPath $dir.FullName -Recurse -Force
    }
}
