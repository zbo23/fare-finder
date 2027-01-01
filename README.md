# Fare Finder

Your own free flight deals app, in the spirit of Going. On the home screen you tell it a trip to watch ("Lisbon, around May, about a week, from Hoboken"). It finds the airports around both places, then checks fares twice a day and tells you when it's a good time to book. It also shows Google Flights' own deals from those airports. It can buzz your phone when a new deal shows up.

It runs on its own, on free services: GitHub runs the checks and hosts the app. Nothing in it uses Claude.

## What it does

- **Watch tab (home screen):** "What trip should I watch for?" Type where to (a city, region or country, like `Lisbon`, `Hawaii` or `Croatia`), where from (a town or airport, or leave it empty for your home airports), roughly when (any time, certain months, or two dates) and how long. Tap **Find airports**: it lists the airports around each place, with the big ones ticked. Untick any you wouldn't use, choose 60, 100 or 150 miles, and tap **Watch this trip**. If the GitHub connection is set up (step 7), the first check starts right away.
- **Deals tab:** deals for your trips first, then Google Flights' daily deals from your airports (fares at least 25% under Google's average). Filters for "My trips only", "Nonstop" and a top price. You can hide a deal you don't care about.
- **My trips tab:** every trip you're watching, with the cheapest fare found, how it compares to usual, and an **Edit** button. **Add a trip** makes a new one. For each trip you set:
  - where you're flying to (one or more airport codes, like `HNL, OGG`)
  - which home airports you'd leave from
  - whether you come back to the same airport or a different one
  - the earliest and latest day you'd leave (or leave empty for the next 11 months)
  - the fewest and most nights
  - an optional price: "tell me about any fare under $500"
  - pause, or remove the trip when you're done with it
- **Check fares now:** runs the check right away instead of waiting for the next scheduled one (needs the GitHub connection in Settings).
- **Alerts (optional):** a push notification the first time each deal shows up, up to 5 per check, through the free ntfy app.
- **Settings tab:** phone alert setup, how the free searches are being spent and how often each trip is checked, the GitHub connection, and whether each price source is working.

## How often it checks, and the search planner

