use std::collections::HashMap;

use serde::Serialize;

use crate::win_model::{Action, MatchTimeline, ModelQuality, RoundState, RoundTimeline, WinModel};

const COSTLY_MOMENT_COUNT: usize = 6;
const TEAM_SIZE: i64 = 5;
const ECO_LOADOUT: i64 = 900;
const HALF_LOADOUT: i64 = 2400;
const FULL_LOADOUT: i64 = 4500;

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Attack,
    Defense,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub enum ActionKind {
    Kill,
    Death,
    FirstKill,
    FirstDeath,
    Plant,
    Defuse,
}

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum BuyLevel {
    Eco,
    Half,
    Full,
}

impl BuyLevel {
    fn team_loadout(self) -> i64 {
        TEAM_SIZE
            * match self {
                BuyLevel::Eco => ECO_LOADOUT,
                BuyLevel::Half => HALF_LOADOUT,
                BuyLevel::Full => FULL_LOADOUT,
            }
    }
}

const BUY_LEVELS: [BuyLevel; 3] = [BuyLevel::Eco, BuyLevel::Half, BuyLevel::Full];

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ImpactSlice<K> {
    pub key: K,
    pub rounds: usize,
    pub per_round: f64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ActionImpact {
    pub kind: ActionKind,
    pub count: usize,
    pub average: f64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CostlyMoment {
    pub match_id: String,
    pub map_id: String,
    pub round: i64,
    pub time_ms: i64,
    pub side: Side,
    pub allies_alive: usize,
    pub enemies_alive: usize,
    pub was_first: bool,
    pub cost: f64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Impact {
    pub rounds: usize,
    pub per_round: f64,
    pub lobby_per_round: f64,
    pub sides: Vec<ImpactSlice<Side>>,
    pub maps: Vec<ImpactSlice<String>>,
    pub actions: Vec<ActionImpact>,
    pub costly_moments: Vec<CostlyMoment>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BuyOption {
    pub buy: BuyLevel,
    pub win_probability: f64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BuyAdvice {
    pub side: Side,
    pub enemy_buy: BuyLevel,
    pub options: Vec<BuyOption>,
    pub save_then_buy: f64,
    pub force_now: f64,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CoachReport {
    pub quality: ModelQuality,
    pub impact: Option<Impact>,
    pub buys: Vec<BuyAdvice>,
}

struct Credit<'a> {
    subject: &'a str,
    kind: ActionKind,
    swing: f64,
    before: RoundState,
    time_ms: i64,
}

fn attack_probability(model: &WinModel, state: Option<RoundState>) -> f64 {
    state.map_or(0.0, |state| model.attack_win_probability(&state))
}

fn team_swing(attack_swing: f64, is_attacking: bool) -> f64 {
    if is_attacking { attack_swing } else { -attack_swing }
}

fn round_credits<'a>(model: &WinModel, round: &'a RoundTimeline, teams: &HashMap<String, String>) -> Vec<Credit<'a>> {
    let attacks = |subject: &str| teams.get(subject).is_some_and(|team| *team == round.attacking_team);
    let mut credits = Vec::new();
    let mut is_first_kill = true;
    for moment in &round.moments {
        let attack_swing = attack_probability(model, moment.after) - model.attack_win_probability(&moment.before);
        let mut credit = |subject: &'a str, kind: ActionKind| {
            credits.push(Credit {
                subject,
                kind,
                swing: team_swing(attack_swing, attacks(subject)),
                before: moment.before,
                time_ms: moment.before.time_ms,
            })
        };
        match &moment.action {
            Action::Kill { killer, victim } => {
                credit(killer, if is_first_kill { ActionKind::FirstKill } else { ActionKind::Kill });
                credit(victim, if is_first_kill { ActionKind::FirstDeath } else { ActionKind::Death });
                is_first_kill = false;
            }
            Action::Plant { planter } => credit(planter, ActionKind::Plant),
            Action::Defuse { defuser } => credit(defuser, ActionKind::Defuse),
        }
    }
    credits
}

fn per_round(total: f64, rounds: usize) -> f64 {
    if rounds == 0 { 0.0 } else { total / rounds as f64 }
}

#[derive(Default)]
struct Totals {
    swing: f64,
    rounds: usize,
}

fn slices<K: Clone + Eq + std::hash::Hash>(totals: HashMap<K, Totals>) -> Vec<ImpactSlice<K>> {
    let mut slices: Vec<ImpactSlice<K>> = totals
        .into_iter()
        .map(|(key, totals)| ImpactSlice { key, rounds: totals.rounds, per_round: per_round(totals.swing, totals.rounds) })
        .collect();
    slices.sort_by(|left, right| right.rounds.cmp(&left.rounds));
    slices
}

fn action_breakdown(credits: &[(ActionKind, f64)]) -> Vec<ActionImpact> {
    let mut grouped: Vec<ActionImpact> = Vec::new();
    for (kind, swing) in credits {
        match grouped.iter_mut().find(|entry| entry.kind == *kind) {
            Some(entry) => {
                entry.average += swing;
                entry.count += 1;
            }
            None => grouped.push(ActionImpact { kind: *kind, count: 1, average: *swing }),
        }
    }
    for entry in &mut grouped {
        entry.average /= entry.count as f64;
    }
    grouped
}

pub fn measure_impact(model: &WinModel, timelines: &[MatchTimeline], puuid: &str) -> Option<Impact> {
    let mut my_total = 0.0;
    let mut my_rounds = 0;
    let mut lobby_total = 0.0;
    let mut lobby_player_rounds = 0;
    let mut sides: HashMap<Side, Totals> = HashMap::new();
    let mut maps: HashMap<String, Totals> = HashMap::new();
    let mut actions = Vec::new();
    let mut moments = Vec::new();
    for timeline in timelines {
        let Some(my_team) = timeline.teams.get(puuid) else { continue };
        for round in &timeline.rounds {
            let side = if round.attacking_team == *my_team { Side::Attack } else { Side::Defense };
            let credits = round_credits(model, round, &timeline.teams);
            lobby_total += credits.iter().map(|credit| credit.swing).sum::<f64>();
            lobby_player_rounds += timeline.teams.len();
            let mine: Vec<&Credit> = credits.iter().filter(|credit| credit.subject == puuid).collect();
            let round_swing: f64 = mine.iter().map(|credit| credit.swing).sum();
            my_total += round_swing;
            my_rounds += 1;
            for bucket in [sides.entry(side).or_default(), maps.entry(timeline.map_id.clone()).or_default()] {
                bucket.swing += round_swing;
                bucket.rounds += 1;
            }
            for credit in mine {
                actions.push((credit.kind, credit.swing));
                if matches!(credit.kind, ActionKind::Death | ActionKind::FirstDeath) {
                    let attacking = side == Side::Attack;
                    let (allies_alive, enemies_alive) = if attacking {
                        (credit.before.attackers_alive, credit.before.defenders_alive)
                    } else {
                        (credit.before.defenders_alive, credit.before.attackers_alive)
                    };
                    moments.push(CostlyMoment {
                        match_id: timeline.match_id.clone(),
                        map_id: timeline.map_id.clone(),
                        round: round.number,
                        time_ms: credit.time_ms,
                        side,
                        allies_alive,
                        enemies_alive,
                        was_first: credit.kind == ActionKind::FirstDeath,
                        cost: credit.swing,
                    });
                }
            }
        }
    }
    if my_rounds == 0 {
        return None;
    }
    moments.sort_by(|left, right| left.cost.total_cmp(&right.cost));
    moments.truncate(COSTLY_MOMENT_COUNT);
    Some(Impact {
        rounds: my_rounds,
        per_round: per_round(my_total, my_rounds),
        lobby_per_round: per_round(lobby_total, lobby_player_rounds),
        sides: slices(sides),
        maps: slices(maps),
        actions: action_breakdown(&actions),
        costly_moments: moments,
    })
}

fn opening_win(model: &WinModel, side: Side, mine: BuyLevel, enemy: BuyLevel) -> f64 {
    match side {
        Side::Attack => model.attack_win_probability(&RoundState::opening(mine.team_loadout(), enemy.team_loadout())),
        Side::Defense => {
            1.0 - model.attack_win_probability(&RoundState::opening(enemy.team_loadout(), mine.team_loadout()))
        }
    }
}

pub fn advise_buys(model: &WinModel) -> Vec<BuyAdvice> {
    [Side::Attack, Side::Defense]
        .into_iter()
        .flat_map(|side| {
            BUY_LEVELS.into_iter().map(move |enemy_buy| {
                let win = |mine: BuyLevel| opening_win(model, side, mine, enemy_buy);
                let (eco, half, full) = (win(BuyLevel::Eco), win(BuyLevel::Half), win(BuyLevel::Full));
                BuyAdvice {
                    side,
                    enemy_buy,
                    options: BUY_LEVELS.into_iter().map(|buy| BuyOption { buy, win_probability: win(buy) }).collect(),
                    save_then_buy: eco + full,
                    force_now: half + half * full + (1.0 - half) * eco,
                }
            })
        })
        .collect()
}

pub fn build_report(model: &WinModel, quality: &ModelQuality, timelines: &[MatchTimeline], puuid: &str) -> CoachReport {
    CoachReport {
        quality: quality.clone(),
        impact: measure_impact(model, timelines, puuid),
        buys: advise_buys(model),
    }
}
