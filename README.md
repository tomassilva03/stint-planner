# Nightstint

A web app for planning iRacing endurance races, solo or as a team. It replaces the
Sassy Enduro Manager spreadsheet: stint timing from fuel and lap time, time-of-day and
per-driver pace, driver availability, live actual-end updates, fair share, the
save-a-stop calculator, strategy notes and driver change checklists.

## Just use it

Open `Stint Planner.html` (next to this folder) in Chrome, Edge or Firefox. No install needed.
Plans are saved in that browser. Use **Plans → Export plan** to back one up or send it
to a teammate, and **Plans → Import plan** to load it.

## Run the source locally

Needs Node.js 18 or newer.

```bash
cd app
npm install
npm run dev        # opens on http://localhost:5173
npm test           # checks the stint maths against the example spreadsheet
npm run build:single   # rebuilds the one-file version into dist-single/index.html
```

## How it is organised

- `src/model.ts`: the plan data model. League-only rules (safety cars, tyre set limits,
  driver time limits, minimum stops) live under `rules` and are off for special events.
- `src/engine.ts`: all the stint maths, auto-fill of stints to the flag, and auto-assign.
- `src/engine.test.ts`: reproduces the 22 stint end times of the example 24h sheet to within 1 second.
- `src/strategy/`: the race strategist. `estimator.ts` turns live laps and fuel into the current race state
  (robust pace and fuel per lap, the lap the tank runs dry, fuel margin, confidence). It only estimates;
  `replay.ts` plays a recorded or demo race through it for tests.
- `src/views/`: one file per tab (Overview, Race setup, Drivers, Availability, Stints, Notes).

## Strategy options

The Overview tab plays the race to the flag under a few fuel strategies before the start: **your plan**,
**aggressive** (every tank to the last full lap, saving fuel all race if that cuts a stop), **balanced**
(half a lap of fuel in hand at every stop) and **conservative** (a lap and a half in hand). Each runs
through the same stint maths as the plan, with its drivers, time of day, stop times and planned safety
cars, and shows laps at the flag, stops, the least fuel in hand at a stop, the fuel risk (the chance a stint
comes up short if fuel use runs 1.5% over) and the time against the recommended one: the furthest
strategy that isn't high risk.

## Maths (same as the spreadsheet)

- Laps per tank = floor(tank ÷ fuel per lap). Fuel saving uses the saving factors from Race setup.
- Stint length = laps × lap time × time-of-day factor × driver factor + pit stop (+ tyres).
- The time-of-day factor is the one for the in-sim time when the stint starts.
- Driver factor = driver lap time ÷ team average lap time.
- The last stint ends at the flag: laps = time left ÷ lap time, rounded up.
- Once you log a stint's actual end, every later stint starts from it.
- Fair share = 25% of an even split of race laps (special events only).

## During the race

Every stint shows its **expected end** (when the car should be back on track). When something
unplanned happens, press **Log event** on that stint and enter:

- **Time lost**: a repair, a long stop or a penalty, e.g. `10` for ten minutes.
- **Safety car laps**: slower and lighter on fuel, so the stint runs longer. Tick *Stop under the safety car*
  if you pitted while it was out.
- **Slower by**: seconds per lap lost to traffic or damage.
- **Actual laps** and a **note**.

The expected end and every later stint move straight away. When the car rejoins, type the **actual
end** time (or press **Now**). From then on the rest of the race is calculated from that real time.

## League rules

Switch a plan to **League** at the top, then turn rules on under Race setup → League rules:

- **Safety cars**: set how many to expect, laps per safety car, how much slower and how much less fuel
  a safety car lap is, and the time lost for a stop under the safety car. Add SC laps per stint on the
  Stints tab, or press *Spread expected safety cars*. SC laps burn less fuel, so that stint gets longer.
- **Tyre set limit**: each stop with tyres ticked fits a new set; the plan shows which set each stint
  runs on and warns from the first stint beyond the limit.