Checks run **twice a day, around 6:17 AM and 6:17 PM New York time** (an hour later in summer, since GitHub's schedule uses UTC). GitHub sometimes starts scheduled runs up to an hour late. It isn't a live, minute-by-minute watch.

A built-in planner keeps everything inside the free limits:

- **Free data first.** Aviasales fare data (Travelpayouts) is free, so it does the first pass on every trip that's due.
- **Busy trips more often, steady ones less.** A trip is checked twice a day while it's new, while its price is low, when it's within 60 days, or when its price moves a lot (swings of about 8% or more). A trip that no fares have turned up for yet is checked once a day. A trip whose price barely moves (under 3%) and is more than 4 months away is checked every 3 days. Everything else, once a day.
- **Dropping airports that don't help.** After 3 full checks, an airport that was never the cheapest and was at least 3% pricier each time (say PHL on a trip where Newark always wins) is skipped. Every trip gets a full check with all its airports once a week, in case that changes. An edited trip always gets a full check.
- **Google searches are paced.** SerpApi's free plan has 250 searches a month, and the app keeps to 200. Each check may use its fair share of what's left this month (usually 3). They go to, in order: Google's deals list from all your home airports together (1 search, once a day), a second opinion on the best new deals (skipped when the same deal was checked in the last 3 days), then asking Google what a trip usually costs, about once a week per trip. When Google says a trip's price is low right now, that also counts as a good time to book.

Settings shows all of this in plain words.

Home airports are EWR, JFK, LGA and PHL. Change them in `config.json`.

## Where prices come from

| Source | Cost | What it gives | Limits |
|---|---|---|---|
| Google Flights through SerpApi | Free plan | Google's daily deals list from your four airports, with Google's average price. Also a second opinion on your best trip deals, and now and then what a trip usually costs. | 250 searches a month on the free plan. The planner spreads at most 200 over the month. |
| Aviasales fare data through Travelpayouts | Free | Round trips and one-way fares for each trip, from real searches in the last few days. | 300 to 600 calls a minute. A check uses a few hundred calls; the app paces itself at about 6 a second and stops at 1,500 a check. |
| OurAirports | Free, public domain | The list of airports with scheduled flights, used to find the airports near a place. Refreshed once a month into `docs/data/airports.json`. | None |
| Open-Meteo and OpenStreetMap place search | Free, no key | Where a town is, when it has no airport of its own (like Hoboken). Only used when you tap Find airports. | Light personal use only |

Either one alone works. Both together work best.

**Coming back to a different airport:** the fare data only has round trips to the same airport, so a trip like PHL out and EWR back is priced as two one-way tickets added together. The app marks those "2 one-way tickets". Google's second opinion on those deals uses a real multi-city search, so it may find a single ticket that is cheaper.

**"Usual price":** for each trip it starts as the middle price across the next 12 months. After about two weeks of checks, the app's own price history counts more. So in the first couple of weeks a trip "deal" means "much cheaper than other months", and it gets sharper over time. Google's deals use Google's own average from day one.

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

### 4. Turn on the check

1. Open the **Actions** tab. If GitHub asks, allow workflows to run.
2. Click **Check fares**, then **Run workflow** to run it once now. It takes about a minute.
3. After that it runs by itself twice a day, around 6 AM and 6 PM New York time.

### 5. Turn on the app's web address

1. **Settings > Pages**.
2. Under "Build and deployment", pick **Deploy from a branch**, branch **main**, folder **/docs**, and save.
3. After a minute GitHub shows your address, like `https://YOUR-NAME.github.io/fare-finder/`.

### 6. Put it on your iPhone

1. Open that address in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**, then **Add**.
3. It now opens like an app, full screen, with its own icon.

### 7. Let the app save trips (recommended)

So that trips you add or change on your phone reach the check, give the app a GitHub token that can only touch this one repository:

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
2. In Fare Finder, open **Settings > Phone alerts**. It shows a random private topic name made on your phone; tap **Copy**. (Anyone who knows the name can read the alerts, so keep the random one.)
3. In ntfy, tap **+** and subscribe to that topic.
4. Add the same name as the `NTFY_TOPIC` secret (step 3). Settings then says "Phone alerts are on" after the next check.

## Your trips

The starter trips are examples you can edit or remove: Copenhagen in the summer, Tulum, Hawaii, the Great Barrier Reef (Cairns), Bar Harbor and Acadia, Croatia, Malta and Montenegro. Cape May is left out because no airline flies there.

Trips live in `docs/trips.json`. The app edits that file for you; you can also edit it on GitHub. Each trip looks like this:

```json
{ "id": "lisbon-may", "name": "Lisbon in May", "to": ["LIS"], "from": ["PHL"], "returnTo": ["EWR"],
  "earliest": "2027-05-01", "latest": "2027-05-31", "minNights": 6, "maxNights": 9, "maxPrice": 600, "paused": false }
```

An empty `from` means any home airport. An empty `returnTo` means the same airport you leave from. Empty dates mean the next 11 months. A trip whose last date has passed shows "Dates have passed" and is no longer checked.

Trips added from the Watch tab also keep the place names you typed (`toPlace`, `fromPlace`), so the app can show them. Each extra airport adds one free Aviasales lookup per check; the planner drops the ones that don't help. Up to about 20 trips stays well inside the free limits.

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

The check still runs in GitHub Actions (private repositories get 2,000 free minutes a month, and this uses about 40).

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
- **A new trip says "New, not checked yet":** it gets checked at the next scheduled check, or tap **Check fares now**.
- **Find airports says the airport list isn't ready:** it's built by the next check. Until then, type airport codes like `LIS`.
- **Updating the app's files:** upload a zip named `upload-….zip` (or any zip) to the top of the repository. The **Apply update** workflow unpacks it and deletes the zip. It never touches your trips, prices or history, or the workflow files.

## Files

- `docs/` the phone app (plain HTML, CSS and JavaScript). `docs/trips.json` is your trips. `docs/data/deals.json` is what the check writes.
- `scanner/` the checks (Node, no extra packages). `planner.mjs` is the search planner; `build-airports.mjs` makes the airport list.
- `state/` price history, deals already alerted, the SerpApi search count and the planner's notes (`plan.json`).
- `.github/workflows/check-fares.yml` the twice-a-day schedule. `apply-update.yml` unpacks app updates.
- `test/` automated checks and sample data.
