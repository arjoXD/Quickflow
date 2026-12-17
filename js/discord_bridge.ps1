# QuickFlow Discord Rich Presence Bridge for Windows
# Connects to Discord desktop app via named pipe IPC.
# Works out of the box on Windows without Python, Node.js, or external dependencies.

param (
    [string]$DataDir = ""
)

if (-not $DataDir) {
    $DataDir = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "QuickFlow"
}

if (-not (Test-Path $DataDir)) {
    try { [System.IO.Directory]::CreateDirectory($DataDir) | Out-Null } catch {}
}

$stateFile  = Join-Path $DataDir "discord_state.json"
$statusFile = Join-Path $DataDir "discord_status.json"
$pidFile    = Join-Path $DataDir "discord_bridge.pid"

# Single-instance check
$myPid = [System.Diagnostics.Process]::GetCurrentProcess().Id
if (Test-Path $pidFile) {
    try {
        $oldPid = [int]([System.IO.File]::ReadAllText($pidFile).Trim())
        if ($oldPid -ne $myPid) {
            $oldProc = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
            if ($oldProc) {
                # Already running
                exit 0
            }
        }
    } catch {}
}
try { [System.IO.File]::WriteAllText($pidFile, $myPid.ToString()) } catch {}

function Write-Status($status, $statusText, $user = "") {
    $obj = @{
        status     = $status
        statusText = $statusText
        user       = $user
        pid        = $myPid
        time       = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    }
    $json = ConvertTo-Json $obj -Compress
    try {
        [System.IO.File]::WriteAllText($statusFile, $json, [System.Text.Encoding]::UTF8)
    } catch {}
}

function Find-DiscordPipe {
    # Standard Discord pipe names (official + Legcord/Vesktop/GoofCord via arRPC all use these)
    $pipeNames = @()
    for ($i = 0; $i -lt 10; $i++) {
        $pipeNames += "discord-ipc-$i"
    }
    # Some alternative clients (arRPC fallback) may also expose these
    $pipeNames += "arrpc"
    $pipeNames += "legcord-ipc-0"

    foreach ($name in $pipeNames) {
        try {
            $pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', $name, [System.IO.Pipes.PipeDirection]::InOut)
            $pipe.Connect(400)
            if ($pipe.IsConnected) {
                Write-Status "connecting" "Found pipe: $name"
                return $pipe
            }
        } catch {
            if ($pipe) { try { $pipe.Dispose() } catch {} }
        }
    }

    # Last resort: check if any discord-ipc pipe exists in the temp folder (some arRPC versions use it)
    $tmpPaths = @($env:TEMP, $env:TMP, [System.IO.Path]::GetTempPath())
    foreach ($tmp in $tmpPaths) {
        if (-not $tmp) { continue }
        for ($i = 0; $i -lt 10; $i++) {
            $sockPath = Join-Path $tmp "discord-ipc-$i"
            if (Test-Path $sockPath) {
                # On Windows this is unusual but try it via named pipe anyway
                try {
                    $pipe = New-Object System.IO.Pipes.NamedPipeClientStream('.', "discord-ipc-$i", [System.IO.Pipes.PipeDirection]::InOut)
                    $pipe.Connect(400)
                    if ($pipe.IsConnected) { return $pipe }
                } catch {
                    if ($pipe) { try { $pipe.Dispose() } catch {} }
                }
            }
        }
    }

    return $null
}

function Send-Packet($pipe, $op, $jsonStr) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($jsonStr)
    $buf = New-Object byte[] (8 + $bytes.Length)
    [System.BitConverter]::GetBytes([int32]$op).CopyTo($buf, 0)
    [System.BitConverter]::GetBytes([int32]$bytes.Length).CopyTo($buf, 4)
    $bytes.CopyTo($buf, 8)
    $pipe.Write($buf, 0, $buf.Length)
    $pipe.Flush()
}

function Read-Packet($pipe) {
    $hdr = New-Object byte[] 8
    $read = 0
    while ($read -lt 8) {
        $n = $pipe.Read($hdr, $read, 8 - $read)
        if ($n -le 0) { throw "EOF reading packet header" }
        $read += $n
    }
    $op = [System.BitConverter]::ToInt32($hdr, 0)
    $len = [System.BitConverter]::ToInt32($hdr, 4)

    $body = New-Object byte[] $len
    $read = 0
    while ($read -lt $len) {
        $n = $pipe.Read($body, $read, $len - $read)
        if ($n -le 0) { throw "EOF reading packet body" }
        $read += $n
    }
    $json = [System.Text.Encoding]::UTF8.GetString($body)
    return @{ Op = $op; Json = $json }
}

