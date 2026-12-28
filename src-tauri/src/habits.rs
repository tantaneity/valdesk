use std::collections::HashMap;

use serde::Serialize;

use crate::game_content::GameContent;
use crate::round_stats::{KillEvent, Opening, Point, RoundDetails, RoundFacts, Side, facts_for_player};

const UNITS_PER_METER: f64 = 100.0;
const MIN_EVENTS: usize = 8;
const STRONG_CHANCE: f64 = 0.05;
const WEAK_CHANCE: f64 = 0.01;
const MAX_FINDINGS: usize = 3;
const MAX_EXAMPLES: usize = 6;
const ALL_MAPS: &str = "all maps";

#[derive(Clone, Debug, PartialEq)]
pub struct Death {
    pub spot: Option<String>,
    pub mate_meters: Option<i64>,
}

#[derive(Clone)]
pub struct PlayerRound {
    pub facts: RoundFacts,
    pub death: Option<Death>,
    pub kill_spots: Vec<String>,
}

pub struct MatchSample {
    pub match_id: String,
    pub started_at: i64,
    pub map: String,
    pub agent: String,
    pub mine: Vec<PlayerRound>,
    pub lobby: Vec<PlayerRound>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum HabitKind {
    DiesHereMoreOften,
    DiesFirstMoreOften,
    DeathsTradedLessOften,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Share {
    pub count: usize,
    pub out_of: usize,
    pub percent: f64,
}

#[derive(Serialize, Debug)]
pub struct FightsWon {
    pub you: Share,
    pub lobby: Share,
}

#[derive(Serialize, Debug)]
pub struct Example {
    pub match_id: String,
    #[serde(rename = "played")]
    pub started_at: i64,
    pub agent: String,
    pub round: i64,
}

#[derive(Serialize, Debug)]
pub struct Habit {
    pub kind: HabitKind,
    pub map: String,
    pub side: Side,
    pub spot: Option<String>,
    pub measure: &'static str,
    pub you: Share,
    pub lobby: Share,
    pub fights_won_at_this_spot: Option<FightsWon>,
    pub evidence: &'static str,
    pub median_meters_to_nearest_teammate: Option<i64>,
    pub rounds_won_after_these_deaths: Share,
    pub examples: Vec<Example>,
    #[serde(skip)]
    chance: f64,
}

#[derive(Serialize)]
pub struct HabitReport {
    pub matches: usize,
    pub rounds: usize,
    pub comparisons_checked: usize,
    pub habits: Vec<Habit>,
}

#[derive(Clone, PartialEq, Eq, Hash)]
struct Cell {
    kind: HabitKind,
    map: String,
    side: Side,
    spot: Option<String>,
}

#[derive(Default)]
struct Evidence<'a> {
    mine: Vec<(&'a MatchSample, &'a PlayerRound)>,
    lobby: usize,
}

#[derive(Default, Clone, Copy)]
struct Exposure {
    mine: usize,
    lobby: usize,
}

impl Exposure {
    fn add(&mut self, is_mine: bool) {
        if is_mine {
            self.mine += 1;
        } else {
            self.lobby += 1;
        }
    }
}

fn share(count: usize, out_of: usize) -> Share {
    let percent = if out_of == 0 { 0.0 } else { (1000.0 * count as f64 / out_of as f64).round() / 10.0 };
    Share { count, out_of, percent }
}

fn meters(from: Point, to: Point) -> f64 {
    (from.x - to.x).hypot(from.y - to.y) / UNITS_PER_METER
}

pub fn nearest_teammate(kill: &KillEvent, details: &RoundDetails) -> Option<i64> {
    let team_of = |subject: &str| details.players.iter().find(|player| player.subject == subject).map(|player| &player.team_id);
    let team = team_of(&kill.victim)?;
    kill.player_locations
        .iter()
        .filter(|entry| entry.subject != kill.victim && team_of(&entry.subject) == Some(team))
        .map(|entry| meters(entry.location, kill.victim_location))
        .min_by(f64::total_cmp)
        .map(|distance| distance.round() as i64)
}

pub fn player_rounds(details: &RoundDetails, puuid: &str, content: &GameContent) -> Vec<PlayerRound> {
    facts_for_player(details, puuid)
        .into_iter()
        .map(|facts| {
            let death = details.kills.iter().find(|kill| kill.round == facts.number && kill.victim == puuid).map(|kill| Death {
                spot: content.spot(&details.match_info.map_id, kill.victim_location),
                mate_meters: nearest_teammate(kill, details),
            });
            let own_position = |kill: &KillEvent| {
                kill.player_locations.iter().find(|entry| entry.subject == puuid).map(|entry| entry.location)
            };
            let kill_spots = details
                .kills
                .iter()
                .filter(|kill| kill.round == facts.number && kill.killer == puuid && kill.victim != puuid)
                .filter_map(|kill| content.spot(&details.match_info.map_id, own_position(kill)?))
                .collect();
            PlayerRound { facts, death, kill_spots }
        })
        .collect()
}

pub fn sample(details: &RoundDetails, puuid: &str, content: &GameContent) -> MatchSample {
    let agent_id = details.players.iter().find(|player| player.subject == puuid).map_or("", |player| &player.character_id);
    let others = details.players.iter().filter(|player| player.subject != puuid);
    MatchSample {
        match_id: details.match_info.match_id.clone(),
        started_at: details.match_info.game_start_millis,
        map: content.map(&details.match_info.map_id),
        agent: content.agent(agent_id),
        mine: player_rounds(details, puuid, content),
        lobby: others.flat_map(|player| player_rounds(details, &player.subject, content)).collect(),
    }
}

fn cells(map: &str, round: &PlayerRound) -> Vec<Cell> {
    let (Some(side), Some(death)) = (round.facts.side, &round.death) else {
        return Vec::new();
    };
    let cell = |kind, map: &str, spot| Cell { kind, map: map.to_string(), side, spot };
    let mut found = Vec::new();
    if death.spot.is_some() {
        found.push(cell(HabitKind::DiesHereMoreOften, map, death.spot.clone()));
    }
    for scope in [map, ALL_MAPS] {
        if round.facts.opening == Some(Opening::MyDeath) {
            found.push(cell(HabitKind::DiesFirstMoreOften, scope, None));
        }
        if round.facts.traded {
            found.push(cell(HabitKind::DeathsTradedLessOften, scope, None));
        }
    }
    found
}

fn chance_of_at_least(count: usize, trials: usize, probability: f64) -> f64 {
    if count == 0 || probability >= 1.0 {
        return 1.0;
    }
    if probability <= 0.0 {
        return 0.0;
    }
    let mut log_term = trials as f64 * (1.0 - probability).ln();
    let mut total = 0.0;
    for successes in 0..=trials {
        if successes >= count {
            total += log_term.exp();
        }
        let remaining = (trials - successes) as f64;
        log_term += (remaining / (successes + 1) as f64).ln() + (probability / (1.0 - probability)).ln();
    }
    total.min(1.0)
}

fn chance(kind: HabitKind, mine: usize, lobby: usize, exposure: Exposure) -> f64 {
    if kind == HabitKind::DeathsTradedLessOften {
        let lobby_rate = lobby as f64 / exposure.lobby as f64;
        return chance_of_at_least(exposure.mine - mine, exposure.mine, 1.0 - lobby_rate);
    }
    let my_part = exposure.mine as f64 / (exposure.mine + exposure.lobby) as f64;
    chance_of_at_least(mine, mine + lobby, my_part)
}

fn measure(kind: HabitKind) -> &'static str {
    match kind {
        HabitKind::DiesHereMoreOften => "deaths at this spot out of all ROUNDS played on this side of this map",
        HabitKind::DiesFirstMoreOften => "rounds where the player died first out of all ROUNDS played on this side",
        HabitKind::DeathsTradedLessOften => "deaths traded by a teammate out of all DEATHS on this side",
    }
}

