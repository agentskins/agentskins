$providerRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
[System.IO.File]::WriteAllText((Join-Path $providerRoot 'apply.log'), (($args -join ' ') + "`n"))
