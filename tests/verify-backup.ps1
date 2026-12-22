# Verify the local Firestore snapshot on the original Windows user profile.
# No network calls, output of student data or writes to the database.
param([Parameter(Mandatory=$true)][string]$File)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$path = (Resolve-Path -LiteralPath $File).Path
$report = Get-Content -LiteralPath "$path.json" -Raw | ConvertFrom-Json
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash -ne $report.sha256) {
    throw 'Encrypted file checksum mismatch'
}
$raw = [Security.Cryptography.ProtectedData]::Unprotect(
    [IO.File]::ReadAllBytes($path),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
try {
    $backup = [Text.Encoding]::UTF8.GetString($raw) | ConvertFrom-Json
    if ($backup.project -ne 'projects/skyhope-mileage' -or $backup.readTime -ne $report.readTime -or
        $backup.docs.Count -ne $report.documents -or $backup.counts.Count -ne $report.collections) {
        throw 'Unexpected snapshot metadata'
    }
    $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($doc in $backup.docs) {
        if (!$doc.name.StartsWith('projects/skyhope-mileage/databases/(default)/documents/') -or !$names.Add($doc.name)) {
            throw 'Duplicate or unexpected document path'
        }
    }
    foreach ($group in $backup.counts) {
        $prefix = $group.parent + '/' + $group.id
        $found = @($names | Where-Object { $_.Substring(0,$_.LastIndexOf('/')) -ceq $prefix })
        if ($found.Count -ne $group.count) { throw 'Collection count mismatch' }
    }
    Write-Output "PASS checksum, decryption, $($names.Count) unique documents, $($backup.counts.Count) collections"
} finally {
    [Array]::Clear($raw,0,$raw.Length)
}
