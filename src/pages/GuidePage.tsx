export function GuidePage() {
  return (
    <>
      <h1>Guide</h1>
      <div className="card guide stack" id="getting-started">
        <h2>Getting started</h2>
        <p className="small ink2" style={{ margin: 0 }}>
          First time here? Do these once, in order. The app gets everything through intervals.icu (free), which links to Garmin, Wahoo, Hammerhead, COROS and other devices, so most of the setup happens there.
        </p>
        <ol>
          <li>
            <b>Create an intervals.icu account</b> at <a href="https://intervals.icu" target="_blank" rel="noreferrer">intervals.icu</a> (free).
          </li>
          <li>
            <b>Connect your bike computer or watch to intervals.icu</b> (intervals.icu → Settings, under the connections for each brand):
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              <li>
                <b>Garmin:</b> connect your Garmin account and turn on <b>Sync activities</b>, <b>Download wellness</b> (HRV, resting HR, sleep) and <b>Upload planned workouts</b>. Rides and overnight data come in, and the app’s workouts land on your Garmin calendar and device.
              </li>
              <li>
                <b>Wahoo, Hammerhead (Karoo), COROS, Polar, Suunto, Zwift:</b> connect the account the same way so rides sync in automatically, and turn on sending planned workouts where your brand offers it.
              </li>
              <li>
                <b>iGPSport:</b> in the international <b>iGPSPORT Ride</b> app, connect intervals.icu (it links directly) so your completed rides sync across.
              </li>
              <li>
                <b>Bryton and others without a direct link:</b> have the device app upload to Dropbox and connect that in intervals.icu, or upload ride files (.fit) under Activities → Upload.
              </li>
              <li>
                <b>Strava:</b> you can connect it in intervals.icu, but Strava doesn’t let intervals.icu pass those rides on to other apps, so rides that only come from Strava show in intervals.icu yet reach this app (and the team leaderboard) without time, power or load. Connect your device directly (above) and keep Strava for sharing.
              </li>
              <li>
                <b>Peloton:</b> there’s no direct link. Use the free <a href="https://github.com/philosowaffle/peloton-to-garmin" target="_blank" rel="noreferrer">peloton-to-garmin</a> tool to copy your Peloton rides into Garmin Connect, which then syncs them to intervals.icu with full data. Peloton’s own Strava sharing has the Strava problem above.
              </li>
              <li>
                <b>Recovery data</b> (HRV, resting HR, sleep) comes from a Garmin watch, or from Oura, Whoop, Polar and similar if you connect them under intervals.icu’s wellness settings. Without it the plan still works, just without daily readiness.
              </li>
              <li>Wear your watch overnight. Readiness needs about a week of nights; your HRV baseline settles over a few weeks.</li>
            </ul>
          </li>
          <li>
            <b>Check your numbers in intervals.icu</b> → Settings → Cycling: FTP, threshold heart rate, max HR and weight. Workout targets come from these (the app falls back on intervals.icu’s estimated FTP).
          </li>
          <li>
            <b>Connect this app:</b> in intervals.icu → Settings → Developer Settings, copy your <b>API key</b> and <b>athlete ID</b> (looks like i12345). Paste them in this app under <a href="#/settings">Settings → intervals.icu</a> (or on the login screen, if you see one), tap <b>Test connection</b>, then <b>Sync now</b>. Also in intervals.icu → Settings, under <b>Apps</b>, set <b>Who can access your data using apps</b> to <b>Coaches</b>, so your coach can see your data through this app (the team leaderboard, readiness and sending you workouts).
          </li>
          <li>
            <b>Choose your sport</b> in <a href="#/settings">Settings → Your sport</a>. Everyone starts on <b>Cycling</b> (a bike plan with lifting and mobility), so most riders can leave it. Running, Run + bike and Triathlon split your weekly hours across sports and need your threshold run pace (and swim CSS for triathlon); the app uses intervals.icu’s values if you’ve set them there. Picking a running or triathlon goal event on the Season page switches this for you.
          </li>
          <li>
            <b>Set your goal and races</b> on the <a href="#/season">Season</a> page: your goal event (name, date, type), other races with A/B/C priority, and any time off. The whole season is planned backwards from these. Leave periodization, intensity distribution and loading on <b>Auto</b> and the app picks them for you (it shows what it picked and why), or choose your own.
          </li>
          <li>
            <b>Set your usual week</b> in <a href="#/settings">Settings → Your usual week</a>: hours you can train, days you can’t, regular group rides and your longest ride. Add a usual <b>Ride at</b> / <b>Lift at</b> time to each day and every new week’s workouts land at that time on intervals.icu, Garmin and your phone calendar (a team ride’s own start time wins on its day). Every new week starts from this; change a single week with <b>Edit this week</b> / <b>Edit next week</b> on the Week tab.
          </li>
          <li>
            <b>Strength and mobility</b> (optional): on the <a href="#/strength">Strength</a> page, choose how often you lift and when you want mobility sessions.
          </li>
          <li>
            <b>Check your training preferences</b> in <a href="#/settings">Settings → Training preferences</a>. The defaults suit most riders:
            <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
              <li><b>Long ride day:</b> Auto puts it on your day with the most time, or pick Saturday or Sunday.</li>
              <li><b>Minimum rest days / week:</b> 0, 1 (default) or 2 full days off.</li>
              <li><b>Workout targets:</b> Power (% FTP) if you have a power meter or smart trainer, Heart rate if you don’t.</li>
              <li><b>Easy rides indoors:</b> turn on if your easy days are on a trainer or rollers, for Zone 2 Intervals instead of steady Zone 2.</li>
              <li><b>Max fitness ramp:</b> how fast fitness (CTL) may rise per week; 5–8 is typical, lower is safer.</li>
              <li><b>FTP override:</b> leave empty to use intervals.icu’s FTP; only fill it in if that number is wrong and you can’t fix it there.</li>
            </ul>
          </li>
          <li>
            <b>Join the team:</b> add your coach in intervals.icu → Settings → Coaches, with permission to edit your calendar. Their workouts and team rides then reach you, and your team’s leaderboard appears on the <a href="#/team">Team</a> tab once your coach next opens the app. Only your coach and your teammates see your team’s standings.
          </li>
          <li>
            <b>Coaches, set up your team:</b> connect this app with your own intervals.icu key (steps above). Once your riders have added you as their coach, open the app: it builds your team from intervals.icu and shares the leaderboard privately with each rider through a hidden note in their calendar (30 Dec 2099; please don’t delete it). It refreshes every few hours whenever you open the app, and your riders’ own rides always show up live. To keep it updated even when you don’t open the app, set up a team-dashboard GitHub Action with your coach API key (optional).
          </li>
          <li>
            <b>Other devices:</b> your settings, races, week edits and journal are saved to a hidden note on your intervals.icu calendar (31 Dec 2099; please don’t delete it), so logging in on another phone or computer picks them up. <a href="#/settings">Settings → Sync across devices</a> also has the option to let your coach see your journal.
          </li>
          <li>
            <b>Your phone calendar</b> (optional): <a href="#/settings">Settings → Your calendar app</a> has a link to subscribe to in Google, Apple or Outlook Calendar, so your workouts, races, team rides and meetings show up there.
          </li>
        </ol>
        <h3 style={{ margin: '4px 0 0' }}>Then, every day</h3>
        <ul>
          <li>Open the <a href="#/week">Week</a> tab. Today’s workout and the rest of the week are already planned and sent to intervals.icu and your Garmin; sync your device to get them.</li>
          <li>Ride. Once your ride syncs, today’s card shows what you did with a <b>Review workout</b> button, and the rest of the week adjusts.</li>
          <li>Can’t do the plan? Open the day to swap, shorten, move or skip it, or tap <b>Easier</b> / <b>Shorter</b>. Feeling sick? Check in as sick and the plan rests you.</li>
          <li>Riding at a different time today? Open the day and change its <b>Ride start time</b> or <b>Lift start time</b> (or <b>Clear time</b> for all-day). It only changes that day.</li>
        </ul>
        <h3 style={{ margin: '4px 0 0' }}>Also worth knowing</h3>
        <ul>
          <li><b>Race days:</b> open a race on the Week tab and set its start time for a warm-up, fuelling and start timeline. Afterwards, log your place and how it went; the <a href="#/season">Season</a> page keeps your race results with your fitness and form on the day.</li>
          <li><b>Indoor or outdoor:</b> in Edit this week, set Riding to Indoor or Outdoor (or leave it on Either), and change any single day on its card in the Week tab. Outdoor days get the long ride and longer steady Zone 2; indoor days get slightly shorter rides, Zone 2 Intervals to break up the trainer, and long rides capped at 3 hours. The plan also prefers to rest on an indoor day so your outdoor days get ridden.</li>
          <li><b>Today card:</b> the card at the top of the Week tab is coloured by how hard the session is (blue easy, green tempo, amber threshold, red VO2max) and shows the duration and main-set watts. Tap Yesterday to see what you did, or Tomorrow for what’s next. Short on time? Tap <i>I have less time</i>, pick how long you’ve got, and today’s workout and the rest of the week re-plan.</li>
          <li><b>Length of your own workouts:</b> after you type a session (or a whole week) in the <a href="#/library">Library</a>, change its minutes before you add it, or later with <i>Set length</i> on the day’s card. Shorter trims easy riding first, then intervals; longer adds easy riding.</li>
          <li><b>Readiness score:</b> the big number under the Today card, with bars for the last 7 mornings, so you can see if recovery is trending up or down.</li>
          <li><b>Goal FTP and race-day fitness:</b> on <a href="#/progress">Progress</a>, set a goal FTP to see how far along you are, plus your fitness now and what it should be on your goal race day if you follow the plan. Below it: your FTP over the last year, the last 14 days of sessions, durability on rides over 2 hours, and (under Training load) time in each zone compared with the split your plan is aiming for.</li>
          <li><b>Fuelling:</b> rides that need it show a 🍌 chip with carbs and bottles; the numbers are also at the top of the workout’s fuelling note.</li>
          <li><b>FTP test reminder:</b> when your FTP looks out of date, a card on the Week tab offers to schedule a test on a fresh day.</li>
          <li><b>Rest weeks:</b> <a href="#/progress">Progress</a> → Training load shows when your last rest week was, and flags it if one is overdue. Any 7 easy days in a row count (say Thursday to Wednesday), not just a Monday–Sunday week, and the plan restarts its loading cycle from them.</li>
          <li><b>Goal time (optional):</b> on <a href="#/season">Season</a> → Goal, add a finishing time for your goal event. <b>Running:</b> the app predicts your race time from your threshold pace (Riegel’s formula), says whether you’re on track and what threshold pace the goal needs, and race-pace runs use your goal pace (or a step toward it while it’s out of reach). <b>Cycling:</b> add the distance to see the average speed needed; there’s no prediction because the course matters too much. <b>Triathlon:</b> set a total, or each split (swim, T1, bike, T2, run); swim and run are checked against your CSS and threshold pace, and with a total only, it works out the bike split you’d need. It shows on Season, on Progress and on race day.</li>
          <li><b>Minimum effort:</b> on <a href="#/season">Season</a> → Goal, switch <b>Approach</b> from “Best result” to “Minimum effort” to get the least training that gets you ready for your event, even when you have more time (a few hours a week, built around one quality session and one long session; extra easy volume goes first). With a goal time and a prediction (running, and triathlon swim and run), the hours follow how far you are from your goal and how fast your predicted time is actually dropping: falling behind adds hours, being on track or ahead trims them. It never uses more than the hours you make available.</li>
          <li><b>Maintain fitness:</b> pick “Maintain fitness (minimum effort)” as your event type (under No event) to keep the fitness you have with as little training as possible, indefinitely: about 40% of your last 8 weeks’ hours (at least 2 h), with two hard sessions a week kept, the same steady week with no build phases or tapers. Studies of reduced training found fitness holds for months like this as long as the intensity stays. Pick an event any time to start building again.</li>
          <li><b>Privacy:</b> see <a href="#/privacy">Privacy & terms</a> for what’s stored where and who sees it. Settings → Remove my app data clears the app’s data from this browser and your intervals.icu calendar.</li>
          <li><b>Showing the app to someone:</b> <a href="#/settings">Settings</a> → Demo mode opens an example rider and team in this tab, or copy the demo link to share. Your own data and keys aren’t loaded and nothing is sent to intervals.icu; press Exit demo to go back.</li>
          <li><b>Questions about your plan:</b> every workout on intervals.icu ends with a “Why:” line explaining the plan’s choice, so Claude (with the intervals.icu connector) can answer questions about it.</li>
        </ul>
      </div>
      <h2 style={{ margin: '20px 0 8px' }}>How the plan works</h2>
      <div className="card guide stack">
        <h2>Every morning</h2>
        <ul>
          <li>Garmin → intervals.icu delivers last night’s HRV, resting HR and sleep, plus your rides and lifts.</li>
          <li>Readiness compares your <b>7-day HRV average</b> (ln rMSSD) with a ~60-day personal baseline. The normal range is baseline ± 0.5 SD — the “smallest worthwhile change” approach used in HRV-guided cycling studies. A single bad morning matters less than a suppressed average.</li>
          <li>A sustained rise in resting HR, short sleep, very negative form (TSB), a fast fitness ramp and your own check-in all count. HRV down <i>and</i> resting HR up together is the strongest signal.</li>
          <li>Green: train as planned. Amber: first day easy, ~10% less volume, key sessions move later. Red: two easy days, one fewer quality session, ~25% less volume. Sick: rest.</li>
        </ul>

        <h2>Every week</h2>
        <ul>
          <li>You set your hours, the days you can’t train, group rides, races, or a workout you want on a given day.</li>
          <li>The phase of your season decides the session menu and how much of your available time to use (recovery weeks ~60%, taper ~65%, race week ~45%).</li>
          <li><b>Time off:</b> the days before a break of 5+ days are full loading days, and the last ride before it is a big aerobic day (long Zone 2 with tempo late on), because the break is the recovery. The first two days back are easy riding only.</li>
          <li>Group rides and races count as quality sessions, so fewer intervals get added around them.</li>
          <li>Quality sessions are placed to avoid back-to-back hard days (except in a deliberate HIT-block week), the long ride goes on your day with the most time and grows ~25% at most beyond your recent longest ride, and you get at least one full rest day.</li>
          <li>Easy days are genuinely easy. Leftover time extends key sessions with Zone 2, and a ramp-rate guard trims easy volume if fitness (CTL) would rise faster than your limit.</li>
          <li>Interval sessions progress through levels (more time in zone) across each phase, start conservatively if you haven’t done intensity recently, and step down when readiness is amber/red.</li>
        </ul>

        <h2>Ideas borrowed from the best training apps</h2>
        <ul>
          <li><b>Progression levels (TrainerRoad):</b> each energy system (endurance, tempo, sweet spot, threshold, VO2max, anaerobic) has a 1-10 level built from the sustained efforts intervals.icu detects in your rides. Every workout has a level on the same scale and is labelled Achievable / Productive / Stretch for you. Levels fade slowly when you don’t train a system.</li>
          <li><b>Post-ride feel & RPE (JOIN, TrainerRoad):</b> tell the app how hard a ride felt (or log RPE in intervals.icu). “Easy” nudges that level up, “All out” or “Couldn’t finish” nudges it down.</li>
          <li><b>Missed sessions & swaps (JOIN):</b> a key session you missed in the last 3 days is rescheduled as the next quality session. Group rides you swap in count as intensity.</li>
          <li><b>Smart alternatives (JOIN, Garmin, TrainerRoad):</b> every ride offers Easier / Harder / Shorter / same-focus / endurance-instead swaps that respect your levels.</li>
          <li><b>Training Load Focus & Training Status (Garmin):</b> your last 4 weeks split into low aerobic / high aerobic / anaerobic load against the target for your phase. A shortage steers which sessions get picked. A one-word status (Productive, Maintaining, Peaking, Recovery, Strained, Overreaching, Unproductive, Detraining) sums up whether the training is working.</li>
          <li><b>Readiness factors (Garmin Training Readiness / HRV Status):</b> HRV Balanced/Unbalanced/Low, resting HR, form zone and sleep shown as separate factors.</li>
          <li><b>Compliance colours (TrainingPeaks):</b> last 7 days planned vs done. Green 80-120%, yellow 50-80 / 120-150%, orange beyond that, red missed.</li>
          <li><b>Performance Management Chart with projection (TrainingPeaks) and form zones (intervals.icu):</b> fitness/fatigue continue into the planned week, and form is shaded High risk / Optimal / Grey / Fresh / Transition.</li>
          <li><b>Power profile & rider type (JOIN, Wahoo 4DP, TrainingPeaks):</b> 5 s / 1 min / 5 min / FTP estimated from intervals.icu’s power-duration model. Your limiter is favoured when a phase offers a choice.</li>
          <li><b>Aerobic decoupling & efficiency factor (TrainingPeaks, intervals.icu):</b> a check on whether your aerobic base is ready for more intensity, which also nudges long-ride volume in base.</li>
          <li><b>Workout files (TrainingPeaks, JOIN):</b> download any session as a Zwift .zwo, or send the week to intervals.icu so it lands on your Garmin.</li>
        </ul>

        <h2>FTP estimate & “am I improving?”</h2>
        <ul>
          <li><b>Estimated FTP</b> blends three sources: intervals.icu eFTP (your power-duration curve), your best recent effort (the effort behind intervals.icu’s per-ride power model, or a long detected interval), and a sub-maximal heart-rate estimate, power at your LTHR. Agreement between them sets the confidence. If your FTP setting is ≥3% off, the app suggests a new value.</li>
          <li><b>Conditions-adjusted efficiency:</b> heart rate at a given power rises with heat, indoors (less cooling), with ride duration (cardiac drift) and changes with fatigue. A regression of heart rate on power + temperature + indoor + form (TSB) + duration + time, fitted to your own rides, separates those effects. The time term is your real fitness trend (watts gained per month at the same heart rate), so a heatwave or a block of trainer rides doesn’t look like lost fitness.</li>
          <li><b>Verdict</b> combines eFTP change, adjusted efficiency, best efforts vs the previous 6 weeks and aerobic decoupling. It feeds the Training Status (rising load with falling performance shows as Unproductive).</li>
        </ul>

        <h2>Behaviour journal & baselines</h2>
        <ul>
          <li>Log what happened the evening before an odd reading: alcohol (1-2 or 3+ drinks), late meal, late caffeine, travel/jet lag, altitude, heat/sauna, illness, vaccination, disturbed sleep, stress, a late hard workout.</li>
          <li><b>Baseline</b> (your normal range) reflects typical nights. Transient, external perturbations are excluded: alcohol (dose-dependent drop in nocturnal HRV and rise in sleeping HR, with heavier intake affecting a second night), circadian disruption, acute hypoxia, heat, digestion, the immune response, and illness.</li>
          <li><b>7-day trend</b> asks whether training fatigue is building. Transient confounders are excluded, but <b>illness, disturbed sleep and stress are kept</b> because they genuinely reduce what you can absorb. Stress and late workouts are never excluded from the baseline: they’re real, recurring load.</li>
          <li>The tagged morning still counts: you’re told the low reading is explained, with only a small readiness penalty. A journal “Sick” entry acts like a sick check-in.</li>
          <li>After a few entries, the journal shows your personal effect of each behaviour (e.g. HRV −20%, resting HR +4 bpm the morning after 3+ drinks).</li>
        </ul>

        <h2>Library & exports</h2>
        <ul>
          <li>54 workouts covering recovery, endurance, tempo, sweet spot, threshold, VO2max (30/15, 30/30, 4×4, 4×8, pyramids, microbursts, fast-start), anaerobic (1- and 2-minute repeats, Tabata), sprints, race simulations (crit, road race, breakaway, climbing, TT, gravel, XC/CX starts), durability rides, tests (ramp, 20-min, 8-min, CP 3+12, sprint), openers and warm-ups. Most scale across levels and durations.</li>
          <li>Any workout, picked from the library or recommended in your plan, can be: added to your plan on any date (the week re-plans around it), sent to intervals.icu (which syncs to Garmin Connect, Wahoo and Zwift), downloaded as a <b>Garmin .FIT</b> workout (copy to <code>Garmin/NewFiles</code> over USB), a <b>Zwift .zwo</b>, an <b>.MRC</b> file for other indoor apps, or copied as intervals.icu text.</li>
        </ul>

        <h2>Team (coach view)</h2>
        <ul>
          <li>Each rider’s Team tab reads the team from a hidden note in their own intervals.icu calendar, written by the coach’s app (every few hours when the coach opens it) or by a team-dashboard GitHub Action (around the clock), so it works without any server and only the coach’s riders can see it. It has everything the dashboard has: team tiles, a sortable leaderboard (volume, fitness, form, eFTP, best power with ★ PRs), rider drill-downs (weekly hours, fitness/fatigue/form, latest rides), hours by rider, recent PRs and the activity feed.</li>
          <li><b>Added:</b> a VO2max estimate per rider (5-min power from their 3- and 12-min bests via a critical-power model → ACSM cycling equation), staleness risk, and form zones. With your coach API key, “Load detailed metrics” also pulls each rider’s wellness and activities for training-load buckets (low aerobic / high aerobic / anaerobic), HRV-based readiness, training status and their Garmin VO2max.</li>
          <li><b>Staleness</b> is the classic term for the flat, overreached state that precedes overtraining. Foster showed that monotonous loading (high mean ÷ SD of daily load) multiplied by load (“strain”) precedes illness and staleness. The score adds chronically deep fatigue, no top-end stimulus for 3+ weeks, inactivity, stalled power despite rising load, and suppressed HRV / elevated resting HR. From team.json alone, daily load is back-calculated exactly from the fatigue (ATL) series.</li>
        </ul>

        <h2>Privacy</h2>
        <ul>
          <li>Your data stays in this browser and your own intervals.icu account; the app has no database, analytics or tracking. Your coach sees what intervals.icu shares with coaches, and teammates see the team standings (not your HRV, sleep, readiness or journal).</li>
          <li>Settings → Remove my app data deletes what the app saved. Full details, and the terms of use (the app isn’t medical advice), are on <a href="#/privacy">Privacy & terms</a>.</li>
        </ul>

        <h2>Macro periodization options</h2>
        <ul>
          <li><b>Auto (default):</b> you don’t have to choose. Auto uses Block at 10+ h a week, Reverse for a long event (gran fondo, gravel, ultra, long triathlon) on under 7 h a week, and Traditional otherwise. It adds HRV guidance if you record HRV most nights. Loading is 2:1 from about age 45 (at 6+ h a week), 4:1 under 6 h a week, and 3:1 otherwise. It only looks at things that change slowly, so the structure doesn’t flip as the race gets closer; <a href="#/season">Season</a> shows what it picked and why. Pick a model yourself any time to override it.</li>
          <li><b>Traditional (linear):</b> prep → base (Zone 2 + tempo/sweet spot) → build (threshold + VO2max) → peak (race-specific) → taper. 3:1 load:recovery by default.</li>
          <li><b>Block:</b> 4-week accumulation blocks (volume + threshold) alternating with transmutation blocks that open with a HIT week of 4-5 VO2max sessions followed by weeks with one HIT session — the structure Rønnestad and colleagues found superior to evenly distributed intensity in trained cyclists.</li>
          <li><b>Reverse:</b> intensity first while volume is limited, then longer rides, sweet spot and durability work closer to the event.</li>
          <li><b>HRV-guided:</b> traditional phases, but a suppressed HRV average means no intensity that day (Javaloyes et al.). Best if you re-check each morning.</li>
        </ul>

        <h2>Intensity distribution</h2>
        <ul>
          <li>Both polarized and pyramidal distributions work; elite endurance athletes spend most time below LT1 either way. A 2024 meta-analysis found polarized training superior for VO2peak (especially in highly trained athletes), but not for other performance outcomes.</li>
          <li>“Auto” uses pyramidal in base and shifts toward polarized as competition nears (a pattern supported by Filipas et al. 2022), and switches to a sweet-spot-heavy approach if you have under ~6 h/week, where more intensity per hour pays off.</li>
        </ul>

        <h2>Workouts used</h2>
        <ul>
          <li><b>VO2max:</b> 30/15 short intervals (Rønnestad), 4×8 min (Seiler), classic 3-5 min intervals, fast-start intervals, 40/20s.</li>
          <li><b>Threshold:</b> 2×20-style progressions, over-unders, threshold with surges.</li>
          <li><b>Aerobic:</b> Zone 2 endurance, tempo, sweet spot, durability rides with efforts in the final hour.</li>
          <li><b>Specific:</b> crit simulation, climbing threshold, TT efforts in aero position, gravel race sim, anaerobic 1-min repeats, sprints, race openers.</li>
        </ul>

        <h2>Taper</h2>
        <ul>
          <li>7 days for short events (crit, XC, CX), ~10 for road/TT/hill climb, up to 14 for long gravel/ultra. Volume drops 40-60% while intensity and session frequency stay — the meta-analytic recipe (Bosquet et al. 2007). Openers the day before; rest two days out.</li>
        </ul>

        <h2>Strength</h2>
        <ul>
          <li>Anatomical adaptation → max strength (heavy, 4-6 reps) in base → strength-power with jumps in early build → one short heavy maintenance session per week in late build/peak → nothing heavy in the final week.</li>
          <li>Lift on hard-ride days (ride first, lift later) to keep easy days easy; never heavy legs the day before key sessions.</li>
        </ul>

        <h2>Fueling</h2>
        <ul>
          <li>30-60 g carbs/h for moderate rides over ~75 min, 60-90 g/h for longer or harder rides, and up to 90-120 g/h on long hard days if you have trained your gut with glucose+fructose products.</li>
        </ul>

        <p className="small muted">This app gives evidence-informed suggestions, not medical advice. If you’re ill, injured or have a heart condition, talk to a professional before training hard.</p>
      </div>

      <div className="card guide">
        <h2 style={{ marginBottom: 8 }}>Key references</h2>
        <ul className="refs">
          <li>Seiler S, Kjerland GØ (2006). Quantifying training intensity distribution in elite endurance athletes. Scand J Med Sci Sports.</li>
          <li>Stöggl T, Sperlich B (2014). Polarized training has greater impact on key endurance variables than threshold, high intensity, or high volume training. Front Physiol.</li>
          <li>Oliveira PS et al. (2024). Is polarized training superior to other training intensity distribution models? A systematic review and meta-analysis. Sports Med.</li>
          <li>Filipas L et al. (2022). Effects of 16 weeks of pyramidal and polarized training intensity distributions in well-trained endurance runners. Scand J Med Sci Sports.</li>
          <li>Seiler S et al. (2013). Adaptations to aerobic interval training: interactive effects of exercise intensity and total work duration. Scand J Med Sci Sports.</li>
          <li>Rønnestad BR et al. (2014). Block periodization of high-intensity aerobic intervals provides superior training effects in trained cyclists. Scand J Med Sci Sports.</li>
          <li>Rønnestad BR et al. (2015, 2020). Short (30/15) intervals vs effort-matched long intervals in well-trained and elite cyclists. Scand J Med Sci Sports.</li>
          <li>Javaloyes A et al. (2019). Training prescription guided by heart-rate variability in cycling. Int J Sports Physiol Perform.</li>
          <li>Plews DJ et al. (2013). Training adaptation and heart rate variability in elite endurance athletes: opening the door to effective monitoring. Sports Med.</li>
          <li>Bosquet L et al. (2007). Effects of tapering on performance: a meta-analysis. Med Sci Sports Exerc.</li>
          <li>Maunder E et al. (2021). The importance of “durability” in the physiological profiling of endurance athletes. Sports Med.</li>
          <li>Rønnestad BR, Mujika I (2014). Optimizing strength training for running and cycling endurance performance: a review. Scand J Med Sci Sports.</li>
          <li>Vikmoen O et al. (2016). Strength training improves cycling performance, fractional utilization of VO2max and cycling economy in female cyclists. Scand J Med Sci Sports.</li>
          <li>Rønnestad BR et al. (2010). In-season strength maintenance training increases well-trained cyclists’ performance. Eur J Appl Physiol.</li>
          <li>Helgerud J et al. (2007). Aerobic high-intensity intervals improve VO2max more than moderate training. Med Sci Sports Exerc.</li>
          <li>Tabata I et al. (1996). Effects of moderate-intensity endurance and high-intensity intermittent training on anaerobic capacity and VO2max. Med Sci Sports Exerc.</li>
          <li>Pietilä J et al. (2018). Acute effect of alcohol intake on cardiovascular autonomic regulation during the first hours of sleep in a large real-world sample of Finnish employees. JMIR Ment Health.</li>
          <li>Altini M, Plews D (2021). What is behind changes in resting heart rate and heart rate variability? A large-scale analysis of longitudinal measurements acquired in free-living. Sensors.</li>
          <li>Foster C (1998). Monitoring training in athletes with reference to overtraining syndrome. Med Sci Sports Exerc.</li>
          <li>American College of Sports Medicine. ACSM’s Guidelines for Exercise Testing and Prescription — metabolic equation for leg cycling.</li>
          <li>Impellizzeri FM et al. (2020). Acute:chronic workload ratio: conceptual issues and fundamental pitfalls. Int J Sports Physiol Perform. (Why this app uses CTL ramp rate, not ACWR.)</li>
        </ul>
      </div>
    </>
  );
}
