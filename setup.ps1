# One-time setup for the DC CRE Tracker.
# Puts this folder on GitHub as a public repository and publishes it as a
# free Azure Static Web App. Safe to run again if something stops halfway.
# Right-click this file > "Run with PowerShell".

# 'Continue' so tools that print progress to stderr don't stop the script;
# each step's exit code is checked instead.
$ErrorActionPreference = 'Continue'
Set-Location -Path $PSScriptRoot
$RepoName = 'dc-cre-tracker'
$AppName  = 'dc-cre-tracker'
$Group    = 'cre-tracker-rg'
$Region   = 'eastus2'

function Say($msg) { Write-Host ""; Write-Host "==> $msg" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)." } }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') }
function Need($cmd, $id) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    Say "Installing $id (a Windows prompt may ask for permission)"
    winget install --id $id -e --accept-source-agreements --accept-package-agreements
    Refresh-Path
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$id installed, but '$cmd' isn't on the PATH yet. Close this window and run the script again." }
  }
}

try {
  # 1. Tools
  Say "Step 1 of 5: checking Git, GitHub CLI and Azure CLI"
  Need 'git' 'Git.Git'
  Need 'gh'  'GitHub.cli'
  Need 'az'  'Microsoft.AzureCLI'

  # 2. GitHub sign-in
  Say "Step 2 of 5: signing in to GitHub"
  gh auth status 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "A browser window will open. Copy the one-time code shown below, paste it on GitHub, and approve."
    gh auth login --hostname github.com --git-protocol https --web
    Check 'GitHub sign-in'
  }
  gh auth setup-git | Out-Null
  $GhUser = (gh api user --jq .login).Trim(); Check 'Reading your GitHub username'
  $GhId   = (gh api user --jq .id).Trim()
  $GhName = (gh api user --jq '.name // .login').Trim()
  Write-Host "Signed in to GitHub as $GhUser"

  # 3. Local repository
  Say "Step 3 of 5: preparing the repository"
  if (-not (git config --global user.name))  { git config --global user.name  "$GhName" }
  if (-not (git config --global user.email)) { git config --global user.email "$GhId+$GhUser@users.noreply.github.com" }
  if (Test-Path deploy-workflow.yml) {
    New-Item -ItemType Directory -Force -Path .github\workflows | Out-Null
    Move-Item deploy-workflow.yml .github\workflows\deploy.yml -Force
  }
  if (-not (Test-Path .github\workflows\deploy.yml)) { throw "The publishing workflow file (.github\workflows\deploy.yml) is missing." }
  if (-not (Test-Path .git)) { git init -b main | Out-Null; Check 'git init' }
  git add -A; Check 'git add'
  git diff --cached --quiet
  if ($LASTEXITCODE -ne 0) { git commit -m "Update DC CRE Tracker website" | Out-Null; Check 'git commit' }
  gh repo view "$GhUser/$RepoName" 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) {
    gh repo create $RepoName --public --source . --remote origin --description "DC Metro commercial real estate tracker"
    Check 'Creating the GitHub repository'
  } elseif (-not (git remote 2>$null | Select-String -Quiet '^origin$')) {
    git remote add origin "https://github.com/$GhUser/$RepoName.git"; Check 'git remote add'
  }

  # 4. Azure
  Say "Step 4 of 5: creating the free Azure Static Web App"
  az account show 2>$null | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "A browser window will open for you to sign in to Azure."
    az login | Out-Null; Check 'Azure sign-in'
  }
  # (no parentheses in az arguments: az.cmd passes them through cmd.exe, which breaks)
  $subIds = @(az account list --query "[].id" -o tsv | Where-Object { $_ -and $_.Trim() })
  if ($subIds.Count -eq 0) {
    az logout 2>$null | Out-Null   # so the next run asks which Microsoft account to use
    throw "Your Azure account has no subscription yet. Sign up for one (Azure for Students, if your JMU email qualifies, or the free account), then run this script again."
  }
  az provider register --namespace Microsoft.Web --wait | Out-Null
  az group create --name $Group --location $Region -o none; Check 'Creating the resource group'
  az staticwebapp show --name $AppName --resource-group $Group -o none 2>$null
  if ($LASTEXITCODE -ne 0) {
    # Student subscriptions only allow some regions, so try each region that offers Static Web Apps.
    $created = $false
    foreach ($loc in @('centralus','eastus2','westus2','westeurope','eastasia')) {
      Write-Host "Trying region $loc ..."
      az staticwebapp create --name $AppName --resource-group $Group --location $loc --sku Free -o none
      if ($LASTEXITCODE -eq 0) { $created = $true; Write-Host "Created in $loc."; break }
    }
    if (-not $created) { throw "Azure didn't allow a Static Web App in any region on this subscription." }
  }
  $token = az staticwebapp secrets list --name $AppName --resource-group $Group --query "properties.apiKey" -o tsv
  Check 'Reading the deployment key'
  $token | gh secret set AZURE_STATIC_WEB_APPS_API_TOKEN --repo "$GhUser/$RepoName"
  Check 'Saving the deployment key to GitHub'
  Remove-Variable token

  # 5. Publish
  Say "Step 5 of 5: uploading the code and publishing the site"
  git ls-remote --exit-code --heads origin main 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) {
    # bring in the weekly data refreshes GitHub saved since the last upload
    git pull --rebase origin main; Check 'Downloading the latest data from GitHub'
  }

  # Refresh the economic data from this PC (FRED blocks GitHub's servers but not home internet)
  Say "Refreshing FRED, GSA and Zillow data from this computer"
  $py = $null
  foreach ($c in @("$HOME\anaconda3\python.exe",'py','python')) {
    if (Get-Command $c -ErrorAction SilentlyContinue) { $py = $c; break }
  }
  if ($py) {
    & $py scripts\update_fred.py
    & $py scripts\update_gsa.py
    & $py scripts\update_zillow.py
    git add site/data
    git diff --cached --quiet
    if ($LASTEXITCODE -ne 0) { git commit -m "Data refresh from local PC" | Out-Null; Check 'Saving the refreshed data' }
  } else {
    Write-Host "Python wasn't found, so the data wasn't refreshed. The site will still publish." -ForegroundColor Yellow
  }
  git push -u origin main; Check 'git push'
  Start-Sleep -Seconds 8
  $runId = (gh run list --repo "$GhUser/$RepoName" --workflow deploy.yml --limit 1 --json databaseId --jq '.[0].databaseId')
  if ($runId) { gh run watch $runId --repo "$GhUser/$RepoName" --exit-status; Check 'Publishing' }

  $site = az staticwebapp show --name $AppName --resource-group $Group --query defaultHostname -o tsv
  Say "Done!"
  Write-Host "Website:    https://$site" -ForegroundColor Green
  Write-Host "Repository: https://github.com/$GhUser/$RepoName" -ForegroundColor Green
  Start-Process "https://$site"
}
catch {
  Write-Host ""
  Write-Host "Setup stopped: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "Fix the issue (or send this message to Claude) and run the script again. Finished steps are skipped."
}
Write-Host ""
Read-Host "Press Enter to close this window"
