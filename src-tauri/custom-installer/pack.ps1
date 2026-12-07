param(
    [string]$Payload = '',
    [string]$Destination = '',
    [switch]$Compact
)
$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$source = (Resolve-Path 'src-tauri\custom-installer\Installer.cs').Path
$icon = (Resolve-Path 'src-tauri\custom-installer\logo.ico').Path
$logo = (Resolve-Path 'src-tauri\custom-installer\logo.png').Path
$version = (Get-Content 'src-tauri/tauri.conf.json' -Raw | ConvertFrom-Json).version
if ([string]::IsNullOrWhiteSpace($Payload)) {
    $Payload = "src-tauri\target\release\bundle\nsis\DetailingMax_${version}_x64-setup.exe"
}
$payloadPath = (Resolve-Path -LiteralPath $Payload).Path
if ([string]::IsNullOrWhiteSpace($Destination)) {
    $variant = if ($Compact) { 'Online' } else { 'Offline' }
    $Destination = "src-tauri\target\customer\$variant\DetailingMax.exe"
}
$destinationPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
$payloadSize = (Get-Item -LiteralPath $payloadPath).Length
if ($Compact) {
    if ($payloadSize -lt 1000000 -or $payloadSize -gt 20000000) { throw 'Use the compact NSIS payload.' }
} elseif ($payloadSize -lt 290000000) {
    throw 'Use the offline NSIS payload.'
}
$working = Join-Path $env:TEMP ('DetailingMax-pack-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $working | Out-Null
$launcher = Join-Path $working 'launcher.exe'
$packed = Join-Path $working 'DetailingMax.exe'
try {
    $defines = @()
    if ($Compact) { $defines += "/define:COMPACT_INSTALLER" }
    & $compiler @defines /nologo /target:winexe /platform:x64 /optimize+ "/win32icon:$icon" "/resource:$logo,DetailingMax.Logo" "/out:$launcher" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll $source
    if ($LASTEXITCODE -ne 0) { throw "Launcher compilation failed: $LASTEXITCODE" }
    $digest = (Get-FileHash -LiteralPath $payloadPath).Hash
    $output = [IO.File]::Create($packed)
    try {
        foreach ($path in @($launcher, $payloadPath)) {
            $inputFile = [IO.File]::OpenRead($path)
            try { $inputFile.CopyTo($output) } finally { $inputFile.Dispose() }
        }
        $writer = [IO.BinaryWriter]::new($output)
        $writer.Write([long](Get-Item -LiteralPath $payloadPath).Length)
        $writer.Write([Convert]::FromHexString($digest))
        $writer.Write([Text.Encoding]::ASCII.GetBytes('DMSETUP1'))
        $writer.Flush()
    } finally { $output.Dispose() }
    $check = [IO.File]::OpenRead($packed)
    try {
        $check.Position = (Get-Item -LiteralPath $launcher).Length
        $sha = [Security.Cryptography.SHA256]::Create()
        try {
            [long]$remaining = (Get-Item -LiteralPath $payloadPath).Length
            $buffer = [byte[]]::new(1048576)
            while ($remaining -gt 0) {
                $count = $check.Read($buffer, 0, [int][Math]::Min($remaining,$buffer.Length))
                if ($count -eq 0) { throw 'Unexpected end of package.' }
                [void]$sha.TransformBlock($buffer,0,$count,$buffer,0)
                $remaining -= $count
            }
            [void]$sha.TransformFinalBlock([byte[]]::new(0),0,0)
            if ([Convert]::ToHexString($sha.Hash) -ne $digest) { throw 'Embedded installer verification failed.' }
        } finally { $sha.Dispose() }
    } finally { $check.Dispose() }
    New-Item -ItemType Directory -Path (Split-Path -Parent $destinationPath) -Force | Out-Null
    Copy-Item -LiteralPath $packed -Destination $destinationPath -Force
    Get-Item -LiteralPath $destinationPath | Select-Object FullName,Length
    Get-FileHash -LiteralPath $destinationPath -Algorithm SHA256 | Select-Object Hash
} finally {
    foreach ($file in @($launcher,$packed)) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    Remove-Item -LiteralPath $working
}
