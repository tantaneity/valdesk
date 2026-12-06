# valdesk

A desktop companion for VALORANT, built for myself. Party controls, store with night market, ranked history, weekly missions. Tauri 2 on the outside, React inside, a thin Rust layer talking to the Riot Client.

Two ways in. On the Windows PC where VALORANT runs, there's no login at all: the app reads the Riot Client lockfile, asks the local client for fresh tokens and calls the same `pd` and `glz` endpoints the game uses. Anywhere else, hit "Sign in with Riot". That opens Riot's real login page in a separate window (the app never sees your password), grabs the tokens from the redirect and keeps the session cookie in the webview store. Expired tokens get refreshed by replaying the same page in a hidden window.

No game and no login? Demo data, built from real skins, cards and ranks. That's also what a plain browser gets.

```
npm install
npm run tauri dev     desktop app: Riot Client if it is up, else saved Riot login
npm run dev           browser preview with demo data
cargo test            run from src-tauri, covers lockfile, log and login redirect parsing
```

Static content (skins, cards, ranks, maps) comes from [valorant-api.com](https://valorant-api.com).

Heads up: these are unofficial endpoints. Riot changes them without notice and doesn't endorse any of this. Nothing here touches gameplay, and opponent scouting is deliberately out of scope.
