<#
  watchdog-pc.ps1 - USRadioguy ground station watchdog, PC side (Dec 2026)
  ========================================================================
  A Pi that is switched off, frozen or off the network can't send its own
  alert. This runs on the Windows PC every 5 minutes and checks, for each Pi:
    - the Pi answers on the network
    - its watchdog.json (written each minute by the Pi's watchdog and copied
      here by Syncthing / the copy task) is fresh: that proves the Pi's watchdog
      is alive AND the imagery is still reaching this PC
    - or, for a Pi without the watchdog, that new images are still arriving
  and that the PC's own drives aren't filling up.
  Messages go to the same ntfy topic / email as the Pis.

  Settings: watchdog-pc.ini next to this script (copy watchdog-pc.ini.example).
    powershell -ExecutionPolicy Bypass -File watchdog-pc.ps1 -SetPassword   type the Gmail app password (not shown) and save it
    powershell -ExecutionPolicy Bypass -File watchdog-pc.ps1 -Test      send a test message
    powershell -ExecutionPolicy Bypass -File watchdog-pc.ps1 -Once      check once, show results, send nothing
    powershell -ExecutionPolicy Bypass -File watchdog-pc.ps1 -Install   run every 5 minutes (Task Scheduler; run as Administrator)
    powershell -ExecutionPolicy Bypass -File watchdog-pc.ps1 -Uninstall

  Copyright 2026 Carl Reinemann (USRadioguy). GPL v3.
#>
[CmdletBinding()]
param([switch]$Test, [switch]$Once, [switch]$Install, [switch]$Uninstall, [switch]$SetPassword, [string]$Config = '')

$ErrorActionPreference = 'Continue'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $Config) { $Config = Join-Path $Here 'watchdog-pc.ini' }
$StateFile = Join-Path $env:ProgramData 'USRadioguy\watchdog-pc-state.json'
$TaskName = 'USRadioguy Station Watchdog'

function Read-Ini([string]$path) {
    $ini = @{}; $sec = ''
    foreach ($line in Get-Content -LiteralPath $path -Encoding UTF8) {
        $l = $line.Trim()
        if ($l -eq '' -or $l.StartsWith(';') -or $l.StartsWith('#')) { continue }
        if ($l -match '^\[(.+)\]$') { $sec = $Matches[1].Trim(); $ini[$sec] = @{}; continue }
        if ($sec -and $l -match '^([^=]+?)\s*=\s*(.*)$') {
            $v = ($Matches[2] -replace '\s+;.*$', '').Trim().Trim('"')
            $ini[$sec][$Matches[1].Trim()] = $v
        }
    }
    return $ini
}
function Get-Setting($sec, [string]$key, [string]$def = '') { if ($sec -and $sec.ContainsKey($key) -and $sec[$key] -ne '') { return $sec[$key] } return $def }

if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Removed the scheduled task '$TaskName'."; exit 0
}
if ($Install) {
    if (-not (Test-Path -LiteralPath $Config)) { Write-Host "Make $Config first (copy watchdog-pc.ini.example)."; exit 1 }
    $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$($MyInvocation.MyCommand.Path)`" -Config `"$Config`""
    $trg = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
    $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd -AllowStartIfOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 4) -MultipleInstances IgnoreNew
    $pri = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $TaskName -Action $act -Trigger $trg -Settings $set -Principal $pri -Force | Out-Null
    Write-Host "Scheduled task '$TaskName' runs every 5 minutes."; exit 0
}

if (-not (Test-Path -LiteralPath $Config)) { Write-Host "No settings file: $Config (copy watchdog-pc.ini.example)"; exit 1 }
if ($SetPassword) {
    Write-Host 'Gmail app password: Google shows 4 groups of 4; type the 16 characters (spaces are fine). It will not show.'
    for ($i = 0; $i -lt 3; $i++) {
        $sec = Read-Host 'App password' -AsSecureString
        $pw = ([Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))) -replace '\s', ''
        if ($pw -match '^[A-Za-z0-9]{16}$') { break }
        Write-Host "That was $($pw.Length) characters; a Gmail app password is 16." -ForegroundColor Yellow; $pw = ''
    }
    if (-not $pw) { Write-Host 'Not saved.'; exit 1 }
    $lines = Get-Content -LiteralPath $Config -Encoding UTF8
    $done = $false
    $lines = $lines | ForEach-Object { if (-not $done -and $_ -match '^\s*smtp_password\s*=') { $done = $true; "smtp_password = $pw" } else { $_ } }
    Set-Content -LiteralPath $Config -Value $lines -Encoding UTF8
    Write-Host 'Saved. Now try:  -Test' -ForegroundColor Green
    exit 0
}
$ini = Read-Ini $Config
$notify = $ini['notify']; $pc = $ini['pc']
$pcName = Get-Setting $pc 'name' $env:COMPUTERNAME

