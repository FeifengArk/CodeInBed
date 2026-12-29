param([switch]$Automatic)
$ErrorActionPreference = 'Stop'
try {
    Add-Type -Path (Join-Path $PSScriptRoot 'DesktopShortcut.cs') -ReferencedAssemblies 'System.dll','System.Core.dll','Microsoft.CSharp.dll'
    $path = [CodeInBed.DesktopShortcut]::Ensure((Split-Path -Parent $PSScriptRoot), $null, $Automatic.IsPresent)
    if (-not $Automatic) { Write-Host "Shortcut created: $path" }
} catch {
    Write-Warning $_.Exception.Message
    exit 1
}
