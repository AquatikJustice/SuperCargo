# run by hand once key + venv exist

$ErrorActionPreference = 'Stop'
$auto  = $PSScriptRoot
$drain = Join-Path $auto 'drain.cmd'
$train = Join-Path $auto 'train.cmd'
$user  = "$env:USERDOMAIN\$env:USERNAME"

$drainAction  = New-ScheduledTaskAction -Execute $drain
$drainTrigger = New-ScheduledTaskTrigger -Daily -At 4:00am
Register-ScheduledTask -TaskName 'SuperCargo OCR Drain' -Action $drainAction -Trigger $drainTrigger `
  -User $user -RunLevel Limited -Force `
  -Description 'Daily: drain uploaded OCR samples into the local corpus and clear the Supabase bucket.'

$trainAction  = New-ScheduledTaskAction -Execute $train -Argument '--min-new 200'
$trainTrigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At 5:00am
Register-ScheduledTask -TaskName 'SuperCargo OCR Train' -Action $trainAction -Trigger $trainTrigger `
  -User $user -RunLevel Limited -Force `
  -Description 'Weekly: retrain the CRNN when enough new samples have accrued; exports ONNX only.'

Write-Host 'Registered "SuperCargo OCR Drain" (daily 04:00) and "SuperCargo OCR Train" (Sun 05:00, >=200 new).'
Write-Host 'Review:  Get-ScheduledTask -TaskName "SuperCargo OCR*"'
Write-Host 'Remove:  scripts\train\auto\unregister-tasks.ps1'
