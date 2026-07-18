$providerRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
[System.IO.File]::WriteAllText((Join-Path $providerRoot 'restore.log'), (($args -join ' ') + "`n"))