function Send-Alert([string]$title, [string]$body, [int]$priority = 3, [string]$tags = '') {
    $sent = @()
    $topic = Get-Setting $notify 'ntfy_topic'
    if ($topic) {
        try {
            $doc = @{ topic = $topic; title = $title; message = $body; priority = $priority; tags = @($tags -split ',' | Where-Object { $_ }) } | ConvertTo-Json -Compress
            $h = @{}; $tok = Get-Setting $notify 'ntfy_token'; if ($tok) { $h['Authorization'] = "Bearer $tok" }
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-RestMethod -Method Post -Uri (Get-Setting $notify 'ntfy_server' 'https://ntfy.sh').TrimEnd('/') -Body ([Text.Encoding]::UTF8.GetBytes($doc)) -ContentType 'application/json; charset=utf-8' -Headers $h -TimeoutSec 15 | Out-Null
            $sent += 'ntfy'
        } catch { Write-Host "ntfy failed: $($_.Exception.Message)" }
    }
    $to = Get-Setting $notify 'email_to'
    if ($to) {
        try {
            $user = Get-Setting $notify 'smtp_user'
            $from = Get-Setting $notify 'email_from' $user
            $smtp = New-Object Net.Mail.SmtpClient((Get-Setting $notify 'smtp_server' 'smtp.gmail.com'), [int](Get-Setting $notify 'smtp_port' '587'))
            $smtp.EnableSsl = $true
            if ($user) { $smtp.Credentials = New-Object Net.NetworkCredential($user, ((Get-Setting $notify 'smtp_password') -replace ' ', '')) }
            $m = New-Object Net.Mail.MailMessage($from, $to, $title, $body)
            $m.SubjectEncoding = [Text.Encoding]::UTF8; $m.BodyEncoding = [Text.Encoding]::UTF8
            $smtp.Send($m); $m.Dispose(); $smtp.Dispose()
            $sent += 'email'
        } catch { Write-Host "email failed: $($_.Exception.Message)" }
    }
    return $sent
}

if ($Test) {
    $s = Send-Alert "📡 $($pcName): PC watchdog test" "Test message from the PC watchdog on $env:COMPUTERNAME. If you can read this, alerts will reach you." 3 'satellite'
    if ($s) { Write-Host "sent by: $($s -join ', ')"; exit 0 } else { Write-Host "nothing sent - set ntfy_topic and/or email_to in $Config"; exit 1 }
}

function Newest-Image([string]$dir) {
    # newest .jpg/.png in today's and yesterday's date folders (UTC), any depth up to 5
    $days = @((Get-Date).ToUniversalTime().ToString('yyyy-MM-dd'), (Get-Date).ToUniversalTime().AddDays(-1).ToString('yyyy-MM-dd'))
    $newest = [datetime]::MinValue
    $queue = New-Object System.Collections.Queue; $queue.Enqueue(@($dir, 0))
    while ($queue.Count) {
        $item = $queue.Dequeue()
        foreach ($d in (Get-ChildItem -LiteralPath $item[0] -Directory -ErrorAction SilentlyContinue)) {
            if ($d.Name -match '^\d{4}-\d{2}-\d{2}$') {
                if ($days -notcontains $d.Name) { continue }
                $f = Get-ChildItem -LiteralPath $d.FullName -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -match '^\.(jpe?g|png)$' } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
                if ($f -and $f.LastWriteTime -gt $newest) { $newest = $f.LastWriteTime }
            } elseif ($item[1] -lt 5 -and $d.Name -notin @('emwin', 'nws', 'text', 'dcs', 'videos')) { $queue.Enqueue(@($d.FullName, $item[1] + 1)) }
        }
    }
    return $newest
}

