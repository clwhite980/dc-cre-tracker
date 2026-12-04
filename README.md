# DC Metro Commercial Real Estate Tracker

Office, industrial, multifamily and data center stats for Washington DC, Northern Virginia and Suburban Maryland, with weekly economic data and my own weekly market commentary.

Built by Christian White (Finance, James Madison University).

## What's in this repository

| Path | What it is |
|---|---|
| `site/index.html` | The web page |
| `site/assets/` | Styling (`style.css`) and the code that draws the cards, charts and tables (`app.js`) |
| `site/data/*.json` | The numbers. `weekly`, `national`, `macro` and `cre_delinquency` refresh automatically. `office`, `industrial`, `multifamily` and `datacenter` are updated by hand each quarter. |
| `site/takes.md` | My weekly takes. Edit this file to post a new one. |
| `scripts/update_fred.py` | Downloads the latest economic data from FRED |
| `.github/workflows/deploy.yml` | Runs the data refresh every Monday and publishes the site to Azure on every change |

---

## One-time setup (about 30 minutes)

You need: a GitHub account, an Azure account, and Windows PowerShell.

### Step 1 — Install the tools (PowerShell)

Open **PowerShell** (Start menu → type "PowerShell") and run these one at a time:

```powershell
winget install --id Git.Git -e
winget install --id GitHub.cli -e
winget install --id Microsoft.AzureCLI -e
```

Then **close PowerShell and open it again** so it picks up the new tools. Check they work:

```powershell
git --version; gh --version; az --version
```

### Step 2 — Put the code on GitHub

```powershell
# Tell git who you are (use the email on your GitHub account)
git config --global user.name "Christian White"
git config --global user.email "YOUR-EMAIL@example.com"

# Sign in to GitHub (choose GitHub.com → HTTPS → Login with a web browser)
gh auth login

# Unzip the code into Documents and go into the folder
Expand-Archive "$HOME\Downloads\dc-cre-tracker.zip" -DestinationPath "$HOME\Documents\dc-cre-tracker"
cd "$HOME\Documents\dc-cre-tracker"

# Create the repository on GitHub and upload everything
git init -b main
git add .
git commit -m "First version of the DC CRE tracker"
gh repo create dc-cre-tracker --public --source . --push
```

Your code is now at `https://github.com/YOUR-USERNAME/dc-cre-tracker`.

### Step 3 — Create the website on Azure (PowerShell)

```powershell
# Sign in to Azure (a browser window opens)
az login

# Create a folder ("resource group") and a free Static Web App
az group create --name cre-tracker-rg --location eastus2
az staticwebapp create --name dc-cre-tracker --resource-group cre-tracker-rg --location eastus2 --sku Free

# Give GitHub the key it needs to publish to Azure
$token = az staticwebapp secrets list --name dc-cre-tracker --resource-group cre-tracker-rg --query "properties.apiKey" -o tsv
gh secret set AZURE_STATIC_WEB_APPS_API_TOKEN --body $token

# Publish the site now (also refreshes the economic data)
gh workflow run deploy.yml
gh run watch

# Print your website's address
az staticwebapp show --name dc-cre-tracker --resource-group cre-tracker-rg --query "defaultHostname" -o tsv
```

Open `https://<that address>` in a browser. That's your live website.

> **Prefer clicking?** Step 3 can also be done in the Azure Portal: *Create a resource → Static Web App → Plan: Free → Deployment source: **Other** → Create*. Then open the new app, click **Manage deployment token**, copy it, and in GitHub go to *Settings → Secrets and variables → Actions → New repository secret*, name it `AZURE_STATIC_WEB_APPS_API_TOKEN`, paste, save. Finally go to the **Actions** tab → *Update data and deploy* → **Run workflow**.

### Step 4 (optional) — Use your own domain

1. Buy a domain (about $10–15/year) from Namecheap, Cloudflare or Squarespace Domains.
2. In the Azure Portal, open your Static Web App → **Custom domains → Add → Custom domain on other DNS**.
3. Azure shows you a **CNAME** record to add. Add it in your domain registrar's DNS settings, then click **Validate**. Azure provides the HTTPS certificate for free.

---

## Week to week

**Post your weekly take:** on github.com, open `site/takes.md`, click the pencil icon, paste your new take at the top using the format shown in the file, and click **Commit changes**. The site updates in about 2 minutes.

**Economic data:** refreshes by itself every Monday morning. To refresh it right away: GitHub → **Actions** → *Update data and deploy* → **Run workflow**.

**Quarterly broker numbers** (CBRE, Northmarq): when new reports come out, add a row to `site/data/office.json`, `industrial.json`, `multifamily.json` or `datacenter.json` (copy an existing row and change the numbers), and commit. Keep one source per sector.

## Data and sources

- Economic data: FRED (Federal Reserve Bank of St. Louis), drawing on the U.S. Treasury, Freddie Mac, the U.S. Department of Labor, the Bureau of Labor Statistics and the Federal Reserve Board.
- Market data: headline figures from CBRE Research and Northmarq quarterly reports, credited on the page. No proprietary database (e.g. CoStar) data is published here.
- Weekly takes are my personal opinions for learning and discussion, not investment advice.
