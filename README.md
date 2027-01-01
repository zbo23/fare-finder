# Fare Finder

Your own free flight deals app, in the spirit of Going. You tell it the trips you want to take ("Lisbon, sometime in May, 6 to 9 nights, leave from Philly, come back to Newark"), and every morning it checks fares for them from your home airports. It also shows Google Flights' own deals from those airports. It can buzz your phone when a new deal shows up.

It runs on its own, on free services: GitHub runs the daily check and hosts the app. Nothing in it uses Claude.

## What it does

- **Deals tab:** deals for your trips first, then Google Flights' daily deals from your airports (fares at least 25% under Google's average). Filters for "My trips only", "Nonstop" and a top price. You can hide a deal you don't care about.
- **My trips tab:** every trip you're watching, with the cheapest fare found, how it compares to usual, and an **Edit** button. **Add a trip** makes a new one. For each trip you set:
  - where you're flying to (one or more airport codes, like `HNL, OGG`)
  - which home airports you'd leave from
  - whether you come back to the same airport or a different one
  - the earliest and latest day you'd leave (or leave empty for the next 11 months)
  - the fewest and most nights
  - an optional price: "tell me about any fare under $500"
  - pause, or remove the trip when you're done with it
- **Check fares now:** runs the check right away instead of waiting for morning (needs the GitHub connection in Settings).
- **Alerts (optional):** a push notification for each new deal, up to 5 a day, through the free ntfy app.
- **Settings tab:** the GitHub connection, when it last checked, whether each price source is working, and how many of the free Google searches are used this month.

Home airports are EWR, JFK, LGA and PHL. Change them in `config.json`.

## Where prices come from

| Source | Cost | What it gives | Limits |
|---|---|---|---|
| Google Flights through SerpApi | Free plan | Google's daily deals list from your four airports, with Google's average price. Also a second opinion from Google on your best trip deals. | 250 searches a month on the free plan. The app uses at most 3 a day (about 90 a month) and stops itself at 200. |
| Aviasales fare data through Travelpayouts | Free | Round trips and one-way fares for each trip, from real searches in the last few days. | 300 to 600 calls a minute. The starter trips use about 60 to 100 calls a run; the app paces itself at 4 a second and stops at 1,500 a run. |

Either one alone works. Both together work best.

**Coming back to a different airport:** the fare data only has round trips to the same airport, so a trip like PHL out and EWR back is priced as two one-way tickets added together. The app marks those "2 one-way tickets". Google's second opinion on those deals uses a real multi-city search, so it may find a single ticket that is cheaper.

**"Usual price":** for each trip it starts as the middle price across the next 12 months. After about two weeks of daily checks, the app's own price history counts more. So in the first couple of weeks a trip "deal" means "much cheaper than other months", and it gets sharper over time. Google's deals use Google's own average from day one.

Always check the live price before booking. Fares move fast.

## Setup (about 25 minutes, all free)

You need a computer for setup. After that everything works from your phone.

### 1. Get the two free keys

1. **SerpApi:** sign up at serpapi.com (free plan). Copy your API key from your account dashboard.
2. **Travelpayouts:** sign up at travelpayouts.com. Open your Profile, find **API token**, and copy it.

### 2. Put the app on GitHub

1. Sign in to github.com (or make a free account).
2. Make a new repository, for example `fare-finder`.
   - **Public** is simplest, because free GitHub Pages hosting needs a public repository. Anyone who finds it could see your home airports, your trips and the fares, but not your keys or token.
   - Want it **private**? See "Private option" below.
3. Upload everything in this `flight-deals` folder to the repository, keeping the folders as they are (`docs`, `scanner`, `state`, `test`, `.github`, `config.json`, and so on). On the repository page, use **Add file > Upload files** and drag the folder contents in. The `.github` folder is hidden on a Mac; press Cmd+Shift+. in Finder to show it.

### 3. Add your keys as secrets

In the repository: **Settings > Secrets and variables > Actions > New repository secret**. Add:

- `SERPAPI_KEY` with your SerpApi key
- `TRAVELPAYOUTS_TOKEN` with your Travelpayouts token
- `NTFY_TOPIC` (optional, for alerts, see step 7)

Secrets stay hidden, even in a public repository.

### 4. Turn on the daily check

1. Open the **Actions** tab. If GitHub asks, allow workflows to run.
2. Click **Check fares**, then **Run workflow** to run it once now. It takes about a minute.
3. After that it runs by itself every morning around 6 AM New York time.

### 5. Turn on the app's web address

1. **Settings > Pages**.
2. Under "Build and deployment", pick **Deploy from a branch**, branch **main**, folder **/docs**, and save.
3. After a minute GitHub shows your address, like `https://YOUR-NAME.github.io/fare-finder/`.

### 6. Put it on your iPhone

1. Open that address in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. It now opens like an app, full screen, with its own icon.

