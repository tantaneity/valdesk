# valdesk

A desktop companion for VALORANT, built for myself. Party controls, store with night market, ranked history, weekly missions. Tauri 2 on the outside, React inside, a thin Rust layer talking to the Riot Client.

Two ways in. On the Windows PC where VALORANT runs, there's no login at all: the app reads the Riot Client lockfile, asks the local client for fresh tokens and calls the same `pd` and `glz` endpoints the game uses. Anywhere else, hit "Sign in with Riot". That opens Riot's real login page in a separate window (the app never sees your password), grabs the tokens from the redirect and keeps the session cookie in the webview store. Expired tokens get refreshed by replaying the same page in a hidden window.

Riot only keeps your last hundred or so matches, so the app copies them into a local SQLite file (raw match JSON included) every time it connects. On top of that sit two reads. A hidden MMR guess: compare what wins pay with what losses cost over your last 30 rated games, then simulate a couple thousand futures to say how many games the next division is away. And a tilt check that splits your ranked games into sessions and asks whether you win less after a loss streak or deep into a night (a tiny logistic regression, nothing fancier).

The saved JSON also gets replayed round by round. Who died first, who was last alive, what each team bought, whether a teammate punished your killer within five seconds. That turns into a Stats tab (attack vs defense, opening duels, eco and full buy win rates, clutches, multikills, kills per weapon, KAST, an ACS form line) and, inside a match, a round strip, KAST per player and your duels against each opponent.

No game and no login? Demo data, built from real skins, cards and ranks. That's also what a plain browser gets.

```
npm install
npm run tauri dev     desktop app: Riot Client if it is up, else saved Riot login
npm run dev           browser preview with demo data
cargo test            run from src-tauri: parsing, match summaries, round stats, MMR and tilt math
```

Static content (skins, cards, ranks, maps) comes from [valorant-api.com](https://valorant-api.com).

Heads up: these are unofficial endpoints. Riot changes them without notice and doesn't endorse any of this. Nothing here touches gameplay. The live lobby card shows ranks and recent form like other trackers do, and players who hide their name in the client stay hidden.
