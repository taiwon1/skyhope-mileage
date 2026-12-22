# Use only a new local emulator pair, with the exact rules from this checkout.
param([ValidateSet('permissions','recovery','sunday','rollover')][string]$Suite='permissions')
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
  $runtime = Join-Path $PSScriptRoot '.runtime'
  New-Item -ItemType Directory -Force -Path $runtime | Out-Null
  Copy-Item -LiteralPath 'firestore.rules' -Destination "$runtime/audit.rules"
  $config = @{
    firestore = @{ rules = 'audit.rules' }
    emulators = @{
      auth = @{host='127.0.0.1';port=9294}
      firestore = @{host='127.0.0.1';port=8294;websocketPort=9257}
      ui = @{enabled=$false}
      hub = @{port=4427}
      logging = @{port=4527}
    }
  }
  $project='demo-permissions'
  $script='tests/permissions.cjs'
  if ($Suite -ne 'permissions') {
    $project='demo-recovery'
    $script="tests/$Suite-emulator.cjs"
    $config.emulators.auth.port=9197
    $config.emulators.firestore.port=if ($Suite -eq 'recovery') {8187} else {8193}
  }
  $config | ConvertTo-Json -Depth 5 | Set-Content "$runtime/audit.json" -Encoding ascii
  $cli = Join-Path $HOME '.cache/firebase/tools/lib/node_modules/firebase-tools/lib/bin/firebase.js'
  $java = Join-Path $runtime 'jdk-25.0.5.1+2-jre/bin'
  $before = $env:PATH
  if (Test-Path $java) { $env:PATH = "$java;$before" }
  $arguments = @('emulators:exec','--only','auth,firestore','--config','tests/.runtime/audit.json','--project',$project,"node $script")
  if (Test-Path $cli) { node $cli @arguments } else { firebase @arguments }
  $code = $LASTEXITCODE
} finally {
  if ($before) { $env:PATH = $before }
  Pop-Location
}
exit $code