# ------------------------------------------------------------------ checks: key -> @(ok, message)
$now = Get-Date
$res = [ordered]@{}
foreach ($secName in ($ini.Keys | Where-Object { $_ -like 'station.*' } | Sort-Object)) {
    $s = $ini[$secName]; $name = Get-Setting $s 'name' ($secName -replace '^station\.', '')
    $hostName = Get-Setting $s 'host'
    if ($hostName) {
        $port = [int](Get-Setting $s 'port' '22')
        $up = $false
        try { $c = New-Object Net.Sockets.TcpClient; $up = $c.ConnectAsync($hostName, $port).Wait(3000) -and $c.Connected; $c.Close() } catch { $up = $false }
        if (-not $up) { $up = Test-Connection -ComputerName $hostName -Count 2 -Quiet -ErrorAction SilentlyContinue }
        $res["$($name): network"] = @($up, $(if ($up) { "$name answers on the network" } else { "$name does not answer on the network (off, frozen or unplugged?)" }))
    }
    $status = Get-Setting $s 'status'
    $max = [double](Get-Setting $s 'status_minutes' '15')
    if ($status) {
        if (Test-Path -LiteralPath $status) {
            $age = ($now - (Get-Item -LiteralPath $status).LastWriteTime).TotalMinutes
            $msg = "$name watchdog last reported $([math]::Round($age)) min ago"
            $ok = $age -lt $max
            if (-not $ok) { $msg += ' (Pi watchdog stopped, or files are no longer copied to this PC - check Syncthing)' }
            else {
                try {
                    $j = Get-Content -LiteralPath $status -Raw -Encoding UTF8 | ConvertFrom-Json
                    if (-not $j.ok) { $msg += '; the Pi reports a problem' }
                } catch {}
            }
            $res["$($name): reports"] = @($ok, $msg)
        } else { $res["$($name): reports"] = @($false, "$name watchdog.json not found at $status") }
    }
    $img = Get-Setting $s 'imagery'
    $imax = [double](Get-Setting $s 'imagery_minutes' '45')
    if ($img) {
        $n = Newest-Image $img
        if ($n -eq [datetime]::MinValue) { $res["$($name): imagery"] = @($false, "no images from $name for today in $img") }
        else {
            $age = ($now - $n).TotalMinutes
            $res["$($name): imagery"] = @(($age -lt $imax), "newest $name image on this PC is $([math]::Round($age)) min old")
        }
    }
}
$limit = [double](Get-Setting $pc 'disk_percent' '90')
foreach ($drv in ((Get-Setting $pc 'disks') -split ',' | ForEach-Object { $_.Trim().TrimEnd(':') } | Where-Object { $_ })) {
    $d = Get-PSDrive -Name $drv -PSProvider FileSystem -ErrorAction SilentlyContinue
    if ($d -and ($d.Used + $d.Free) -gt 0) {
        $pct = 100 * $d.Used / ($d.Used + $d.Free)
        $res["PC drive $($drv):"] = @(($pct -lt $limit), "PC drive $($drv): $([math]::Round($pct))% full")
    }
}

if ($Once) {
    foreach ($k in $res.Keys) { Write-Host ("{0} {1,-24} {2}" -f $(if ($res[$k][0]) { 'OK ' } else { 'BAD' }), $k, $res[$k][1]) }
    exit 0
}

# ------------------------------------------------------------------ alert on changes
$st = @{}
if (Test-Path -LiteralPath $StateFile) { try { $o = Get-Content -LiteralPath $StateFile -Raw | ConvertFrom-Json; foreach ($p in $o.PSObject.Properties) { $st[$p.Name] = $p.Value } } catch {} }
$remind = [double](Get-Setting $notify 'remind_hours' '4')
$problems = @(); $recovered = @(); $reminders = @()
foreach ($k in $res.Keys) {
    $good = [bool]$res[$k][0]; $msg = $res[$k][1]
    $c = $st[$k]
    if (-not $c) { $c = [pscustomobject]@{ ok = $true; since = $now.ToString('o'); told = $now.ToString('o'); bad = 0 } }
    if (-not $good) {
        $c.bad = [int]$c.bad + 1
        if ($c.ok -and $c.bad -ge 2) { $c.ok = $false; $c.since = $now.ToString('o'); $c.told = $now.ToString('o'); $problems += $msg }
        elseif (-not $c.ok -and $remind -gt 0 -and ($now - [datetime]$c.told).TotalHours -ge $remind) { $c.told = $now.ToString('o'); $reminders += "$msg (since $(([datetime]$c.since).ToString('HH:mm')))" }
    } else {
        if (-not $c.ok) { $recovered += "$msg (was down $([math]::Round(($now - [datetime]$c.since).TotalMinutes)) min)"; $c.ok = $true; $c.since = $now.ToString('o') }
        $c.bad = 0
    }
    $st[$k] = $c
}
if ($problems.Count) { Send-Alert $(if ($problems.Count -eq 1) { "⚠️ $($pcName): $($problems[0])" } else { "⚠️ $($pcName): $($problems.Count) problems" }) (($problems | ForEach-Object { "• $_" }) -join "`n") 4 'warning' | Out-Null }
if ($reminders.Count) { Send-Alert "⏰ $($pcName): still a problem" (($reminders | ForEach-Object { "• $_" }) -join "`n") 3 'hourglass' | Out-Null }
if ($recovered.Count) { Send-Alert "✅ $($pcName): back to normal" (($recovered | ForEach-Object { "• $_" }) -join "`n") 3 'white_check_mark' | Out-Null }

$dir = Split-Path -Parent $StateFile
if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
($st | ConvertTo-Json -Depth 4) | Set-Content -LiteralPath $StateFile -Encoding UTF8