fn median(mut values: Vec<i64>) -> Option<i64> {
    values.sort_unstable();
    values.get(values.len() / 2).copied()
}

struct Tables<'a> {
    evidence: HashMap<Cell, Evidence<'a>>,
    rounds: HashMap<(String, Side), Exposure>,
    deaths: HashMap<(String, Side), Exposure>,
    kills: HashMap<Cell, Exposure>,
}

fn count_exposure(table: &mut HashMap<(String, Side), Exposure>, map: &str, side: Side, is_mine: bool) {
    for scope in [map, ALL_MAPS] {
        table.entry((scope.to_string(), side)).or_default().add(is_mine);
    }
}

fn collect(samples: &[MatchSample]) -> Tables<'_> {
    let mut tables = Tables { evidence: HashMap::new(), rounds: HashMap::new(), deaths: HashMap::new(), kills: HashMap::new() };
    for sample in samples {
        let mine = sample.mine.iter().map(|round| (round, true));
        for (round, is_mine) in mine.chain(sample.lobby.iter().map(|round| (round, false))) {
            let Some(side) = round.facts.side else { continue };
            count_exposure(&mut tables.rounds, &sample.map, side, is_mine);
            if round.death.is_some() {
                count_exposure(&mut tables.deaths, &sample.map, side, is_mine);
            }
            for spot in &round.kill_spots {
                let cell = Cell { kind: HabitKind::DiesHereMoreOften, map: sample.map.clone(), side, spot: Some(spot.clone()) };
                tables.kills.entry(cell).or_default().add(is_mine);
            }
            for cell in cells(&sample.map, round) {
                let evidence = tables.evidence.entry(cell).or_default();
                if is_mine {
                    evidence.mine.push((sample, round));
                } else {
                    evidence.lobby += 1;
                }
            }
        }
    }
    tables
}

