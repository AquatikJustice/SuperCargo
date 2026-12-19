$ErrorActionPreference = 'SilentlyContinue'
Unregister-ScheduledTask -TaskName 'SuperCargo OCR Drain' -Confirm:$false
Unregister-ScheduledTask -TaskName 'SuperCargo OCR Train' -Confirm:$false
Write-Host 'Removed "SuperCargo OCR Drain" and "SuperCargo OCR Train" (if they existed).'
