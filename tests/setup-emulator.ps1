$ErrorActionPreference = 'Stop'
$testRuntime = Join-Path $PSScriptRoot '.runtime'
New-Item -ItemType Directory -Force -Path $testRuntime | Out-Null
$emulatorInfo = Invoke-RestMethod 'https://raw.githubusercontent.com/firebase/firebase-tools/master/src/emulator/downloadableEmulatorInfo.json'
$jarPath = Join-Path $testRuntime 'firestore.jar'
if (!(Test-Path -LiteralPath $jarPath)) {
  Invoke-WebRequest -UseBasicParsing -Uri $emulatorInfo.firestore.remoteUrl -OutFile $jarPath
}
$jreInfo = Invoke-RestMethod 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jre&os=windows&vendor=eclipse'
$archive = Join-Path $testRuntime 'jre.zip'
if (!(Test-Path -LiteralPath $archive)) {
  Invoke-WebRequest -UseBasicParsing -Uri $jreInfo[0].binary.package.link -OutFile $archive
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLower() -ne $jreInfo[0].binary.package.checksum) { throw 'JRE checksum mismatch' }
  Expand-Archive -LiteralPath $archive -DestinationPath $testRuntime -Force
}
Get-ChildItem -LiteralPath $testRuntime -Recurse -Filter java.exe | Select-Object -ExpandProperty FullName
