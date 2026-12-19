$ErrorActionPreference = "Stop"
$target = Join-Path $PSScriptRoot "vendor\v64"
if (Test-Path $target) {
  Write-Host "v64 folder already exists: $target"
  Write-Host "Update it with: git -C `"$target`" pull"
  exit 0
}
git clone https://github.com/speedyHKjournalist/v64.git $target
Write-Host "v64 source downloaded. Build it in WSL or a compatible Make/Rust/Clang environment; see README.md."
