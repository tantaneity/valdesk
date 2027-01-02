use std::collections::HashSet;
use std::path::Path;

use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::{Deserialize, Serialize};

use crate::match_details::{MatchInfo, PlayerLine};

const COMPETITIVE_QUEUE: &str = "competitive";

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS matches (
    match_id TEXT PRIMARY KEY,
    started_at INTEGER NOT NULL,
    length_ms INTEGER NOT NULL,
    queue_id TEXT NOT NULL,
    map_id TEXT NOT NULL,
    season_id TEXT NOT NULL,
    is_ranked INTEGER NOT NULL,
    details_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS matches_started_at ON matches(started_at);
CREATE TABLE IF NOT EXISTS match_players (
    match_id TEXT NOT NULL REFERENCES matches(match_id),
    puuid TEXT NOT NULL,
    team_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    competitive_tier INTEGER NOT NULL,
    score INTEGER NOT NULL,
    rounds_played INTEGER NOT NULL,
    kills INTEGER NOT NULL,
    deaths INTEGER NOT NULL,
    assists INTEGER NOT NULL,
    damage INTEGER NOT NULL,
    headshots INTEGER NOT NULL,
    bodyshots INTEGER NOT NULL,
    legshots INTEGER NOT NULL,
    first_kills INTEGER NOT NULL,
    first_deaths INTEGER NOT NULL,
    won INTEGER NOT NULL,
    rounds_won INTEGER NOT NULL,
    rounds_lost INTEGER NOT NULL,
    PRIMARY KEY (match_id, puuid)
);
CREATE INDEX IF NOT EXISTS match_players_puuid ON match_players(puuid);
CREATE TABLE IF NOT EXISTS rank_updates (
    match_id TEXT NOT NULL,
    puuid TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    map_id TEXT NOT NULL,
    season_id TEXT NOT NULL,
    tier_before INTEGER NOT NULL,
    tier_after INTEGER NOT NULL,
    rr_before INTEGER NOT NULL,
    rr_after INTEGER NOT NULL,
    rr_earned INTEGER NOT NULL,
    afk_penalty INTEGER NOT NULL,
    is_placement INTEGER NOT NULL,
    PRIMARY KEY (match_id, puuid)
);
CREATE INDEX IF NOT EXISTS rank_updates_puuid_time ON rank_updates(puuid, started_at);
CREATE TABLE IF NOT EXISTS accounts (
    puuid TEXT PRIMARY KEY,
    login_profile TEXT,
    game_name TEXT NOT NULL DEFAULT '',
    tag_line TEXT NOT NULL DEFAULT '',
    card_id TEXT NOT NULL DEFAULT '',
    last_used_at INTEGER NOT NULL
);
";

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct RankUpdate {
    #[serde(rename = "MatchID")]
    pub match_id: String,
    #[serde(rename = "MapID")]
    pub map_id: String,
    #[serde(rename = "SeasonID")]
    pub season_id: String,
    pub match_start_time: i64,
    pub tier_before_update: i64,
    pub tier_after_update: i64,
    pub ranked_rating_before_update: i64,
    pub ranked_rating_after_update: i64,
    pub ranked_rating_earned: i64,
    #[serde(rename = "AFKPenalty", default)]
    pub afk_penalty: i64,
    #[serde(default)]
    pub is_placement_match: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchRow {
    pub match_id: String,
    pub puuid: String,
    pub team_id: String,
    pub started_at: i64,
    pub length_ms: i64,
    pub queue_id: String,
    pub map_id: String,
    pub agent_id: String,
    pub competitive_tier: i64,
    pub score: i64,
    pub rounds_played: i64,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
    pub damage: i64,
    pub headshots: i64,
    pub bodyshots: i64,
    pub legshots: i64,
    pub first_kills: i64,
    pub first_deaths: i64,
    pub won: bool,
    pub rounds_won: i64,
    pub rounds_lost: i64,
    pub rr_earned: Option<i64>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Teammate {
    pub puuid: String,
    pub games: i64,
    pub wins: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerCard {
    pub card_id: String,
    pub title_id: String,
    pub account_level: i64,
    pub level_border_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RankedGame {
    pub started_at: i64,
    pub won: bool,
    pub is_draw: bool,
    pub tier_after: i64,
    pub rr_earned: Option<i64>,
    pub rr_after: Option<i64>,
    pub is_placement: bool,
    pub had_afk_penalty: bool,
}

pub(crate) fn sql_error(error: rusqlite::Error) -> String {
    format!("database: {error}")
}

pub struct Database {
    pub(crate) connection: Connection,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(directory) = path.parent() {
            std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
        }
        let connection = Connection::open(path).map_err(sql_error)?;
        connection.execute_batch(SCHEMA).map_err(sql_error)?;
        Ok(Self { connection })
    }

    pub fn open_read_only(path: &Path) -> Result<Self, String> {
        let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(sql_error)?;
        Ok(Self { connection })
    }

    pub fn local_time(&self, millis: i64) -> Result<String, String> {
        self.connection
            .query_row(
                "SELECT strftime('%Y-%m-%d %H:%M', ?1 / 1000, 'unixepoch', 'localtime')",
                params![millis],
                |row| row.get(0),
            )
            .map_err(sql_error)
    }

    pub fn known_match_ids(&self) -> Result<HashSet<String>, String> {
        let mut statement = self.connection.prepare("SELECT match_id FROM matches").map_err(sql_error)?;
        let ids = statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(sql_error)?
            .collect::<Result<HashSet<_>, _>>()
            .map_err(sql_error)?;
        Ok(ids)
    }

    pub fn ranked_match_ids_without_details(&self, puuid: &str) -> Result<Vec<String>, String> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT match_id FROM rank_updates
                 WHERE puuid = ?1 AND match_id NOT IN (SELECT match_id FROM matches)
                 ORDER BY started_at DESC",
            )
            .map_err(sql_error)?;
        let ids = statement
            .query_map([puuid], |row| row.get::<_, String>(0))
            .map_err(sql_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(sql_error)?;
        Ok(ids)
    }

    pub fn save_match(&mut self, info: &MatchInfo, players: &[PlayerLine], details_json: &str) -> Result<(), String> {
        let transaction = self.connection.transaction().map_err(sql_error)?;
        transaction
            .execute(
                "INSERT OR REPLACE INTO matches
                 (match_id, started_at, length_ms, queue_id, map_id, season_id, is_ranked, details_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    info.match_id,
                    info.game_start_millis,
                    info.game_length_millis,
                    info.queue_id,
                    info.map_id,
                    info.season_id,
                    info.is_ranked,
                    details_json
                ],
            )
            .map_err(sql_error)?;
        for line in players {
            transaction
                .execute(
                    "INSERT OR REPLACE INTO match_players
                     (match_id, puuid, team_id, agent_id, competitive_tier, score, rounds_played, kills, deaths,
                      assists, damage, headshots, bodyshots, legshots, first_kills, first_deaths, won, rounds_won,
                      rounds_lost)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
                    params![
                        info.match_id,
                        line.puuid,
                        line.team_id,
                        line.agent_id,
                        line.competitive_tier,
                        line.score,
                        line.rounds_played,
                        line.kills,
                        line.deaths,
                        line.assists,
                        line.damage,
                        line.headshots,
                        line.bodyshots,
                        line.legshots,
                        line.first_kills,
                        line.first_deaths,
                        line.won,
                        line.rounds_won,
                        line.rounds_lost
                    ],
                )
                .map_err(sql_error)?;
        }
        transaction.commit().map_err(sql_error)
    }

    pub fn save_rank_updates(&mut self, puuid: &str, updates: &[RankUpdate]) -> Result<usize, String> {
        let transaction = self.connection.transaction().map_err(sql_error)?;
        let mut inserted = 0;
        for update in updates {
            inserted += transaction
                .execute(
                    "INSERT OR IGNORE INTO rank_updates
                     (match_id, puuid, started_at, map_id, season_id, tier_before, tier_after, rr_before, rr_after,
                      rr_earned, afk_penalty, is_placement)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                    params![
                        update.match_id,
                        puuid,
                        update.match_start_time,
                        update.map_id,
                        update.season_id,
                        update.tier_before_update,
                        update.tier_after_update,
                        update.ranked_rating_before_update,
                        update.ranked_rating_after_update,
                        update.ranked_rating_earned,
                        update.afk_penalty,
                        update.is_placement_match
                    ],
                )
                .map_err(sql_error)?;
        }
        transaction.commit().map_err(sql_error)?;
        Ok(inserted)
    }

    fn query_match_rows(&self, filter: &str, parameters: impl rusqlite::Params) -> Result<Vec<MatchRow>, String> {
        let sql = format!(
            "SELECT m.match_id, p.puuid, p.team_id, m.started_at, m.length_ms, m.queue_id, m.map_id, p.agent_id,
                    p.competitive_tier, p.score, p.rounds_played, p.kills, p.deaths, p.assists, p.damage, p.headshots,
                    p.bodyshots, p.legshots, p.first_kills, p.first_deaths, p.won, p.rounds_won, p.rounds_lost,
                    r.rr_earned
             FROM match_players p
             JOIN matches m ON m.match_id = p.match_id
             LEFT JOIN rank_updates r ON r.match_id = p.match_id AND r.puuid = p.puuid
             {filter}"
        );
        let mut statement = self.connection.prepare(&sql).map_err(sql_error)?;
        let rows = statement
            .query_map(parameters, |row| {
                Ok(MatchRow {
                    match_id: row.get(0)?,
                    puuid: row.get(1)?,
                    team_id: row.get(2)?,
                    started_at: row.get(3)?,
                    length_ms: row.get(4)?,
                    queue_id: row.get(5)?,
                    map_id: row.get(6)?,
                    agent_id: row.get(7)?,
                    competitive_tier: row.get(8)?,
                    score: row.get(9)?,
                    rounds_played: row.get(10)?,
                    kills: row.get(11)?,
                    deaths: row.get(12)?,
                    assists: row.get(13)?,
                    damage: row.get(14)?,
                    headshots: row.get(15)?,
                    bodyshots: row.get(16)?,
                    legshots: row.get(17)?,
                    first_kills: row.get(18)?,
                    first_deaths: row.get(19)?,
                    won: row.get(20)?,
                    rounds_won: row.get(21)?,
                    rounds_lost: row.get(22)?,
                    rr_earned: row.get(23)?,
                })
            })
            .map_err(sql_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(sql_error)?;
        Ok(rows)
    }

    pub fn list_matches(&self, puuid: &str, limit: i64) -> Result<Vec<MatchRow>, String> {
        self.query_match_rows("WHERE p.puuid = ?1 ORDER BY m.started_at DESC LIMIT ?2", params![puuid, limit])
    }

    pub fn list_queue_matches(&self, puuid: &str, queue_id: &str, limit: i64) -> Result<Vec<MatchRow>, String> {
        self.query_match_rows(
            "WHERE p.puuid = ?1 AND m.queue_id = ?2 ORDER BY m.started_at DESC LIMIT ?3",
            params![puuid, queue_id, limit],
        )
    }

    pub fn scoreboard(&self, match_id: &str) -> Result<Vec<MatchRow>, String> {
        self.query_match_rows("WHERE p.match_id = ?1 ORDER BY p.team_id, p.score DESC", params![match_id])
    }

    pub fn match_details_json(&self, match_id: &str) -> Result<Option<String>, String> {
        self.connection
            .query_row("SELECT details_json FROM matches WHERE match_id = ?1", params![match_id], |row| row.get(0))
            .optional()
            .map_err(sql_error)
    }

    pub fn read_match_details<T>(
        &self,
        puuid: &str,
        queue_id: Option<&str>,
        read: impl Fn(&str) -> Result<T, String>,
    ) -> Result<Vec<T>, String> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT m.details_json FROM matches m JOIN match_players p ON p.match_id = m.match_id
                 WHERE p.puuid = ?1 AND (?2 IS NULL OR m.queue_id = ?2) ORDER BY m.started_at DESC",
            )
            .map_err(sql_error)?;
        let mut rows = statement.query(params![puuid, queue_id]).map_err(sql_error)?;
        let mut results = Vec::new();
        while let Some(row) = rows.next().map_err(sql_error)? {
            let document: String = row.get(0).map_err(sql_error)?;
            results.push(read(&document)?);
        }
        Ok(results)
    }

    pub fn teammates(&self, puuid: &str, queue_id: &str, min_games: i64) -> Result<Vec<Teammate>, String> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT other.puuid, COUNT(*), SUM(me.won) FROM match_players me
                 JOIN matches m ON m.match_id = me.match_id
                 JOIN match_players other
                   ON other.match_id = me.match_id AND other.team_id = me.team_id AND other.puuid != me.puuid
                 WHERE me.puuid = ?1 AND m.queue_id = ?2
                 GROUP BY other.puuid HAVING COUNT(*) >= ?3
                 ORDER BY COUNT(*) DESC",
            )
            .map_err(sql_error)?;
        let rows = statement
            .query_map(params![puuid, queue_id, min_games], |row| {
                Ok(Teammate { puuid: row.get(0)?, games: row.get(1)?, wins: row.get(2)? })
            })
            .map_err(sql_error)?;
        rows.collect::<Result<Vec<_>, _>>().map_err(sql_error)
    }

    pub fn player_card(&self, puuid: &str) -> Result<Option<PlayerCard>, String> {
        self.connection
            .query_row(
                "SELECT json_extract(j.value, '$.playerCard'), json_extract(j.value, '$.playerTitle'),
                        json_extract(j.value, '$.accountLevel'), json_extract(j.value, '$.preferredLevelBorder')
                 FROM match_players p
                 JOIN matches m ON m.match_id = p.match_id, json_each(m.details_json, '$.players') j
                 WHERE p.puuid = ?1 AND json_extract(j.value, '$.subject') = p.puuid
                 ORDER BY m.started_at DESC
                 LIMIT 1",
                params![puuid],
                |row| {
                    Ok(PlayerCard {
                        card_id: row.get(0)?,
                        title_id: row.get(1)?,
                        account_level: row.get(2)?,
                        level_border_id: row.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(sql_error)
    }

    pub fn ranked_games(&self, puuid: &str) -> Result<Vec<RankedGame>, String> {
        let mut statement = self
            .connection
            .prepare(
                "SELECT m.started_at, p.won, COALESCE(r.tier_after, p.competitive_tier), r.rr_earned, r.rr_after,
                        COALESCE(r.is_placement, 0), COALESCE(r.afk_penalty, 0), p.rounds_won = p.rounds_lost
                 FROM match_players p
                 JOIN matches m ON m.match_id = p.match_id
                 LEFT JOIN rank_updates r ON r.match_id = p.match_id AND r.puuid = p.puuid
                 WHERE p.puuid = ?1 AND m.queue_id = ?2
                 UNION ALL
                 SELECT r.started_at, r.rr_earned > 0, r.tier_after, r.rr_earned, r.rr_after, r.is_placement,
                        r.afk_penalty, 0
                 FROM rank_updates r
                 WHERE r.puuid = ?1 AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.match_id = r.match_id)
                 ORDER BY 1 ASC",
            )
            .map_err(sql_error)?;
        let games = statement
            .query_map(params![puuid, COMPETITIVE_QUEUE], |row| {
                Ok(RankedGame {
                    started_at: row.get(0)?,
                    won: row.get(1)?,
                    tier_after: row.get(2)?,
                    rr_earned: row.get(3)?,
                    rr_after: row.get(4)?,
                    is_placement: row.get(5)?,
                    had_afk_penalty: row.get::<_, i64>(6)? != 0,
                    is_draw: row.get(7)?,
                })
            })
            .map_err(sql_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(sql_error)?;
        Ok(games)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLAYER: &str = "player-a";

    fn insert_match(database: &Database, match_id: &str, started_at: i64, card_id: &str) {
        let details = format!(
            r#"{{"players":[{{"subject":"other","playerCard":"x"}},{{"subject":"{PLAYER}","playerCard":"{card_id}","playerTitle":"title","accountLevel":134,"preferredLevelBorder":"border"}}]}}"#
        );
        database
            .connection
            .execute(
                "INSERT INTO matches VALUES (?1, ?2, 0, 'competitive', 'map', 'season', 1, ?3)",
                params![match_id, started_at, details],
            )
            .unwrap();
        database
            .connection
            .execute(
                "INSERT INTO match_players VALUES (?1, ?2, 'Blue', 'agent', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 13, 5)",
                params![match_id, PLAYER],
            )
            .unwrap();
    }

    #[test]
    fn should_read_card_from_latest_match_when_player_has_several() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        insert_match(&database, "old", 1, "old-card");
        insert_match(&database, "new", 2, "new-card");
        let card = database.player_card(PLAYER).unwrap().unwrap();
        assert_eq!(card.card_id, "new-card");
        assert_eq!(card.account_level, 134);
        assert_eq!(card.level_border_id.as_deref(), Some("border"));
    }

    #[test]
    fn should_mark_draw_when_both_teams_won_the_same_rounds() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        insert_match(&database, "won", 1, "card");
        insert_match(&database, "tied", 2, "card");
        database
            .connection
            .execute("UPDATE match_players SET won = 0, rounds_won = 15, rounds_lost = 15 WHERE match_id = 'tied'", [])
            .unwrap();
        let games = database.ranked_games(PLAYER).unwrap();
        assert_eq!(games.iter().map(|game| game.is_draw).collect::<Vec<_>>(), vec![false, true]);
    }

    #[test]
    fn should_read_but_not_write_when_app_keeps_database_open() {
        let folder = std::env::temp_dir().join(format!("valdesk-read-only-{}", std::process::id()));
        let path = folder.join("test.sqlite3");
        let writer = Database::open(&path).unwrap();
        insert_match(&writer, "first", 1, "card");
        let reader = Database::open_read_only(&path).unwrap();
        insert_match(&writer, "second", 2, "card");
        assert_eq!(reader.list_queue_matches(PLAYER, "competitive", 10).unwrap().len(), 2);
        assert!(reader.connection.execute("DELETE FROM matches", []).is_err());
        drop((reader, writer));
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn should_return_none_when_player_is_unknown() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        assert!(database.player_card(PLAYER).unwrap().is_none());
    }

    fn insert_line(database: &Database, match_id: &str, puuid: &str, team_id: &str) {
        database
            .connection
            .execute(
                "INSERT INTO match_players VALUES (?1, ?2, ?3, 'agent', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 13, 5)",
                params![match_id, puuid, team_id],
            )
            .unwrap();
    }

    #[test]
    fn should_list_only_same_team_players_seen_often_enough_when_reading_teammates() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        for (match_id, started_at) in [("m1", 1), ("m2", 2), ("m3", 3)] {
            insert_match(&database, match_id, started_at, "card");
            insert_line(&database, match_id, "foe", "Red");
        }
        insert_line(&database, "m1", "mate", "Blue");
        insert_line(&database, "m2", "mate", "Blue");
        insert_line(&database, "m3", "stranger", "Blue");
        let teammates = database.teammates(PLAYER, COMPETITIVE_QUEUE, 2).unwrap();
        assert_eq!(teammates, vec![Teammate { puuid: "mate".to_string(), games: 2, wins: 2 }]);
    }

    #[test]
    fn should_read_only_requested_mode_when_player_has_several() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        insert_match(&database, "ranked", 1, "card");
        insert_match(&database, "casual", 2, "card");
        insert_line(&database, "ranked", "mate", "Blue");
        insert_line(&database, "casual", "mate", "Blue");
        database.connection.execute("UPDATE matches SET queue_id = 'hurm' WHERE match_id = 'casual'", []).unwrap();
        assert_eq!(database.read_match_details(PLAYER, Some("hurm"), |_| Ok(())).unwrap().len(), 1);
        assert_eq!(database.teammates(PLAYER, "hurm", 1).unwrap()[0].games, 1);
        assert!(database.read_match_details(PLAYER, Some("unrated"), |_| Ok(())).unwrap().is_empty());
        assert_eq!(database.read_match_details(PLAYER, None, |_| Ok(())).unwrap().len(), 2);
    }

    #[test]
    fn should_list_ranked_games_newest_first_when_details_are_missing() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        insert_match(&database, "saved", 3, "card");
        for (match_id, puuid, started_at) in
            [("saved", PLAYER, 3), ("older", PLAYER, 1), ("newer", PLAYER, 2), ("foreign", "other", 2)]
        {
            database
                .connection
                .execute(
                    "INSERT INTO rank_updates VALUES (?1, ?2, ?3, 'map', 'season', 1, 1, 0, 0, 0, 0, 0)",
                    params![match_id, puuid, started_at],
                )
                .unwrap();
        }
        assert_eq!(database.ranked_match_ids_without_details(PLAYER).unwrap(), ["newer", "older"]);
    }
}
