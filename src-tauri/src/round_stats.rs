use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

const TRADE_WINDOW_MS: i64 = 5000;
const REGULATION_HALF: i64 = 12;
const ECO_LOADOUT_LIMIT: i64 = 2000;
const FULL_BUY_LOADOUT: i64 = 3900;
const ATTACKER_ROLE: &str = "Attacker";
const DEFENDER_ROLE: &str = "Defender";
const WEAPON_DAMAGE: &str = "Weapon";
const MULTIKILL_SIZES: [i64; 4] = [2, 3, 4, 5];
const CLUTCH_SIZES: [i64; 5] = [1, 2, 3, 4, 5];

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MatchInfoRef {
    #[serde(default)]
    pub match_id: String,
    pub map_id: String,
    #[serde(default)]
    pub game_start_millis: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RoundDetails {
    #[serde(default)]
    pub match_info: MatchInfoRef,
    pub players: Vec<RosterEntry>,
    #[serde(default)]
    round_results: Vec<RoundOutcome>,
    #[serde(default)]
    pub kills: Vec<KillEvent>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RosterEntry {
    pub subject: String,
    pub team_id: String,
    #[serde(default)]
    pub character_id: String,
    #[serde(default)]
    pub account_level: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RoundOutcome {
    round_num: i64,
    winning_team: String,
    #[serde(default)]
    winning_team_role: String,
    #[serde(default)]
    round_result_code: String,
    #[serde(default)]
    plant_site: String,
    #[serde(default)]
    player_economies: Option<Vec<PlayerEconomy>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PlayerEconomy {
    subject: String,
    #[serde(default)]
    loadout_value: i64,
    #[serde(default)]
    remaining: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct KillEvent {
    pub round: i64,
    pub round_time: i64,
    pub killer: String,
    pub victim: String,
    #[serde(default)]
    assistants: Vec<String>,
    finishing_damage: FinishingDamage,
    #[serde(default)]
    pub victim_location: Point,
    #[serde(default)]
    pub player_locations: Vec<PlayerLocation>,
}

#[derive(Deserialize, Default, Clone, Copy)]
pub(crate) struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Deserialize)]
pub(crate) struct PlayerLocation {
    pub subject: String,
    pub location: Point,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FinishingDamage {
    damage_type: String,
    #[serde(default)]
    damage_item: String,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Attack,
    Defense,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Buy {
    Pistol,
    Eco,
    Half,
    Full,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Opening {
    MyKill,
    MyDeath,
    TeamKill,
    TeamDeath,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamEconomy {
    pub loadout: i64,
    pub bank: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoundFacts {
    pub number: i64,
    pub side: Option<Side>,
    pub won: bool,
    pub result: String,
    pub plant_site: String,
    pub kills: i64,
    pub died: bool,
    pub traded: bool,
    pub kast: bool,
    pub clutch_opponents: Option<i64>,
    pub opening: Option<Opening>,
    pub team_buy: Buy,
    pub enemy_buy: Buy,
    pub team_economy: TeamEconomy,
    pub enemy_economy: TeamEconomy,
    pub kill_items: Vec<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tally {
    pub key: String,
    pub rounds: i64,
    pub won: i64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemKills {
    pub item: String,
    pub kills: i64,
}

pub struct MatchFacts {
    pub match_id: String,
    pub map_id: String,
    pub rounds: Vec<RoundFacts>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MapSides {
    pub map_id: String,
    pub sides: Vec<Tally>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MatchKast {
    pub match_id: String,
    pub rounds: i64,
    pub kast_rounds: i64,
}

#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RoundStats {
    pub matches: i64,
    pub rounds: i64,
    pub kast_rounds: i64,
    pub deaths: i64,
    pub traded_deaths: i64,
    pub sides: Vec<Tally>,
    pub openings: Vec<Tally>,
    pub economy: Vec<Tally>,
    pub clutches: Vec<Tally>,
    pub multikills: Vec<Tally>,
    pub weapons: Vec<ItemKills>,
    pub maps: Vec<MapSides>,
    pub match_kast: Vec<MatchKast>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSummary {
    pub puuid: String,
    pub kast: f64,
    pub account_level: i64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Duel {
    pub opponent: String,
    pub kills: i64,
    pub deaths: i64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MatchRounds {
    pub rounds: Vec<RoundFacts>,
    pub players: Vec<PlayerSummary>,
    pub duels: Vec<Duel>,
}

struct RoundContext<'a> {
    teams: &'a HashMap<&'a str, &'a str>,
    my_team: &'a str,
    puuid: &'a str,
}

impl RoundContext<'_> {
    fn is_ally(&self, subject: &str) -> bool {
        self.teams.get(subject).is_some_and(|team| *team == self.my_team)
    }
}

pub(crate) fn parse(details_json: &str) -> Result<RoundDetails, String> {
    serde_json::from_str(details_json).map_err(|error| format!("Unreadable match details: {error}"))
}

fn average_economy(round: &RoundOutcome, context: &RoundContext, is_my_team: bool) -> TeamEconomy {
    let players: Vec<&PlayerEconomy> = round
        .player_economies
        .iter()
        .flatten()
        .filter(|economy| context.is_ally(&economy.subject) == is_my_team)
        .collect();
    let average = |pick: fn(&PlayerEconomy) -> i64| {
        if players.is_empty() { 0 } else { players.iter().map(|player| pick(player)).sum::<i64>() / players.len() as i64 }
    };
    TeamEconomy { loadout: average(|player| player.loadout_value), bank: average(|player| player.remaining) }
}

fn classify_buy(round: &RoundOutcome, economy: &TeamEconomy) -> Buy {
    if round.round_num == 0 || round.round_num == REGULATION_HALF {
        return Buy::Pistol;
    }
    match economy.loadout {
        value if value < ECO_LOADOUT_LIMIT => Buy::Eco,
        value if value < FULL_BUY_LOADOUT => Buy::Half,
        _ => Buy::Full,
    }
}

fn side_of(round: &RoundOutcome, won: bool) -> Option<Side> {
    let winner_attacked = match round.winning_team_role.as_str() {
        ATTACKER_ROLE => true,
        DEFENDER_ROLE => false,
        _ => return None,
    };
    Some(if winner_attacked == won { Side::Attack } else { Side::Defense })
}

fn opening_of(first: Option<&&KillEvent>, context: &RoundContext) -> Option<Opening> {
    let kill = first?;
    Some(if kill.killer == context.puuid {
        Opening::MyKill
    } else if kill.victim == context.puuid {
        Opening::MyDeath
    } else if context.is_ally(&kill.killer) {
        Opening::TeamKill
    } else {
        Opening::TeamDeath
    })
}

fn clutch_opponents(kills: &[&KillEvent], context: &RoundContext) -> Option<i64> {
    let mut allies: HashSet<&str> = HashSet::new();
    let mut enemies: HashSet<&str> = HashSet::new();
    for (subject, team) in context.teams {
        if *team == context.my_team {
            allies.insert(subject);
        } else {
            enemies.insert(subject);
        }
    }
    for kill in kills {
        allies.remove(kill.victim.as_str());
        enemies.remove(kill.victim.as_str());
        let is_last_alive = allies.len() == 1 && allies.contains(context.puuid);
        if is_last_alive && !enemies.is_empty() {
            return Some(enemies.len() as i64);
        }
        if !allies.contains(context.puuid) {
            return None;
        }
    }
    None
}

fn was_traded(kills: &[&KillEvent], context: &RoundContext) -> bool {
    let Some(death) = kills.iter().find(|kill| kill.victim == context.puuid) else {
        return false;
    };
    kills.iter().any(|kill| {
        kill.victim == death.killer
            && context.is_ally(&kill.killer)
            && kill.round_time >= death.round_time
            && kill.round_time - death.round_time <= TRADE_WINDOW_MS
    })
}

pub(crate) fn kill_item(kill: &KillEvent) -> String {
    if kill.finishing_damage.damage_type == WEAPON_DAMAGE && !kill.finishing_damage.damage_item.is_empty() {
        kill.finishing_damage.damage_item.to_lowercase()
    } else {
        kill.finishing_damage.damage_type.to_lowercase()
    }
}

fn facts_for_round(round: &RoundOutcome, all_kills: &[KillEvent], context: &RoundContext) -> RoundFacts {
    let mut kills: Vec<&KillEvent> = all_kills.iter().filter(|kill| kill.round == round.round_num).collect();
    kills.sort_by_key(|kill| kill.round_time);
    let my_kills: Vec<&&KillEvent> = kills.iter().filter(|kill| kill.killer == context.puuid).collect();
    let died = kills.iter().any(|kill| kill.victim == context.puuid);
    let assisted = kills.iter().any(|kill| kill.assistants.iter().any(|assistant| assistant == context.puuid));
    let traded = died && was_traded(&kills, context);
    let won = round.winning_team == context.my_team;
    let team_economy = average_economy(round, context, true);
    let enemy_economy = average_economy(round, context, false);
    RoundFacts {
        number: round.round_num,
        side: side_of(round, won),
        won,
        result: round.round_result_code.clone(),
        plant_site: round.plant_site.clone(),
        kills: my_kills.len() as i64,
        died,
        traded,
        kast: !my_kills.is_empty() || assisted || !died || traded,
        clutch_opponents: clutch_opponents(&kills, context),
        opening: opening_of(kills.first(), context),
        team_buy: classify_buy(round, &team_economy),
        enemy_buy: classify_buy(round, &enemy_economy),
        team_economy,
        enemy_economy,
        kill_items: my_kills.iter().map(|kill| kill_item(kill)).collect(),
    }
}

pub(crate) fn facts_for_player(details: &RoundDetails, puuid: &str) -> Vec<RoundFacts> {
    let teams: HashMap<&str, &str> =
        details.players.iter().map(|player| (player.subject.as_str(), player.team_id.as_str())).collect();
    let Some(my_team) = teams.get(puuid) else {
        return Vec::new();
    };
    let context = RoundContext { teams: &teams, my_team, puuid };
    details.round_results.iter().map(|round| facts_for_round(round, &details.kills, &context)).collect()
}

pub fn match_facts(details_json: &str, puuid: &str) -> Result<MatchFacts, String> {
    let details = parse(details_json)?;
    Ok(MatchFacts {
        rounds: facts_for_player(&details, puuid),
        match_id: details.match_info.match_id,
        map_id: details.match_info.map_id,
    })
}

fn kast_rounds<'a>(rounds: impl IntoIterator<Item = &'a RoundFacts>) -> i64 {
    rounds.into_iter().filter(|round| round.kast).count() as i64
}

fn kast_share(rounds: &[RoundFacts]) -> f64 {
    if rounds.is_empty() {
        return 0.0;
    }
    kast_rounds(rounds) as f64 / rounds.len() as f64
}

fn duels_for(details: &RoundDetails, puuid: &str) -> Vec<Duel> {
    let Some(my_team) = details.players.iter().find(|player| player.subject == puuid).map(|player| &player.team_id) else {
        return Vec::new();
    };
    let mut duels: Vec<Duel> = details
        .players
        .iter()
        .filter(|player| &player.team_id != my_team)
        .map(|player| Duel {
            opponent: player.subject.clone(),
            kills: details.kills.iter().filter(|kill| kill.killer == puuid && kill.victim == player.subject).count() as i64,
            deaths: details.kills.iter().filter(|kill| kill.killer == player.subject && kill.victim == puuid).count() as i64,
        })
        .collect();
    duels.sort_by(|left, right| (right.kills - right.deaths).cmp(&(left.kills - left.deaths)));
    duels
}

pub fn match_rounds(details_json: &str, puuid: &str) -> Result<MatchRounds, String> {
    let details = parse(details_json)?;
    let players = details
        .players
        .iter()
        .map(|player| PlayerSummary {
            puuid: player.subject.clone(),
            kast: kast_share(&facts_for_player(&details, &player.subject)),
            account_level: player.account_level,
        })
        .collect();
    Ok(MatchRounds { rounds: facts_for_player(&details, puuid), duels: duels_for(&details, puuid), players })
}

fn tally<'a>(key: &str, rounds: impl Iterator<Item = &'a RoundFacts>) -> Tally {
    let (played, won) = rounds.fold((0, 0), |(played, won), round| (played + 1, won + i64::from(round.won)));
    Tally { key: key.to_string(), rounds: played, won }
}

fn key_of<T: Serialize>(value: T) -> String {
    serde_json::to_value(value).ok().and_then(|value| value.as_str().map(str::to_string)).unwrap_or_default()
}

fn side_tallies(rounds: &[&RoundFacts]) -> Vec<Tally> {
    [Side::Attack, Side::Defense]
        .into_iter()
        .map(|side| tally(&key_of(side), rounds.iter().copied().filter(|round| round.side == Some(side))))
        .collect()
}

fn map_sides(matches: &[MatchFacts]) -> Vec<MapSides> {
    let mut rounds_by_map: HashMap<&str, Vec<&RoundFacts>> = HashMap::new();
    for facts in matches {
        rounds_by_map.entry(&facts.map_id).or_default().extend(&facts.rounds);
    }
    let mut maps: Vec<MapSides> = rounds_by_map
        .into_iter()
        .map(|(map_id, rounds)| MapSides { map_id: map_id.to_string(), sides: side_tallies(&rounds) })
        .collect();
    maps.sort_by(|left, right| left.map_id.cmp(&right.map_id));
    maps
}

pub fn aggregate(matches: &[MatchFacts]) -> RoundStats {
    let rounds: Vec<&RoundFacts> = matches.iter().flat_map(|facts| &facts.rounds).collect();
    let sides = side_tallies(&rounds);
    let openings = [Opening::MyKill, Opening::TeamKill, Opening::MyDeath, Opening::TeamDeath]
        .into_iter()
        .map(|opening| tally(&key_of(opening), rounds.iter().copied().filter(|round| round.opening == Some(opening))))
        .collect();
    let economy = [Buy::Pistol, Buy::Eco, Buy::Half, Buy::Full]
        .into_iter()
        .map(|buy| tally(&key_of(buy), rounds.iter().copied().filter(|round| round.team_buy == buy)))
        .collect();
    let clutches = CLUTCH_SIZES
        .into_iter()
        .map(|size| tally(&size.to_string(), rounds.iter().copied().filter(|round| round.clutch_opponents == Some(size))))
        .collect();
    let multikills = MULTIKILL_SIZES
        .into_iter()
        .map(|size| tally(&size.to_string(), rounds.iter().copied().filter(|round| round.kills == size)))
        .collect();
    let mut item_counts: HashMap<&str, i64> = HashMap::new();
    for item in rounds.iter().flat_map(|round| &round.kill_items) {
        *item_counts.entry(item).or_default() += 1;
    }
    let mut weapons: Vec<ItemKills> =
        item_counts.into_iter().map(|(item, kills)| ItemKills { item: item.to_string(), kills }).collect();
    weapons.sort_by(|left, right| right.kills.cmp(&left.kills).then_with(|| left.item.cmp(&right.item)));
    RoundStats {
        matches: matches.iter().filter(|facts| !facts.rounds.is_empty()).count() as i64,
        rounds: rounds.len() as i64,
        kast_rounds: kast_rounds(rounds.iter().copied()),
        deaths: rounds.iter().filter(|round| round.died).count() as i64,
        traded_deaths: rounds.iter().filter(|round| round.traded).count() as i64,
        sides,
        openings,
        economy,
        clutches,
        multikills,
        weapons,
        maps: map_sides(matches),
        match_kast: matches
            .iter()
            .map(|facts| MatchKast {
                match_id: facts.match_id.clone(),
                rounds: facts.rounds.len() as i64,
                kast_rounds: kast_rounds(&facts.rounds),
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const VANDAL: &str = "9C82E19D-4575-0200-1A81-3EACF00CF872";

    fn sample() -> String {
        let kill = |round: i64, time: i64, killer: &str, victim: &str| {
            format!(
                r#"{{"round": {round}, "roundTime": {time}, "killer": "{killer}", "victim": "{victim}", "assistants": [],
                   "finishingDamage": {{"damageType": "Weapon", "damageItem": "{VANDAL}"}}}}"#
            )
        };
        let kills = [
            kill(0, 1000, "me", "foe1"),
            kill(0, 2000, "foe2", "me"),
            kill(0, 4000, "mate", "foe2"),
            kill(0, 9000, "mate", "foe3"),
            kill(1, 1000, "foe1", "mate"),
            kill(1, 3000, "me", "foe2"),
            kill(1, 5000, "me", "foe3"),
            kill(1, 7000, "me", "foe1"),
        ]
        .join(",");
        let economy = |subject: &str, value: i64| format!(r#"{{"subject": "{subject}", "loadoutValue": {value}}}"#);
        let economies =
            [economy("me", 4500), economy("mate", 4300), economy("foe1", 1000), economy("foe2", 800), economy("foe3", 900)]
                .join(",");
        format!(
            r#"{{
            "matchInfo": {{"matchId": "game", "mapId": "/Game/Maps/Ascent/Ascent"}},
            "players": [
                {{"subject": "me", "teamId": "Blue"}}, {{"subject": "mate", "teamId": "Blue", "accountLevel": 34}},
                {{"subject": "foe1", "teamId": "Red"}}, {{"subject": "foe2", "teamId": "Red"}}, {{"subject": "foe3", "teamId": "Red"}}
            ],
            "roundResults": [
                {{"roundNum": 0, "winningTeam": "Blue", "winningTeamRole": "Defender", "roundResultCode": "Elimination",
                  "plantSite": "", "playerEconomies": null}},
                {{"roundNum": 1, "winningTeam": "Blue", "winningTeamRole": "Defender", "roundResultCode": "Elimination",
                  "plantSite": "A", "playerEconomies": [{economies}]}}
            ],
            "kills": [{kills}]
        }}"#
        )
    }

    fn facts() -> Vec<RoundFacts> {
        match_facts(&sample(), "me").unwrap().rounds
    }

    #[test]
    fn should_mark_death_traded_when_teammate_kills_the_killer_within_window() {
        let first = &facts()[0];
        assert!(first.died && first.traded && first.kast);
        assert_eq!(first.opening, Some(Opening::MyKill));
    }

    #[test]
    fn should_record_clutch_when_player_is_last_alive_and_round_is_won() {
        let second = &facts()[1];
        assert_eq!(second.clutch_opponents, Some(3));
        assert_eq!((second.kills, second.won, second.side), (3, true, Some(Side::Defense)));
        assert_eq!(second.opening, Some(Opening::TeamDeath));
    }

    #[test]
    fn should_average_loadout_and_bank_per_team_when_reading_rounds() {
        let second = &facts()[1];
        assert_eq!(second.team_economy, TeamEconomy { loadout: 4400, bank: 0 });
        assert_eq!(second.enemy_economy.loadout, 900);
    }

    #[test]
    fn should_classify_buys_from_average_team_loadout() {
        let rounds = facts();
        assert_eq!(rounds[0].team_buy, Buy::Pistol);
        assert_eq!((rounds[1].team_buy, rounds[1].enemy_buy), (Buy::Full, Buy::Eco));
    }

    #[test]
    fn should_count_weapon_kills_and_multikills_when_aggregating() {
        let stats = aggregate(&[match_facts(&sample(), "me").unwrap()]);
        assert_eq!(stats.weapons, vec![ItemKills { item: VANDAL.to_lowercase(), kills: 4 }]);
        let triple = stats.multikills.iter().find(|tally| tally.key == "3").unwrap();
        assert_eq!((triple.rounds, triple.won), (1, 1));
        assert_eq!((stats.rounds, stats.kast_rounds, stats.deaths, stats.traded_deaths), (2, 2, 1, 1));
    }

    #[test]
    fn should_keep_kast_per_match_when_aggregating() {
        let stats = aggregate(&[match_facts(&sample(), "mate").unwrap()]);
        assert_eq!(stats.match_kast, vec![MatchKast { match_id: "game".to_string(), rounds: 2, kast_rounds: 1 }]);
    }

    #[test]
    fn should_split_side_rounds_by_map_when_aggregating() {
        let stats = aggregate(&[match_facts(&sample(), "me").unwrap()]);
        let ascent = stats.maps.iter().find(|map| map.map_id == "/Game/Maps/Ascent/Ascent").unwrap();
        let defense = ascent.sides.iter().find(|tally| tally.key == "defense").unwrap();
        assert_eq!((stats.maps.len(), defense.rounds, defense.won), (1, 2, 2));
    }

    #[test]
    fn should_give_every_player_a_kast_share_when_reading_match_rounds() {
        let rounds = match_rounds(&sample(), "me").unwrap();
        let mate = rounds.players.iter().find(|entry| entry.puuid == "mate").unwrap();
        assert_eq!((mate.kast, mate.account_level), (0.5, 34));
        assert_eq!(rounds.rounds.len(), 2);
    }

    #[test]
    fn should_count_kills_and_deaths_against_each_opponent_when_reading_duels() {
        let rounds = match_rounds(&sample(), "me").unwrap();
        let against = |opponent: &str| rounds.duels.iter().find(|duel| duel.opponent == opponent).map(|duel| (duel.kills, duel.deaths));
        assert_eq!((against("foe1"), against("foe2"), against("mate")), (Some((2, 0)), Some((1, 1)), None));
    }
}
