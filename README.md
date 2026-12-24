# valdesk

Desktop VALORANT tracker. Grab it at [valdesk.app](https://valdesk.app) or straight from [Releases](../../releases).

Sign in with your Riot account and you get the live match (ranks of both teams in agent select and in game), your profile with rank history and an RR chart, every match stored locally with round by round stats (sides, first duels, economy, clutches, trades, KAST), the store with your wishlist and past rotations, and a loadout editor with presets. Pin a preset to an agent and it goes on when you lock them in. Stats are split by mode, so deathmatch never muddies your ranked numbers. Got a second account? Add it and switch from the sidebar. Look up anyone by Name#TAG too. The app updates itself.

Like it? [Buy me a coffee on Ko-fi](https://ko-fi.com/tantaneity).

Bug or idea? Ping me on [Telegram](https://t.me/instantaneity) or Discord (`consentantaneity`).

![Live](docs/screenshots/live.jpg)
![Profile](docs/screenshots/profile.jpg)
![Stats](docs/screenshots/stats.jpg)
![Match](docs/screenshots/match.jpg)
![Matches](docs/screenshots/matches.jpg)
![Store](docs/screenshots/store.jpg)

```
npm install
npm run tauri dev
git tag v0.1.1 && git push --tags     builds a release
```

Unofficial Riot endpoints, not endorsed by Riot.

## Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Committers and reviewers: [tantaneity](https://github.com/tantaneity)
Approvers: [tantaneity](https://github.com/tantaneity)

Only release builds from this repository's GitHub Actions get signed, and every one is approved by hand.

## Privacy

valdesk talks to Riot's servers with your own session to read your account, matches and store, and to save loadout changes you make. Match data lives in a local SQLite file on your machine. Item art comes from valorant-api.com, update checks go to GitHub Releases. No telemetry, no analytics, nothing sent anywhere else. Signing out clears the stored session.

## License

MIT
