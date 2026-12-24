$clientId = Read-Host "Google OAuth Client ID"
$secureClientSecret = Read-Host "Google OAuth Client Secret (duoc luu trong .env gitignored)" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureClientSecret)

try {
  $clientSecret = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  if ([string]::IsNullOrWhiteSpace($clientId) -or [string]::IsNullOrWhiteSpace($clientSecret)) {
    Write-Host "Can ca Google OAuth Client ID va Client Secret." -ForegroundColor Red
    exit 1
  }

  $redirectUri = "http://localhost:3000/api/auth/google/callback"
  $envPath = Join-Path $PSScriptRoot "..\..\.env"
  $settings = [ordered]@{
    GOOGLE_CLIENT_ID = $clientId.Trim()
    GOOGLE_CLIENT_SECRET = $clientSecret
    GOOGLE_SIGNIN_REDIRECT_URI = $redirectUri
  }
  $lines = @()
  if (Test-Path $envPath) {
    $lines = [System.IO.File]::ReadAllLines($envPath)
  }
  $updated = @{}
  $output = foreach ($line in $lines) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=') {
      $key = $matches[1]
      if ($settings.Contains($key)) {
        $escapedValue = $settings[$key].Replace('\', '\\').Replace('"', '\"')
        $updated[$key] = $true
        "$key=`"$escapedValue`""
        continue
      }
    }
    $line
  }
  foreach ($key in $settings.Keys) {
    if (-not $updated.ContainsKey($key)) {
      $escapedValue = $settings[$key].Replace('\', '\\').Replace('"', '\"')
      $output += "$key=`"$escapedValue`""
    }
  }
  [System.IO.File]::WriteAllLines($envPath, [string[]]$output, [System.Text.UTF8Encoding]::new($false))

  Write-Host "Da luu cau hinh vao .env (file nay da duoc Git bo qua)." -ForegroundColor Green
  Write-Host "Hay bao dam Google Cloud co Authorized redirect URI: $redirectUri"
  Write-Host "Sau do chay npm start."
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  Remove-Variable secureClientSecret, clientSecret -ErrorAction SilentlyContinue
}