### 7. Let the app save trips (recommended)

So that trips you add or change on your phone reach the daily check, give the app a GitHub token that can only touch this one repository:

1. On github.com: your picture > **Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token**.
2. Name it `Fare Finder`. Pick an expiration date (the app tells you when the token stops working, and you can make a new one).
3. **Repository access:** Only select repositories > pick `fare-finder`.
4. **Permissions > Repository permissions:** set **Contents** to Read and write, and **Actions** to Read and write. Leave everything else as it is.
5. Generate the token and copy it.
6. In the app: **Settings**, check the repository name (it fills in by itself on GitHub Pages), paste the token, tap **Connect**.

The token is kept only in the app's storage on your phone and is only ever sent to GitHub. If you lose your phone, delete the token on GitHub (same page as step 1).

Without a token you can still add and edit trips in the app. They stay on your phone, and the app's **Copy trips** button lets you paste them into `docs/trips.json` on GitHub yourself (open the file, tap the pencil, replace everything, commit).

### Alerts (optional)

1. Install the free **ntfy** app from the App Store.
2. Think of a long, hard-to-guess topic name, like `fares-7q2k9x-plum` (anyone who knows the name can read it, so don't use something obvious).
3. In ntfy, tap **+** and subscribe to that topic.
4. Add the same name as the `NTFY_TOPIC` secret (step 3).

## Your trips

The starter trips are examples you can edit or remove: Copenhagen in the summer, Tulum, Hawaii, the Great Barrier Reef (Cairns), Bar Harbor and Acadia, Croatia, Malta and Montenegro. Cape May is left out because no airline flies there.

Trips live in `docs/trips.json`. The app edits that file for you; you can also edit it on GitHub. Each trip looks like this:

```json
{ "id": "lisbon-may", "name": "Lisbon in May", "to": ["LIS"], "from": ["PHL"], "returnTo": ["EWR"],
  "earliest": "2027-05-01", "latest": "2027-05-31", "minNights": 6, "maxNights": 9, "maxPrice": 600, "paused": false }
```

An empty `from` means any home airport. An empty `returnTo` means the same airport you leave from. Empty dates mean the next 11 months. A trip whose last date has passed shows "Dates have passed" and is no longer checked.

Tip: each extra destination or home airport on a trip adds a few fare lookups. Four airports and up to about 15 trips stays well inside the free limits.

## Other settings

Edit `config.json` on GitHub (click the file, then the pencil icon):

- `homeAirports`: the airports you fly from. New ones show up as choices in the app's trip editor.
- `dealThreshold`: 0.75 means a fare must be 25% or more under usual. Use 0.8 for more deals, 0.65 for only big ones.
- `minDiscountPercent`: the same bar for Google's deals list.
- `defaultNights`: trip length used when a trip doesn't set one.
- `serpapi.monthlyBudget`: stays under the free 250.

## Private option

GitHub Pages on a private repository needs a paid GitHub plan. To keep the repository private for free, host the app on Cloudflare Pages instead:

1. Sign up at cloudflare.com (free), go to **Workers & Pages > Create > Pages > Connect to Git**, and pick the repository.
2. Leave the build command empty and set the output folder to `docs`.
3. Cloudflare gives you an address like `fare-finder.pages.dev` and updates it after every change.
4. In the app's Settings, type the repository name yourself (like `your-name/fare-finder`), because it can't fill it in on Cloudflare.

The daily check still runs in GitHub Actions (private repositories get 2,000 free minutes a month, and this uses about 40).

## Try it on a computer

Needs Node 20 or newer.

```
npm run demo     # fills the app with sample data
npm run serve    # then open http://localhost:8080
npm test         # runs the checks
```

To run a real check on your computer:

```
SERPAPI_KEY=... TRAVELPAYOUTS_TOKEN=... node scanner/scan.mjs
```

## If something goes wrong

- **The app says prices are old:** open the Actions tab. If a run failed, click it to see why. If GitHub paused the daily schedule (it can do that after 60 days without changes in a public repository), click **Enable workflow**.
- **Settings says a source is "not set up":** the secret is missing or misspelled. Names must match exactly.
- **Settings shows a problem with a key:** the key may have been copied wrong or expired; paste it into the secret again.
- **The app can't save trips:** the token may have expired or be missing a permission. Make a new one (step 7) and connect again. Your changes stay on the phone until then.
- **A new trip says "New, not checked yet":** it gets checked the next morning, or tap **Check fares now**.

## Files

- `docs/` the phone app (plain HTML, CSS and JavaScript). `docs/trips.json` is your trips. `docs/data/deals.json` is what the daily check writes.
- `scanner/` the daily check (Node, no extra packages).
- `state/` price history, deals already alerted, and the SerpApi search count.
- `.github/workflows/check-fares.yml` the daily schedule.
- `test/` automated checks and sample data.