fn rounds_behind<'a>(cell: &Cell, evidence: &Evidence<'a>, samples: &'a [MatchSample]) -> Vec<(&'a MatchSample, &'a PlayerRound)> {
    if cell.kind != HabitKind::DeathsTradedLessOften {
        return evidence.mine.clone();
    }
    samples
        .iter()
        .filter(|sample| cell.map == ALL_MAPS || sample.map == cell.map)
        .flat_map(|sample| sample.mine.iter().map(move |round| (sample, round)))
        .filter(|(_, round)| round.death.is_some() && round.facts.side == Some(cell.side) && !round.facts.traded)
        .collect()
}

fn fights_won(cell: &Cell, evidence: &Evidence, tables: &Tables) -> Option<FightsWon> {
    cell.spot.as_ref()?;
    let kills = tables.kills.get(cell).copied().unwrap_or_default();
    Some(FightsWon {
        you: share(kills.mine, kills.mine + evidence.mine.len()),
        lobby: share(kills.lobby, kills.lobby + evidence.lobby),
    })
}

fn describe(cell: Cell, evidence: &Evidence, exposure: Exposure, samples: &[MatchSample]) -> Habit {
    let chance = chance(cell.kind, evidence.mine.len(), evidence.lobby, exposure);
    let mut behind = rounds_behind(&cell, evidence, samples);
    behind.sort_by_key(|(sample, round)| (-sample.started_at, round.facts.number));
    let distances = behind.iter().filter_map(|(_, round)| round.death.as_ref()?.mate_meters).collect();
    let won = behind.iter().filter(|(_, round)| round.facts.won).count();
    Habit {
        kind: cell.kind,
        map: cell.map,
        side: cell.side,
        spot: cell.spot,
        measure: measure(cell.kind),
        you: share(evidence.mine.len(), exposure.mine),
        lobby: share(evidence.lobby, exposure.lobby),
        fights_won_at_this_spot: None,
        evidence: "",
        median_meters_to_nearest_teammate: median(distances),
        rounds_won_after_these_deaths: share(won, behind.len()),
        examples: behind
            .iter()
            .take(MAX_EXAMPLES)
            .map(|(sample, round)| Example {
                match_id: sample.match_id.clone(),
                started_at: sample.started_at,
                agent: sample.agent.clone(),
                round: round.facts.number + 1,
            })
            .collect(),
        chance,
    }
}

fn is_testable(cell: &Cell, evidence: &Evidence, exposure: Exposure) -> bool {
    let events = if cell.kind == HabitKind::DeathsTradedLessOften { exposure.mine } else { evidence.mine.len() };
    events >= MIN_EVENTS && exposure.lobby > 0
}