- **Driver time limits** (team): minimum and maximum total driving per driver, and a maximum time in
  the car in one go (back-to-back stints count together). Auto-assign respects the last one.
  Tick **Time in the car** to count as VSCA does: from getting in to getting out, pit stops included
  (a driver change goes to the incoming driver), and nothing after the race clock reaches zero.
- **Driver line-up** (team): fewest and most drivers, and a warning when the first stint isn't
  driven by the qualifier (named under Qualifying driver on the Notes tab).
- **Use VSCA rules** fills these in for the race length (VSCA 2027 regulations 7.1.1 and 7.2.2),
  and turns on *Fuel and tyres at the same time* under Pit stops (iRacing's IMSA branding: a tyre
  change only costs the time it outlasts the refuel).
- **League incident count**: the league's own count (VSCA 9.3) on the Race engineer tab, from the
  helper's incident points per lap: a drive-through at 10x and every 5x after, 1x off per 15 clean
  minutes, and a button to correct it from race control's message.
- **Minimum pit stops**: warns when the plan has fewer stops than required.

**Drive time** (Overview and Race engineer tabs) shows each driver's time in the car so far, by the
flag, what is still needed for the minimum and what is left before the maximum, with a running
timer for whoever is in the car and a list of every spell. With the helper running, driver changes
and stop lengths come from iRacing; otherwise they are estimated from the plan (marked ~).

**Race control** (Race engineer tab, league plans): iRacing stays green during a league's full course
yellow, so mark it by hand: *FCY* or *Short FCY*, then *Pits open*, *Pits closed* and *Green*, as race
control announces them. It is saved in the plan, so teammates see it. While the pits are closed the
pit call never says box; once they open, a stop is costed as a stop under caution; laps under yellow
stay out of the pace and fuel estimates.

## Live data from iRacing (optional)

