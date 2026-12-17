param (
    [Parameter(Mandatory=$true)][string]$src,
    [Parameter(Mandatory=$true)][string]$dst,
    [Parameter(Mandatory=$true)][string]$targetYear
)

$ErrorActionPreference = "Stop"

try {
    if (-not (Test-Path $src)) {
        Write-Output "{`"ok`":false,`"error`":`"Source file not found`"}"
        exit 1
    }

    $ext = [System.IO.Path]::GetExtension($src).ToLower()
    $isAep = ($ext -eq ".aep")
    $isFfx = ($ext -eq ".ffx")

    if (-not $isAep -and -not $isFfx) {
        Write-Output "{`"ok`":false,`"error`":`"Only .aep and .ffx files supported`"}"
        exit 1
    }

    $aepMarkers = @{ "2019"=0x5D; "2020"=0x5D; "2021"=0x5D; "2022"=0x5D; "2023"=0x5E; "2024"=0x5F; "2025"=0x60; "2026"=0x61 }
    $ffxMarkers = @{ "2017"=0x55; "2018"=0x56; "2019"=0x57; "2020"=0x58; "2021"=0x59; "2022"=0x5D; "2023"=0x5E; "2024"=0x5F; "2025"=0x60; "2026"=0x61 }

    $targetMarker = if ($isAep) { $aepMarkers[$targetYear] } else { $ffxMarkers[$targetYear] }
    if ($null -eq $targetMarker) {
        Write-Output "{`"ok`":false,`"error`":`"Invalid target year`"}"
        exit 1
    }

    $bytes = [System.IO.File]::ReadAllBytes($src)
    if ($bytes.Length -lt 32) {
        Write-Output "{`"ok`":false,`"error`":`"File too small to be valid RIFX`"}"
        exit 1
    }

    $magic = [System.Text.Encoding]::ASCII.GetString($bytes, 0, 4)
    if ($magic -ne "RIFX") {
        Write-Output "{`"ok`":false,`"error`":`"Not a valid RIFX container`"}"
        exit 1
    }

    $headIdx = -1
    $searchLimit = [Math]::Min($bytes.Length - 4, 1024)
    for ($i=0; $i -lt $searchLimit; $i++) {
        if ($bytes[$i] -eq 0x68 -and $bytes[$i+1] -eq 0x65 -and $bytes[$i+2] -eq 0x61 -and $bytes[$i+3] -eq 0x64) {
            $headIdx = $i
            break
        }
    }
    if ($headIdx -lt 0) {
        Write-Output "{`"ok`":false,`"error`":`"Could not find head chunk`"}"
        exit 1
    }

    $verOffset = if ($isAep) { $headIdx + 9 } else { $headIdx + 15 }
    $origVer = $bytes[$verOffset]
    $bytes[$verOffset] = [byte]$targetMarker

    $ldtaPatched = 0
    $isDowngrading2023 = ($isAep -and $origVer -ge 0x5E -and $targetMarker -le 0x5D)

    if ($isDowngrading2023) {
        for ($i=0; $i -lt $bytes.Length - 8; $i++) {
            if ($bytes[$i] -eq 0x6C -and $bytes[$i+1] -eq 0x64 -and $bytes[$i+2] -eq 0x74 -and $bytes[$i+3] -eq 0x61) {
                $sz = ($bytes[$i+4] -shl 24) -bor ($bytes[$i+5] -shl 16) -bor ($bytes[$i+6] -shl 8) -bor $bytes[$i+7]
                if ($sz -eq 0xA4) {
                    $utf8Pos = $i + 8 + 164
                    if ($utf8Pos + 8 -le $bytes.Length -and
                        $bytes[$utf8Pos] -eq 0x55 -and $bytes[$utf8Pos+1] -eq 0x74 -and
                        $bytes[$utf8Pos+2] -eq 0x66 -and $bytes[$utf8Pos+3] -eq 0x38) {
                        
                        $uLen = ($bytes[$utf8Pos+4] -shl 24) -bor ($bytes[$utf8Pos+5] -shl 16) -bor ($bytes[$utf8Pos+6] -shl 8) -bor $bytes[$utf8Pos+7]
                        $totalUtf = 8 + $uLen
                        if (($totalUtf % 2) -ne 0) { $totalUtf++ }

                        if ($utf8Pos + $totalUtf -le $bytes.Length) {
                            $bytes[$i+4] = 0x00
                            $bytes[$i+5] = 0x00
                            $bytes[$i+6] = 0x00
                            $bytes[$i+7] = 0x9C

                            $newUtf8Pos = $i + 8 + 156
                            [System.Array]::Copy($bytes, $utf8Pos, $bytes, $newUtf8Pos, $totalUtf)

                            $junkPos = $newUtf8Pos + $totalUtf
                            $bytes[$junkPos]   = 0x4A # 'J'
                            $bytes[$junkPos+1] = 0x55 # 'U'
                            $bytes[$junkPos+2] = 0x4E # 'N'
                            $bytes[$junkPos+3] = 0x4B # 'K'
                            $bytes[$junkPos+4] = 0x00
                            $bytes[$junkPos+5] = 0x00
                            $bytes[$junkPos+6] = 0x00
                            $bytes[$junkPos+7] = 0x00

                            $ldtaPatched++
                            $i = $junkPos + 7
                        }
                    }
                }
            }
        }
    }

    [System.IO.File]::WriteAllBytes($dst, $bytes)
    Write-Output "{`"ok`":true,`"origVer`":`"0x$($origVer.ToString('X2'))`",`"targetVer`":`"0x$($targetMarker.ToString('X2'))`",`"ldtaPatched`":$ldtaPatched,`"size`":$($bytes.Length)}"
    exit 0
} catch {
    $msg = $_.Exception.Message.Replace('"', '\"')
    Write-Output "{`"ok`":false,`"error`":`"$msg`"}"
    exit 1
}