pub fn find_habits(samples: &[MatchSample]) -> HabitReport {
    let tables = collect(samples);
    let tested: Vec<Habit> = tables
        .evidence
        .iter()
        .filter_map(|(cell, evidence)| {
            let table = if cell.kind == HabitKind::DeathsTradedLessOften { &tables.deaths } else { &tables.rounds };
            let exposure = table.get(&(cell.map.clone(), cell.side)).copied()?;
            is_testable(cell, evidence, exposure).then(|| Habit {
                fights_won_at_this_spot: fights_won(cell, evidence, &tables),
                ..describe(cell.clone(), evidence, exposure, samples)
            })
        })
        .collect();
    let comparisons_checked = tested.len();
    let strong_limit = STRONG_CHANCE / comparisons_checked.max(1) as f64;
    let mut habits: Vec<Habit> = tested
        .into_iter()
        .filter(|habit| habit.chance < WEAK_CHANCE)
        .map(|habit| Habit { evidence: if habit.chance < strong_limit { "strong" } else { "weak" }, ..habit })
        .collect();
    habits.sort_by(|left, right| left.chance.total_cmp(&right.chance));
    habits.truncate(MAX_FINDINGS);
    HabitReport {
        matches: samples.len(),
        rounds: samples.iter().map(|sample| sample.mine.len()).sum(),
        comparisons_checked,
        habits,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::round_stats::{Buy, TeamEconomy};

    const HUT: &str = "A Hut";
    const ROUNDS: i64 = 100;
    const LOBBY_PLAYERS: i64 = 9;

    fn round(number: i64, spot: Option<&str>, traded: bool) -> PlayerRound {
        let economy = TeamEconomy { loadout: 0, bank: 0 };
        PlayerRound {
            facts: RoundFacts {
                number,
                side: Some(Side::Defense),
                won: false,
                result: String::new(),
                plant_site: String::new(),
                kills: 0,
                died: spot.is_some(),
                traded,
                kast: false,
                clutch_opponents: None,
                opening: None,
                team_buy: Buy::Full,
                enemy_buy: Buy::Full,
                team_economy: economy.clone(),
                enemy_economy: economy,
                kill_items: Vec::new(),
            },
            kill_spots: if spot.is_none() && number % 2 == 0 { vec![HUT.to_string()] } else { Vec::new() },
            death: spot.map(|spot| Death { spot: Some(spot.to_string()), mate_meters: Some(14) }),
        }
    }

    fn match_where(mine: impl Fn(i64) -> PlayerRound, lobby: impl Fn(i64) -> PlayerRound) -> MatchSample {
        MatchSample {
            match_id: "game".to_string(),
            started_at: 0,
            map: "Lotus".to_string(),
            agent: "Clove".to_string(),
            mine: (0..ROUNDS).map(mine).collect(),
            lobby: (0..ROUNDS * LOBBY_PLAYERS).map(lobby).collect(),
        }
    }

    fn dies_every(step: i64) -> impl Fn(i64) -> PlayerRound {
        move |number| round(number, (number % step == 0).then_some(HUT), false)
    }

    #[test]
    fn should_report_spot_when_player_dies_there_far_more_often_than_lobby() {
        let report = find_habits(&[match_where(dies_every(5), dies_every(30))]);
        let habit = &report.habits[0];
        assert_eq!((habit.kind, habit.spot.as_deref(), habit.evidence), (HabitKind::DiesHereMoreOften, Some(HUT), "strong"));
        assert_eq!((habit.you.count, habit.you.out_of, habit.lobby.count, habit.lobby.out_of), (20, 100, 30, 900));
        assert_eq!((habit.examples[0].round, habit.examples.len()), (1, MAX_EXAMPLES));
        let fights = habit.fights_won_at_this_spot.as_ref().unwrap();
        assert_eq!((fights.you.count, fights.you.out_of, fights.lobby.count, fights.lobby.out_of), (40, 60, 420, 450));
    }

    #[test]
    fn should_stay_silent_when_player_matches_lobby_or_data_is_small() {
        assert!(find_habits(&[match_where(dies_every(10), dies_every(10))]).habits.is_empty());
        assert!(find_habits(&[match_where(dies_every(20), dies_every(500))]).habits.is_empty());
        assert!(find_habits(&[]).habits.is_empty());
    }

    #[test]
    fn should_report_trades_when_deaths_are_left_unanswered() {
        let mine = |number: i64| round(number, Some(HUT), number % 25 == 0);
        let lobby = |number: i64| round(number, Some(HUT), number % 4 == 0);
        let report = find_habits(&[match_where(mine, lobby)]);
        let habit = report.habits.iter().find(|habit| habit.kind == HabitKind::DeathsTradedLessOften).unwrap();
        assert_eq!((habit.you.count, habit.you.out_of, habit.lobby.count), (4, 100, 225));
        assert_eq!(habit.examples[0].round, 2);
    }

    #[test]
    fn should_match_known_binomial_tail_when_computing_chance() {
        assert!((chance_of_at_least(8, 10, 0.5) - 56.0 / 1024.0).abs() < 1e-9);
        assert_eq!(chance_of_at_least(0, 10, 0.5), 1.0);
        assert!(chance_of_at_least(900, 5000, 0.1) < 1e-9);
    }
}
