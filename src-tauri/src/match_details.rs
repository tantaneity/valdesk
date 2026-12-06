use std::collections::HashMap;

use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchDetails {
    pub match_info: MatchInfo,
    pub players: Vec<Player>,
    pub teams: Vec<Team>,
    #[serde(default)]
    pub round_results: Vec<RoundResult>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchInfo {
    pub match_id: String,
    pub map_id: String,
    pub game_length_millis: i64,
    pub game_start_millis: i64,
    #[serde(rename = "queueID")]
    pub queue_id: String,
    pub is_ranked: bool,
    pub season_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Player {
    pub subject: String,
    pub team_id: String,
    pub character_id: String,
    #[serde(default)]
    pub competitive_tier: i64,
    pub stats: Option<PlayerStats>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlayerStats {
    pub score: i64,
    pub rounds_played: i64,
    pub kills: i64,
    pub deaths: i64,
    pub assists: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    pub team_id: String,
    pub won: bool,
    pub rounds_won: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundResult {
    #[serde(default)]
    pub player_stats: Vec<RoundPlayerStats>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundPlayerStats {
    pub subject: String,
    #[serde(default)]
    pub kills: Vec<RoundKill>,
    #[serde(default)]
    pub damage: Vec<DamageEvent>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundKill {
    pub round_time: i64,
    pub killer: String,
    pub victim: String,
}

#[derive(Deserialize)]
pub struct DamageEvent {
    pub damage: i64,
    pub headshots: i64,
    pub bodyshots: i64,
    pub legshots: i64,
}

#[derive(Debug, Default, PartialEq, Clone)]
pub struct PlayerLine {
    pub puuid: String,
    pub team_id: String,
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
}

fn add_round_stats(lines: &mut HashMap<String, PlayerLine>, round: &RoundResult) {
    for stats in &round.player_stats {
        if let Some(line) = lines.get_mut(&stats.subject) {
            for event in &stats.damage {
                line.damage += event.damage;
                line.headshots += event.headshots;
                line.bodyshots += event.bodyshots;
                line.legshots += event.legshots;
            }
        }
    }
    let opening_kill = round
        .player_stats
        .iter()
        .flat_map(|stats| &stats.kills)
        .min_by_key(|kill| kill.round_time);
    if let Some(kill) = opening_kill {
        if let Some(killer) = lines.get_mut(&kill.killer) {
            killer.first_kills += 1;
        }
        if let Some(victim) = lines.get_mut(&kill.victim) {
            victim.first_deaths += 1;
        }
    }
}

pub fn summarize_players(details: &MatchDetails) -> Vec<PlayerLine> {
    let total_rounds = details.round_results.len() as i64;
    let mut lines: HashMap<String, PlayerLine> = details
        .players
        .iter()
        .map(|player| {
            let stats = player.stats.as_ref();
            let team = details.teams.iter().find(|team| team.team_id == player.team_id);
            let rounds_won = team.map_or(0, |team| team.rounds_won);
            let line = PlayerLine {
                puuid: player.subject.clone(),
                team_id: player.team_id.clone(),
                agent_id: player.character_id.to_lowercase(),
                competitive_tier: player.competitive_tier,
                score: stats.map_or(0, |stats| stats.score),
                rounds_played: stats.map_or(0, |stats| stats.rounds_played),
                kills: stats.map_or(0, |stats| stats.kills),
                deaths: stats.map_or(0, |stats| stats.deaths),
                assists: stats.map_or(0, |stats| stats.assists),
                won: team.is_some_and(|team| team.won),
                rounds_won,
                rounds_lost: (total_rounds - rounds_won).max(0),
                ..PlayerLine::default()
            };
            (player.subject.clone(), line)
        })
        .collect();
    for round in &details.round_results {
        add_round_stats(&mut lines, round);
    }
    let mut ordered: Vec<PlayerLine> = lines.into_values().collect();
    ordered.sort_by(|left, right| right.score.cmp(&left.score));
    ordered
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{
        "matchInfo": {"matchId": "m1", "mapId": "/Game/Maps/Ascent/Ascent", "gameLengthMillis": 1000,
            "gameStartMillis": 5, "queueID": "competitive", "isRanked": true, "seasonId": "s1"},
        "players": [
            {"subject": "me", "teamId": "Blue", "characterId": "ABC", "competitiveTier": 19,
             "stats": {"score": 300, "roundsPlayed": 2, "kills": 2, "deaths": 1, "assists": 0}},
            {"subject": "foe", "teamId": "Red", "characterId": "DEF", "competitiveTier": 18,
             "stats": {"score": 100, "roundsPlayed": 2, "kills": 1, "deaths": 2, "assists": 1}}
        ],
        "teams": [{"teamId": "Blue", "won": true, "roundsWon": 2}, {"teamId": "Red", "won": false, "roundsWon": 0}],
        "roundResults": [
            {"playerStats": [
                {"subject": "me", "kills": [{"roundTime": 9000, "killer": "me", "victim": "foe"}],
                 "damage": [{"damage": 150, "headshots": 1, "bodyshots": 2, "legshots": 0}]},
                {"subject": "foe", "kills": [{"roundTime": 4000, "killer": "foe", "victim": "me"}],
                 "damage": [{"damage": 140, "headshots": 0, "bodyshots": 3, "legshots": 1}]}
            ]},
            {"playerStats": [
                {"subject": "me", "kills": [{"roundTime": 2000, "killer": "me", "victim": "foe"}],
                 "damage": [{"damage": 160, "headshots": 2, "bodyshots": 0, "legshots": 0}]}
            ]}
        ]
    }"#;

    fn line_for<'a>(lines: &'a [PlayerLine], puuid: &str) -> &'a PlayerLine {
        lines.iter().find(|line| line.puuid == puuid).unwrap()
    }

    #[test]
    fn should_sum_damage_and_shots_across_rounds() {
        let details: MatchDetails = serde_json::from_str(SAMPLE).unwrap();
        let lines = summarize_players(&details);
        let me = line_for(&lines, "me");
        assert_eq!((me.damage, me.headshots, me.bodyshots, me.legshots), (310, 3, 2, 0));
    }

    #[test]
    fn should_credit_opening_duel_to_earliest_kill_of_each_round() {
        let details: MatchDetails = serde_json::from_str(SAMPLE).unwrap();
        let lines = summarize_players(&details);
        let me = line_for(&lines, "me");
        let foe = line_for(&lines, "foe");
        assert_eq!((me.first_kills, me.first_deaths), (1, 1));
        assert_eq!((foe.first_kills, foe.first_deaths), (1, 1));
    }

    #[test]
    fn should_mark_winner_and_round_score_when_team_won() {
        let details: MatchDetails = serde_json::from_str(SAMPLE).unwrap();
        let lines = summarize_players(&details);
        let me = line_for(&lines, "me");
        assert!(me.won);
        assert_eq!((me.rounds_won, me.rounds_lost, me.agent_id.as_str()), (2, 0, "abc"));
        assert!(!line_for(&lines, "foe").won);
    }
}
