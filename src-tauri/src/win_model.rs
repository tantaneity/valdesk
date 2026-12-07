use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};

use crate::network::{Network, Sample};

pub const FEATURE_COUNT: usize = 7;
const TEAM_SIZE: usize = 5;
const LOADOUT_SCALE: f64 = 25_000.0;
const ROUND_TIME_SCALE: f64 = 100_000.0;
const SPIKE_TIME_SCALE: f64 = 45_000.0;
const ATTACKER_ROLE: &str = "Attacker";
const DEFENDER_ROLE: &str = "Defender";
const HOLDOUT_EVERY: usize = 5;
const TRAINING_EPOCHS: usize = 40;
const TRAINING_SEED: u64 = 0x0a11_ce55;
const LAPLACE_PRIOR: f64 = 1.0;
const MIN_TRAINING_ROUNDS: usize = 200;
const PROBABILITY_FLOOR: f64 = 1e-6;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Document {
    match_info: DocumentInfo,
    players: Vec<RosterEntry>,
    #[serde(default)]
    round_results: Vec<RawRound>,
    #[serde(default)]
    kills: Vec<RawKill>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DocumentInfo {
    match_id: String,
    map_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RosterEntry {
    subject: String,
    team_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRound {
    round_num: i64,
    winning_team: String,
    #[serde(default)]
    winning_team_role: String,
    #[serde(default)]
    plant_round_time: i64,
    #[serde(default)]
    bomb_planter: Option<String>,
    #[serde(default)]
    defuse_round_time: i64,
    #[serde(default)]
    bomb_defuser: Option<String>,
    #[serde(default)]
    player_economies: Option<Vec<RawEconomy>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawEconomy {
    subject: String,
    #[serde(default)]
    loadout_value: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawKill {
    round: i64,
    round_time: i64,
    killer: String,
    victim: String,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RoundState {
    pub attackers_alive: usize,
    pub defenders_alive: usize,
    pub attacker_loadout: i64,
    pub defender_loadout: i64,
    pub time_ms: i64,
    pub planted_at: Option<i64>,
}

impl RoundState {
    pub fn opening(attacker_loadout: i64, defender_loadout: i64) -> Self {
        RoundState {
            attackers_alive: TEAM_SIZE,
            defenders_alive: TEAM_SIZE,
            attacker_loadout,
            defender_loadout,
            time_ms: 0,
            planted_at: None,
        }
    }

    fn features(&self) -> [f64; FEATURE_COUNT] {
        let since_plant = self.planted_at.map(|planted| (self.time_ms - planted) as f64 / SPIKE_TIME_SCALE);
        [
            self.attackers_alive as f64 / TEAM_SIZE as f64,
            self.defenders_alive as f64 / TEAM_SIZE as f64,
            self.attacker_loadout as f64 / LOADOUT_SCALE,
            self.defender_loadout as f64 / LOADOUT_SCALE,
            if since_plant.is_some() { 0.0 } else { self.time_ms as f64 / ROUND_TIME_SCALE },
            if since_plant.is_some() { 1.0 } else { 0.0 },
            since_plant.unwrap_or(0.0),
        ]
    }

    fn decided_outcome(&self) -> Option<f64> {
        if self.defenders_alive == 0 {
            return Some(1.0);
        }
        if self.attackers_alive == 0 && self.planted_at.is_none() {
            return Some(0.0);
        }
        None
    }

    fn baseline_key(&self) -> (usize, usize, bool) {
        (self.attackers_alive, self.defenders_alive, self.planted_at.is_some())
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Kill { killer: String, victim: String },
    Plant { planter: String },
    Defuse { defuser: String },
}

#[derive(Clone, Debug)]
pub struct Moment {
    pub action: Action,
    pub before: RoundState,
    pub after: Option<RoundState>,
}

#[derive(Clone, Debug)]
pub struct RoundTimeline {
    pub number: i64,
    pub attacking_team: String,
    pub attackers_won: bool,
    pub start: RoundState,
    pub moments: Vec<Moment>,
}

#[derive(Clone, Debug)]
pub struct MatchTimeline {
    pub match_id: String,
    pub map_id: String,
    pub teams: HashMap<String, String>,
    pub rounds: Vec<RoundTimeline>,
}

struct Tracker<'a> {
    teams: &'a HashMap<String, String>,
    attacking_team: &'a str,
    loadouts: HashMap<&'a str, i64>,
    alive: HashSet<&'a str>,
    planted_at: Option<i64>,
}

impl Tracker<'_> {
    fn state(&self, time_ms: i64) -> RoundState {
        let mut state = RoundState {
            attackers_alive: 0,
            defenders_alive: 0,
            attacker_loadout: 0,
            defender_loadout: 0,
            time_ms,
            planted_at: self.planted_at,
        };
        for subject in &self.alive {
            let loadout = self.loadouts.get(subject).copied().unwrap_or(0);
            if self.teams.get(*subject).is_some_and(|team| team == self.attacking_team) {
                state.attackers_alive += 1;
                state.attacker_loadout += loadout;
            } else {
                state.defenders_alive += 1;
                state.defender_loadout += loadout;
            }
        }
        state
    }
}

fn attacking_team<'a>(round: &'a RawRound, team_ids: &'a [String]) -> Option<&'a str> {
    let other = team_ids.iter().find(|team| **team != round.winning_team)?;
    match round.winning_team_role.as_str() {
        ATTACKER_ROLE => Some(&round.winning_team),
        DEFENDER_ROLE => Some(other),
        _ => None,
    }
}

fn round_timeline(round: &RawRound, kills: &[&RawKill], teams: &HashMap<String, String>, team_ids: &[String]) -> Option<RoundTimeline> {
    let attacking = attacking_team(round, team_ids)?;
    let economies = round.player_economies.as_ref()?;
    if economies.len() != teams.len() {
        return None;
    }
    let mut tracker = Tracker {
        teams,
        attacking_team: attacking,
        loadouts: economies.iter().map(|economy| (economy.subject.as_str(), economy.loadout_value)).collect(),
        alive: teams.keys().map(String::as_str).collect(),
        planted_at: None,
    };
    let start = tracker.state(0);
    let mut events: Vec<(i64, Action)> = kills
        .iter()
        .map(|kill| (kill.round_time, Action::Kill { killer: kill.killer.clone(), victim: kill.victim.clone() }))
        .collect();
    if let Some(planter) = round.bomb_planter.as_ref().filter(|_| round.plant_round_time > 0) {
        events.push((round.plant_round_time, Action::Plant { planter: planter.clone() }));
    }
    if let Some(defuser) = round.bomb_defuser.as_ref().filter(|_| round.defuse_round_time > 0) {
        events.push((round.defuse_round_time, Action::Defuse { defuser: defuser.clone() }));
    }
    events.sort_by_key(|(time, _)| *time);
    let mut moments = Vec::with_capacity(events.len());
    for (time, action) in events {
        let before = tracker.state(time);
        let after = match &action {
            Action::Kill { victim, .. } => {
                if !tracker.alive.remove(victim.as_str()) {
                    continue;
                }
                Some(tracker.state(time))
            }
            Action::Plant { .. } => {
                tracker.planted_at = Some(time);
                Some(tracker.state(time))
            }
            Action::Defuse { .. } => None,
        };
        moments.push(Moment { action, before, after });
    }
    Some(RoundTimeline {
        number: round.round_num,
        attacking_team: attacking.to_string(),
        attackers_won: round.winning_team == attacking,
        start,
        moments,
    })
}

pub fn parse_timeline(details_json: &str) -> Option<MatchTimeline> {
    let document: Document = serde_json::from_str(details_json).ok()?;
    let teams: HashMap<String, String> =
        document.players.iter().map(|player| (player.subject.clone(), player.team_id.clone())).collect();
    let mut team_ids: Vec<String> = teams.values().cloned().collect::<HashSet<_>>().into_iter().collect();
    team_ids.sort();
    let is_five_versus_five = team_ids.len() == 2
        && team_ids.iter().all(|team| teams.values().filter(|member| *member == team).count() == TEAM_SIZE);
    if !is_five_versus_five {
        return None;
    }
    let rounds: Vec<RoundTimeline> = document
        .round_results
        .iter()
        .filter_map(|round| {
            let kills: Vec<&RawKill> = document.kills.iter().filter(|kill| kill.round == round.round_num).collect();
            round_timeline(round, &kills, &teams, &team_ids)
        })
        .collect();
    if rounds.is_empty() {
        return None;
    }
    Some(MatchTimeline { match_id: document.match_info.match_id, map_id: document.match_info.map_id, teams, rounds })
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelQuality {
    pub matches: usize,
    pub rounds: usize,
    pub training_samples: usize,
    pub test_samples: usize,
    pub model_log_loss: f64,
    pub baseline_log_loss: f64,
    pub model_accuracy: f64,
    pub baseline_accuracy: f64,
}

pub struct WinModel {
    network: Network<FEATURE_COUNT>,
}

impl WinModel {
    pub fn attack_win_probability(&self, state: &RoundState) -> f64 {
        state.decided_outcome().unwrap_or_else(|| self.network.predict(&state.features()))
    }
}

struct LabeledState {
    state: RoundState,
    attackers_won: bool,
}

fn labeled_states(timeline: &MatchTimeline) -> impl Iterator<Item = LabeledState> + '_ {
    timeline.rounds.iter().flat_map(|round| {
        std::iter::once(round.start)
            .chain(round.moments.iter().filter_map(|moment| moment.after))
            .filter(|state| state.decided_outcome().is_none())
            .map(|state| LabeledState { state, attackers_won: round.attackers_won })
    })
}

struct Baseline {
    rates: HashMap<(usize, usize, bool), (f64, f64)>,
}

impl Baseline {
    fn fit(states: &[LabeledState]) -> Self {
        let mut rates = HashMap::new();
        for labeled in states {
            let entry = rates.entry(labeled.state.baseline_key()).or_insert((0.0, 0.0));
            entry.0 += f64::from(u8::from(labeled.attackers_won));
            entry.1 += 1.0;
        }
        Baseline { rates }
    }

    fn predict(&self, state: &RoundState) -> f64 {
        let (wins, total) = self.rates.get(&state.baseline_key()).copied().unwrap_or((0.0, 0.0));
        (wins + LAPLACE_PRIOR) / (total + 2.0 * LAPLACE_PRIOR)
    }
}

fn log_loss(probability: f64, won: bool) -> f64 {
    let clamped = probability.clamp(PROBABILITY_FLOOR, 1.0 - PROBABILITY_FLOOR);
    -(if won { clamped.ln() } else { (1.0 - clamped).ln() })
}

fn score(states: &[LabeledState], predict: impl Fn(&RoundState) -> f64) -> (f64, f64) {
    let count = states.len().max(1) as f64;
    let loss = states.iter().map(|labeled| log_loss(predict(&labeled.state), labeled.attackers_won)).sum::<f64>();
    let correct = states.iter().filter(|labeled| (predict(&labeled.state) > 0.5) == labeled.attackers_won).count();
    (loss / count, correct as f64 / count)
}

pub fn train(timelines: &[MatchTimeline]) -> Option<(WinModel, ModelQuality)> {
    let rounds = timelines.iter().map(|timeline| timeline.rounds.len()).sum();
    if rounds < MIN_TRAINING_ROUNDS {
        return None;
    }
    let (mut training, mut test) = (Vec::new(), Vec::new());
    for (index, timeline) in timelines.iter().enumerate() {
        let target = if index % HOLDOUT_EVERY == 0 { &mut test } else { &mut training };
        target.extend(labeled_states(timeline));
    }
    let samples: Vec<Sample<FEATURE_COUNT>> = training
        .iter()
        .map(|labeled| Sample { features: labeled.state.features(), label: f64::from(u8::from(labeled.attackers_won)) })
        .collect();
    let model = WinModel { network: Network::train(&samples, TRAINING_EPOCHS, TRAINING_SEED) };
    let baseline = Baseline::fit(&training);
    let (model_log_loss, model_accuracy) = score(&test, |state| model.attack_win_probability(state));
    let (baseline_log_loss, baseline_accuracy) = score(&test, |state| baseline.predict(state));
    let quality = ModelQuality {
        matches: timelines.len(),
        rounds,
        training_samples: training.len(),
        test_samples: test.len(),
        model_log_loss,
        baseline_log_loss,
        model_accuracy,
        baseline_accuracy,
    };
    Some((model, quality))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roster() -> String {
        (0..10)
            .map(|index| format!(r#"{{"subject":"p{index}","teamId":"{}"}}"#, if index < 5 { "Red" } else { "Blue" }))
            .collect::<Vec<_>>()
            .join(",")
    }

    fn economies() -> String {
        (0..10).map(|index| format!(r#"{{"subject":"p{index}","loadoutValue":4000}}"#)).collect::<Vec<_>>().join(",")
    }

    fn document() -> String {
        format!(
            r#"{{"matchInfo":{{"matchId":"m1","mapId":"/Game/Maps/Bind"}},"players":[{}],
            "roundResults":[{{"roundNum":0,"winningTeam":"Red","winningTeamRole":"Attacker","plantRoundTime":30000,
            "bombPlanter":"p0","playerEconomies":[{}]}}],
            "kills":[{{"round":0,"roundTime":10000,"killer":"p0","victim":"p5"}},{{"round":0,"roundTime":40000,"killer":"p6","victim":"p1"}}]}}"#,
            roster(),
            economies()
        )
    }

    #[test]
    fn should_order_kills_and_plant_when_building_a_round_timeline() {
        let timeline = parse_timeline(&document()).unwrap();
        let round = &timeline.rounds[0];
        assert_eq!(round.attacking_team, "Red");
        assert!(round.attackers_won);
        assert_eq!(round.start.attacker_loadout, 20_000);
        let kinds: Vec<&Action> = round.moments.iter().map(|moment| &moment.action).collect();
        assert!(matches!(kinds[0], Action::Kill { victim, .. } if victim == "p5"));
        assert!(matches!(kinds[1], Action::Plant { .. }));
        let last = round.moments[2].after.unwrap();
        assert_eq!((last.attackers_alive, last.defenders_alive), (4, 4));
        assert_eq!(last.planted_at, Some(30_000));
        assert_eq!(last.defender_loadout, 16_000);
    }

    #[test]
    fn should_skip_matches_when_teams_are_not_five_a_side() {
        let skirmish = r#"{"matchInfo":{"matchId":"m","mapId":"x"},"players":[{"subject":"a","teamId":"Red"},{"subject":"b","teamId":"Blue"}],"roundResults":[],"kills":[]}"#;
        assert!(parse_timeline(skirmish).is_none());
    }

    #[test]
    fn should_treat_elimination_as_decided_when_no_spike_is_down() {
        let state = RoundState { attackers_alive: 0, ..RoundState::opening(0, 0) };
        assert_eq!(state.decided_outcome(), Some(0.0));
        let planted = RoundState { attackers_alive: 0, planted_at: Some(1), ..RoundState::opening(0, 0) };
        assert_eq!(planted.decided_outcome(), None);
    }
}