Drivers install the **Nightstint desktop app** on the driving PC (see [desktop/README.md](desktop/README.md)).
It runs the iRacing helper in the background from the tray, and Nightstint in the browser
connects to it: each stint's actual end and laps fill in by themselves when the car leaves the
pits (and the last stint's when it takes the chequered flag), and a live strip on the Stints tab shows lap times and fuel.
Under it, **Right now** shows the estimated pace and fuel per lap against the plan, the lap the tank
runs dry, the fuel margin at the planned stop (or the flag) and how confident the estimate is. Pace and
fuel come from the current stint's green laps, ignoring odd laps, and lean on the rest of the race
until a stint has three green laps.

Below that, the strategy call says what to do now: keep the plan, pit this lap, stay out longer or save
fuel, with the time it gains, the fuel left at the stop, a confidence and the reasons. Every option is
played to the flag at the current pace and fuel use, with full-tank stints after the stop and the plan's
stop time (the safety car stop time under caution), and compared by how far the car gets before time
runs out. The plan only changes for a gain of 5 s or more, options with more than a 15% chance of running
dry are never recommended, and when the plan itself won't make its stop the call turns red.

Developers can also run the helper by hand from `helper/`; see [helper/README.md](helper/README.md).

To try all of this without iRacing, or on a Mac, pick **Demo race** from the plan menu: the website plays
a made-up 70 minute race by itself (a slower driver, a long stint, a safety car, a slow stop and a
penalty) and fills in the demo plan as it goes. The live strip switches its speed between real time,
10x and 30x (about 2.5 minutes), and the Race engineer tab shows its whole field.

### Race engineer tab

The **Race engineer** tab follows the race live: a track map with every car, the standings
(by class), the cars just ahead of and behind ours on the road, and our car's lap, gaps,
fuel and pit stops. The helper reads the whole field from iRacing and draws the track's shape
from the first clean lap the driving PC completes (saved per track, so it is there next time).

Teammates who aren't driving see the same thing remotely: the page on the PC running the helper
shares a small feed once a second on a private Supabase Realtime channel for the plan, and
anyone the plan is shared with can watch it (signed in, on a plan saved to an account).
Nothing is stored. Fuel is only known on the PC that is driving. The channel's access rules are
at the end of `supabase/schema.sql`.

## Accounts and sharing (optional)

Without this the app works exactly as before and keeps plans in your browser. With it, you sign in
(Google or an email link), your plans follow you to every device, and you can share a plan with
teammates as editor or viewer. Changes show up for everyone within a second or two.

### 1. Create the database (free)

1. Make an account at https://supabase.com and create a new project. Any region near you is fine.
2. In the project, open **SQL Editor → New query**, paste the whole of `supabase/schema.sql` and press **Run**.
3. Open **Project Settings → API** and copy the **Project URL** and the **anon public** key.
4. In this folder, copy `.env.example` to `.env.local` and paste the two values in.
5. Open **Authentication → URL Configuration** and set **Site URL** to `http://localhost:5173`.
   Add the same address under **Redirect URLs** (and later the address where you host the app).
6. Restart `npm run dev`. The **Sign in** button now works with email links.

### 2. Turn on Google sign-in

1. In https://console.cloud.google.com create a project, then **APIs & Services → Credentials →
   Create credentials → OAuth client ID → Web application**.
2. Under **Authorized redirect URIs** add `https://<your-project>.supabase.co/auth/v1/callback`
   (Supabase shows the exact address on its Google provider page).
3. Copy the client ID and secret into Supabase under **Authentication → Providers → Google** and enable it.

### 3. Let teammates in

Teammates can't reach `localhost` on your PC, so put the app online. Free options: Vercel or
Netlify. Point them at this folder, use `npm run build` as the build command and `dist` as the output
folder, and add the same two `VITE_SUPABASE_...` values as environment variables. Then add the new
address to Supabase's Redirect URLs.

To share a plan: open it, press **Save to my account**, then **Share** and add your teammate's email.
They sign in with that email and the plan appears in their list. Viewers can see everything but not
change it.

While Google sign-in is in Testing mode, Google only lets in the accounts listed under **Test users**
(Google Cloud console → Google Auth Platform → Audience), so add every teammate there. Supabase's
built-in email only sends to members of your Supabase organisation, so email sign-in doesn't work
for other teammates unless you set up your own SMTP.

### 4. Keep Supabase awake

A free Supabase project pauses after about a week without use. The **Keep Supabase awake** workflow
(`.github/workflows/supabase-keepalive.yml`) reads the database every three days so it stays on. Add
two repository secrets under **Settings → Secrets and variables → Actions**: `SUPABASE_URL` and
`SUPABASE_ANON_KEY`, the same values as on Vercel. GitHub stops scheduled workflows in a repository with
no commits for 60 days; run it once by hand from the Actions tab to turn it back on.

### Notes

- Plans you made before signing in stay on that device until you press **Save to my account**.
- If you lose connection mid-race, keep editing. Changes save automatically when you're back online.
- If two people edit the same plan at the same moment (say the driver's helper logs a stop while the pit
  wall changes the next driver), both changes are kept. Only when both change the very same value does
  the later save win.
- iRacing sign-in needs iRacing to approve this app for their login. It will be added once that's done.

## Checks and deploys

Every pull request and every push to `main` runs the checks in `.github/workflows/ci.yml` on GitHub:

- **Typecheck, test and build**: `tsc`, the Vitest tests, the normal build and the one-file build.
- **Database schema applies**: runs `supabase/schema.sql` twice on a fresh Postgres 16, so a broken or
  non-rerunnable schema change shows up before it reaches Supabase.

Run the same thing locally before pushing with `npm test && npm run build`.

Vercel does the deploying: each pull request gets its own preview link (Vercel posts it on the PR),
and merging to `main` updates https://stint-planner-three.vercel.app/. For sign-in to work on preview
links, the two `VITE_SUPABASE_...` variables must be enabled for **Preview** in Vercel, and Supabase's
Redirect URLs need `https://stint-planner-*-tomassilva03s-projects.vercel.app/**` (don't use a bare
`*.vercel.app`, which would let any Vercel site receive sign-ins).

To stop anything reaching `main` with red checks, in GitHub go to **Settings → Branches → Add branch
ruleset** (or classic rule) for `main`, require a pull request, and require the status checks
**Typecheck, test and build** and **Database schema applies**. The checks appear in the picker after
they have run once.
