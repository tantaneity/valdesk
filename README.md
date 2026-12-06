# valdesk

A desktop companion for VALORANT, built for myself. Party controls, store with night market, ranked history, weekly missions. Tauri 2 on the outside, React inside, a thin Rust layer talking to the Riot Client.

No login screen. The app reads the Riot Client lockfile, asks the local client for fresh tokens and calls the same `pd` and `glz` endpoints the game uses. So it only works on the Windows PC where VALORANT is running. Anywhere else (or in a plain browser) it falls back to demo data, which is how the UI gets built on a Mac.

```
npm install
npm run tauri dev     desktop app, live data if the Riot Client is up
npm run dev           browser preview with demo data
cargo test            run from src-tauri, covers lockfile and log parsing
```

Static content (skins, cards, ranks, maps) comes from [valorant-api.com](https://valorant-api.com).

Heads up: these are unofficial endpoints. Riot changes them without notice and doesn't endorse any of this. Nothing here touches gameplay, and opponent scouting is deliberately out of scope.
