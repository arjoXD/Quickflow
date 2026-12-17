param(
    [string]$BaseFolder = ""
)

if (-not $BaseFolder) {
    $BaseFolder = [System.IO.Path]::GetTempPath()
}

$candidates = @()

# 1. Check under BaseFolder
$aePath = Join-Path $BaseFolder "Adobe\After Effects"
if (Test-Path $aePath) {
    $candidates += Get-ChildItem -Path $aePath -Recurse -Directory -Filter "Disk Cache*" -ErrorAction SilentlyContinue
}

# 2. Also check standard LocalAppData\Temp
$localTempAE = Join-Path ([Environment]::GetFolderPath("LocalApplicationData")) "Temp\Adobe\After Effects"
if ((Test-Path $localTempAE) -and ($localTempAE -ne $aePath)) {
    $candidates += Get-ChildItem -Path $localTempAE -Recurse -Directory -Filter "Disk Cache*" -ErrorAction SilentlyContinue
}

$fso = $null
try { $fso = New-Object -ComObject Scripting.FileSystemObject } catch {}

$totalBytes = 0

foreach ($dir in $candidates) {
    try {
        $p = $dir.FullName
        if ($fso -and (Test-Path $p)) {
            try { $totalBytes += $fso.GetFolder($p).Size } catch {}
        }

        # Fast wipe using cmd rmdir /s /q
        & cmd.exe /c "rmdir /s /q `"$p`"" 2>&1 | Out-Null
        
        # Recreate empty cache directory so AE has root directory ready
        if (-not (Test-Path $p)) {
            [System.IO.Directory]::CreateDirectory($p) | Out-Null
        }
    } catch {}
}

$gb = [Math]::Round($totalBytes / 1GB, 1)
$mb = [Math]::Round($totalBytes / 1MB, 0)

if ($totalBytes -ge 100000000) {
    Write-Output "$gb GB"
} elseif ($totalBytes -gt 0) {
    Write-Output "$mb MB"
} else {
    Write-Output "0 MB"
}
