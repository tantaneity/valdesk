# valdesk

Desktop VALORANT tracker. Builds for Windows and macOS are in [Releases](../../releases).

Sign in with your Riot account and you get the live match (ranks of both teams in agent select and in game), your profile with rank history and an RR chart, every match stored locally with round by round stats (sides, first duels, economy, clutches, trades, KAST), the store with your wishlist and past rotations, and a loadout editor with presets. Look up anyone by Name#TAG too. The app updates itself.

Like it? [Buy me a coffee on Ko-fi](https://ko-fi.com/tantaneity).

![Live](docs/screenshots/live.png)
![Profile](docs/screenshots/profile.png)
![Stats](docs/screenshots/stats.png)
![Match](docs/screenshots/match.png)
![Matches](docs/screenshots/matches.png)
![Store](docs/screenshots/store.png)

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
