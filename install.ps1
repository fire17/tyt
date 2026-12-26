$ErrorActionPreference = 'Stop'
$bin = if ($env:TYT_BIN) { $env:TYT_BIN } else { Join-Path $HOME '.local\bin' }
New-Item -Path $bin -ItemType Directory -Force | Out-Null
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$url = "https://github.com/fire17/tyt/releases/latest/download/tyt-win32-$arch.exe"
$out = Join-Path $bin 'tyt.exe'
if ((Test-Path $out) -and !(Test-Path "$out.managed")) { throw "Existing $out left untouched. Set TYT_BIN to another folder." }
$tmp = Join-Path $bin ("tyt-" + [guid]::NewGuid().ToString() + ".exe")
try {
  Invoke-WebRequest -UseBasicParsing $url -OutFile $tmp
  $expected = (Invoke-RestMethod "$url.sha256").Trim()
  if ((Get-FileHash -Path $tmp -Algorithm SHA256).Hash -ne $expected) { throw 'Checksum mismatch' }
  & $tmp --version
  if ($LASTEXITCODE -ne 0) { throw 'Executable failed its version check' }
  Move-Item -Force $tmp $out
  Set-Content "$out.managed" 'tyt installed via install.ps1'
} finally { if (Test-Path $tmp) { Remove-Item $tmp } }
if (($env:Path -split ';') -notcontains $bin) {
  $env:Path = "$bin;$env:Path"
  Write-Host "Add $bin to your user PATH for future terminals."
}
Write-Host "Run tyt ui to start. Remove $out and $out.managed to uninstall."
& $out doctor
if ($LASTEXITCODE -ne 0) { throw 'Check tool setup with tyt doctor --fix' }