function Read-State {
    if (-not (Test-Path $stateFile)) { return $null }
    try {
        $txt = [System.IO.File]::ReadAllText($stateFile, [System.Text.Encoding]::UTF8)
        if (-not $txt) { return $null }
        return ConvertFrom-Json $txt
    } catch {
        return $null
    }
}

Write-Status "connecting" "Connecting..."

$pipe = $null
$connectedClientId = ""
$lastSentKey = ""
$lastSentTime = 0
$currentUser = ""

try {
    while ($true) {
        $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        $state = Read-State

        # If no state file exists yet or disabled, handle disconnect
        if ($null -ne $state) {
            # Check heartbeat: if no update in > 20 seconds, After Effects or panel closed
            if ($state.heartbeat -and ($now - $state.heartbeat -gt 20000)) {
                break
            }

            if ($state.enabled -eq $false) {
                break
            }
        }

        # Need to connect?
        $wantClientId = "1515050360706830519"
        if ($state -and $state.clientId) { $wantClientId = [string]$state.clientId }

        if ($null -eq $pipe -or -not $pipe.IsConnected -or ($connectedClientId -ne $wantClientId)) {
            if ($pipe) { try { $pipe.Dispose() } catch {}; $pipe = $null }
            $pipe = Find-DiscordPipe

            if ($null -eq $pipe) {
                Write-Status "error" "Legcord/Discord not found. Open Legcord and enable Rich Presence in Settings > Activity Privacy"
                Start-Sleep -Milliseconds 2500
                continue
            }

            try {
                $handshake = '{"v":1,"client_id":"' + $wantClientId + '"}'
                Send-Packet $pipe 0 $handshake
                $readyResp = Read-Packet $pipe
                if ($readyResp.Op -eq 1) {
                    $readyData = ConvertFrom-Json $readyResp.Json
                    $u = $readyData.data.user
                    $currentUser = if ($u.global_name) { $u.global_name } elseif ($u.username) { $u.username } else { "Discord User" }
                    $connectedClientId = $wantClientId
                    $lastSentKey = ""
                    $lastSentTime = 0
                    Write-Status "connected" ("Connected as " + $currentUser) $currentUser
                } else {
                    throw "Unexpected handshake response: " + $readyResp.Op
                }
            } catch {
                Write-Status "error" "Failed to connect to Discord"
                if ($pipe) { try { $pipe.Dispose() } catch {}; $pipe = $null }
                Start-Sleep -Milliseconds 3000
                continue
            }
        }

        # If connected and we have activity to send
        if ($pipe -and $pipe.IsConnected -and $state -and $state.activity) {
            $actKey = ConvertTo-Json $state.activity -Compress
            $timeSinceLast = $now - $lastSentTime

            # Discord rate limit: wait at least 3.5 seconds between updates
            if ($actKey -ne $lastSentKey -and $timeSinceLast -ge 3500) {
                try {
                    $actObj = @{
                        cmd = "SET_ACTIVITY"
                        args = @{
                            pid = $myPid
                            activity = $state.activity
                        }
                        nonce = [Guid]::NewGuid().ToString()
                    }
                    $actJson = ConvertTo-Json $actObj -Depth 5 -Compress
                    Send-Packet $pipe 1 $actJson

                    # Drain reply if available
                    if ($pipe.DataAvailable) {
                        $null = Read-Packet $pipe
                    }

                    $lastSentKey = $actKey
                    $lastSentTime = $now
                    Write-Status "connected" ("Connected as " + $currentUser) $currentUser
                } catch {
                    # Pipe broke
                    if ($pipe) { try { $pipe.Dispose() } catch {}; $pipe = $null }
                    Write-Status "connecting" "Reconnecting..."
                    continue
                }
            }
        }

        Start-Sleep -Milliseconds 600
    }
} finally {
    # Clean exit: clear activity and close
    if ($pipe -and $pipe.IsConnected) {
        try {
            $clearObj = @{
                cmd = "SET_ACTIVITY"
                args = @{
                    pid = $myPid
                    activity = $null
                }
                nonce = [Guid]::NewGuid().ToString()
            }
            $clearJson = ConvertTo-Json $clearObj -Compress
            Send-Packet $pipe 1 $clearJson
        } catch {}
        try { $pipe.Dispose() } catch {}
    }
    Write-Status "off" "Not connected"
    if (Test-Path $pidFile) {
        try { [System.IO.File]::Delete($pidFile) } catch {}
    }
}
