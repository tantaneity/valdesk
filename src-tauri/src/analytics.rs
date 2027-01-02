use serde::Serialize;

use crate::db::RankedGame;

const RECENT_GAME_WINDOW: usize = 30;
const MIN_GAMES_FOR_MMR: usize = 8;
const MIN_GAMES_FOR_TILT: usize = 15;
const SIMULATION_RUNS: usize = 2000;
const SIMULATION_GAME_CAP: u32 = 150;
const SIMULATION_SEED: u64 = 0x5eed_7a1d;
const RR_PER_TIER: i64 = 100;
const FIRST_RANKED_TIER: i64 = 3;
const TIERS_PER_DIVISION: i64 = 3;
const LAST_TIER_WITH_FIXED_RR: i64 = 24;
const BALANCE_THRESHOLD: f64 = 3.0;
const MIN_RR_AFTER_PROMOTION: f64 = 10.0;
const MIN_RR_AFTER_DEMOTION: f64 = 70.0;
const SESSION_GAP_MS: i64 = 100 * 60 * 1000;
const STREAK_CAP: usize = 3;
const SESSION_GAME_CAP: usize = 5;
const BUCKET_PRIOR_GAMES: f64 = 4.0;
const RIDGE_PENALTY: f64 = 1.0;
const NEWTON_STEPS: usize = 25;
const BREAK_ADVICE_MARGIN: f64 = 0.07;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Insights {
    pub ranked_games: usize,
    pub current: Option<CurrentRank>,
    pub progress: Vec<RankPoint>,
    pub mmr: Option<MmrEstimate>,
    pub tilt: Option<TiltReport>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CurrentRank {
    pub tier: i64,
    pub rr: i64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RankPoint {
    pub started_at: i64,
    pub tier: i64,
    pub rr: i64,
    pub rr_earned: i64,
}

fn rank_progress(games: &[RankedGame]) -> Vec<RankPoint> {
    games
        .iter()
        .filter_map(|game| {
            Some(RankPoint { started_at: game.started_at, tier: game.tier_after, rr: game.rr_after?, rr_earned: game.rr_earned? })
        })
        .collect()
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum MmrVerdict {
    Above,
    Near,
    Below,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MmrEstimate {
    pub games_used: usize,
    pub win_rate: f64,
    pub average_gain: f64,
    pub average_loss: f64,
    pub balance: f64,
    pub verdict: MmrVerdict,
    pub expected_rr_per_game: f64,
    pub targets: Vec<RankTarget>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RankTarget {
    pub tier: i64,
    pub rr_needed: i64,
    pub reach_probability: f64,
    pub median_games: Option<u32>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WinRateBucket {
    pub label: String,
    pub games: usize,
    pub wins: usize,
    pub smoothed_win_rate: f64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NextGame {
    pub loss_streak: usize,
    pub session_game: usize,
    pub win_probability: f64,
    pub should_take_break: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TiltReport {
    pub base_win_rate: f64,
    pub by_loss_streak: Vec<WinRateBucket>,
    pub by_session_game: Vec<WinRateBucket>,
    pub next_game: NextGame,
}

pub(crate) struct SplitMix64(pub(crate) u64);

impl SplitMix64 {
    pub(crate) fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut mixed = self.0;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        mixed ^ (mixed >> 31)
    }

    pub(crate) fn next_unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    pub(crate) fn next_index(&mut self, length: usize) -> usize {
        (self.next_u64() % length as u64) as usize
    }
}

fn mean(values: impl Iterator<Item = f64>) -> Option<f64> {
    let (sum, count) = values.fold((0.0, 0usize), |(sum, count), value| (sum + value, count + 1));
    (count > 0).then(|| sum / count as f64)
}

fn rated_change(game: &RankedGame) -> Option<i64> {
    game.rr_earned.filter(|earned| *earned != 0 && !game.is_draw && !game.is_placement && !game.had_afk_penalty)
}

fn rank_targets(current: &CurrentRank) -> Vec<(i64, i64)> {
    if current.tier < FIRST_RANKED_TIER || current.tier >= LAST_TIER_WITH_FIXED_RR {
        return Vec::new();
    }
    let next_tier = current.tier + 1;
    let division_offset = (current.tier - FIRST_RANKED_TIER) / TIERS_PER_DIVISION + 1;
    let next_division = (FIRST_RANKED_TIER + division_offset * TIERS_PER_DIVISION).min(LAST_TIER_WITH_FIXED_RR);
    let mut targets = vec![next_tier];
    if next_division != next_tier {
        targets.push(next_division);
    }
    targets
        .into_iter()
        .map(|tier| (tier, (tier - current.tier) * RR_PER_TIER - current.rr))
        .collect()
}

struct RatedGame {
    won: bool,
    rr_earned: i64,
}

struct Ladder {
    tier: i64,
    rr: f64,
}

impl Ladder {
    fn win(&mut self, gain: f64) {
        self.rr += gain;
        if self.rr >= RR_PER_TIER as f64 {
            self.tier += 1;
            self.rr = (self.rr - RR_PER_TIER as f64).max(MIN_RR_AFTER_PROMOTION);
        }
    }

    fn lose(&mut self, loss: f64) {
        if self.rr > 0.0 || self.tier == FIRST_RANKED_TIER {
            self.rr = (self.rr - loss).max(0.0);
            return;
        }
        self.tier -= 1;
        self.rr = (RR_PER_TIER as f64 - loss).max(MIN_RR_AFTER_DEMOTION);
    }
}

fn simulate_targets(recent: &[RatedGame], current: &CurrentRank, fallback_gain: f64, fallback_loss: f64) -> Vec<RankTarget> {
    let targets = rank_targets(current);
    let mut random = SplitMix64(SIMULATION_SEED);
    let mut games_to_reach: Vec<Vec<u32>> = vec![Vec::new(); targets.len()];
    for _ in 0..SIMULATION_RUNS {
        let sample: Vec<&RatedGame> = (0..recent.len()).map(|_| &recent[random.next_index(recent.len())]).collect();
        let win_share = sample.iter().filter(|game| game.won).count() as f64 / sample.len() as f64;
        let gain = mean(sample.iter().filter(|game| game.won).map(|game| game.rr_earned as f64)).unwrap_or(fallback_gain);
        let loss = mean(sample.iter().filter(|game| !game.won).map(|game| -game.rr_earned as f64)).unwrap_or(fallback_loss);
        let mut ladder = Ladder { tier: current.tier, rr: current.rr as f64 };
        let mut reached = 0;
        for game_number in 1..=SIMULATION_GAME_CAP {
            if random.next_unit() < win_share {
                ladder.win(gain);
            } else {
                ladder.lose(loss);
            }
            while reached < targets.len() && ladder.tier >= targets[reached].0 {
                games_to_reach[reached].push(game_number);
                reached += 1;
            }
            if reached == targets.len() {
                break;
            }
        }
    }
    targets
        .iter()
        .zip(games_to_reach.iter_mut())
        .map(|((tier, rr_needed), runs)| {
            runs.sort_unstable();
            RankTarget {
                tier: *tier,
                rr_needed: *rr_needed,
                reach_probability: runs.len() as f64 / SIMULATION_RUNS as f64,
                median_games: runs.get(SIMULATION_RUNS / 2).copied(),
            }
        })
        .collect()
}

pub fn estimate_mmr(games: &[RankedGame], current: &CurrentRank) -> Option<MmrEstimate> {
    let rated: Vec<RatedGame> = games
        .iter()
        .filter_map(|game| rated_change(game).map(|rr_earned| RatedGame { won: game.won, rr_earned }))
        .collect();
    let recent = &rated[rated.len().saturating_sub(RECENT_GAME_WINDOW)..];
    if recent.len() < MIN_GAMES_FOR_MMR {
        return None;
    }
    let wins = recent.iter().filter(|game| game.won).count();
    let win_rate = wins as f64 / recent.len() as f64;
    let average_gain = mean(recent.iter().filter(|game| game.won).map(|game| game.rr_earned as f64)).unwrap_or(0.0);
    let average_loss = mean(recent.iter().filter(|game| !game.won).map(|game| -game.rr_earned as f64)).unwrap_or(0.0);
    let balance = average_gain - average_loss;
    let verdict = if balance > BALANCE_THRESHOLD {
        MmrVerdict::Above
    } else if balance < -BALANCE_THRESHOLD {
        MmrVerdict::Below
    } else {
        MmrVerdict::Near
    };
    Some(MmrEstimate {
        games_used: recent.len(),
        win_rate,
        average_gain,
        average_loss,
        balance,
        verdict,
        expected_rr_per_game: win_rate * average_gain - (1.0 - win_rate) * average_loss,
        targets: simulate_targets(recent, current, average_gain, average_loss),
    })
}

struct GameContext {
    won: bool,
    is_draw: bool,
    loss_streak: usize,
    session_game: usize,
}

impl GameContext {
    fn streak_after(&self) -> usize {
        match (self.won, self.is_draw) {
            (true, _) => 0,
            (false, true) => self.loss_streak,
            (false, false) => self.loss_streak + 1,
        }
    }
}

fn with_session_context(games: &[&RankedGame]) -> Vec<GameContext> {
    let mut contexts = Vec::with_capacity(games.len());
    let mut loss_streak = 0;
    let mut session_game = 0;
    let mut previous_start: Option<i64> = None;
    for game in games {
        let is_new_session = previous_start.is_none_or(|start| game.started_at - start > SESSION_GAP_MS);
        if is_new_session {
            loss_streak = 0;
            session_game = 0;
        }
        session_game += 1;
        let context = GameContext { won: game.won, is_draw: game.is_draw, loss_streak, session_game };
        loss_streak = context.streak_after();
        contexts.push(context);
        previous_start = Some(game.started_at);
    }
    contexts
}

fn bucket_rates(
    contexts: &[GameContext],
    base_win_rate: f64,
    cap: usize,
    first_value: usize,
    key: impl Fn(&GameContext) -> usize,
) -> Vec<WinRateBucket> {
    (first_value..=cap)
        .map(|value| {
            let in_bucket: Vec<&GameContext> = contexts.iter().filter(|context| key(context).min(cap) == value).collect();
            let wins = in_bucket.iter().filter(|context| context.won).count();
            let smoothed = (wins as f64 + BUCKET_PRIOR_GAMES * base_win_rate) / (in_bucket.len() as f64 + BUCKET_PRIOR_GAMES);
            let label = if value == cap { format!("{value}+") } else { value.to_string() };
            WinRateBucket { label, games: in_bucket.len(), wins, smoothed_win_rate: smoothed }
        })
        .collect()
}

fn features(loss_streak: usize, session_game: usize) -> [f64; 3] {
    [1.0, loss_streak.min(STREAK_CAP) as f64, (session_game.min(SESSION_GAME_CAP) - 1) as f64]
}

fn sigmoid(value: f64) -> f64 {
    1.0 / (1.0 + (-value).exp())
}

fn solve_3x3(mut matrix: [[f64; 3]; 3], mut vector: [f64; 3]) -> Option<[f64; 3]> {
    for pivot in 0..3 {
        let best = (pivot..3).max_by(|left, right| matrix[*left][pivot].abs().total_cmp(&matrix[*right][pivot].abs()))?;
        if matrix[best][pivot].abs() < f64::EPSILON {
            return None;
        }
        matrix.swap(pivot, best);
        vector.swap(pivot, best);
        for row in pivot + 1..3 {
            let factor = matrix[row][pivot] / matrix[pivot][pivot];
            for column in pivot..3 {
                matrix[row][column] -= factor * matrix[pivot][column];
            }
            vector[row] -= factor * vector[pivot];
        }
    }
    let mut solution = [0.0; 3];
    for row in (0..3).rev() {
        let tail: f64 = (row + 1..3).map(|column| matrix[row][column] * solution[column]).sum();
        solution[row] = (vector[row] - tail) / matrix[row][row];
    }
    Some(solution)
}

fn fit_logistic(contexts: &[GameContext]) -> [f64; 3] {
    let mut weights = [0.0; 3];
    for _ in 0..NEWTON_STEPS {
        let mut gradient = [0.0; 3];
        let mut hessian = [[0.0; 3]; 3];
        for context in contexts {
            let x = features(context.loss_streak, context.session_game);
            let predicted = sigmoid((0..3).map(|index| weights[index] * x[index]).sum());
            let residual = if context.won { 1.0 } else { 0.0 } - predicted;
            let curvature = predicted * (1.0 - predicted);
            for row in 0..3 {
                gradient[row] += residual * x[row];
                for column in 0..3 {
                    hessian[row][column] += curvature * x[row] * x[column];
                }
            }
        }
        for index in 1..3 {
            gradient[index] -= RIDGE_PENALTY * weights[index];
            hessian[index][index] += RIDGE_PENALTY;
        }
        let Some(step) = solve_3x3(hessian, gradient) else {
            break;
        };
        for index in 0..3 {
            weights[index] += step[index];
        }
    }
    weights
}

fn upcoming_context(games: &[&RankedGame], contexts: &[GameContext], now_ms: i64) -> (usize, usize) {
    let (Some(last_game), Some(last_context)) = (games.last(), contexts.last()) else {
        return (0, 1);
    };
    if now_ms - last_game.started_at > SESSION_GAP_MS {
        return (0, 1);
    }
    (last_context.streak_after(), last_context.session_game + 1)
}

pub fn analyze_tilt(games: &[RankedGame], now_ms: i64) -> Option<TiltReport> {
    let rated: Vec<&RankedGame> = games.iter().filter(|game| !game.is_placement).collect();
    if rated.len() < MIN_GAMES_FOR_TILT {
        return None;
    }
    let mut contexts = with_session_context(&rated);
    let (loss_streak, session_game) = upcoming_context(&rated, &contexts, now_ms);
    contexts.retain(|context| !context.is_draw);
    let base_win_rate = contexts.iter().filter(|context| context.won).count() as f64 / contexts.len() as f64;
    let weights = fit_logistic(&contexts);
    let x = features(loss_streak, session_game);
    let win_probability = sigmoid((0..3).map(|index| weights[index] * x[index]).sum());
    Some(TiltReport {
        base_win_rate,
        by_loss_streak: bucket_rates(&contexts, base_win_rate, STREAK_CAP, 0, |context| context.loss_streak),
        by_session_game: bucket_rates(&contexts, base_win_rate, SESSION_GAME_CAP, 1, |context| context.session_game),
        next_game: NextGame {
            loss_streak,
            session_game,
            win_probability,
            should_take_break: win_probability < base_win_rate - BREAK_ADVICE_MARGIN,
        },
    })
}

pub fn build_insights(games: &[RankedGame], now_ms: i64) -> Insights {
    let current = games
        .iter()
        .rev()
        .find_map(|game| game.rr_after.map(|rr| CurrentRank { tier: game.tier_after, rr }));
    Insights {
        ranked_games: games.len(),
        mmr: current.as_ref().and_then(|current| estimate_mmr(games, current)),
        tilt: analyze_tilt(games, now_ms),
        progress: rank_progress(games),
        current,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR_MS: i64 = 60 * 60 * 1000;
    const DAY_MS: i64 = 24 * HOUR_MS;

    fn game(started_at: i64, won: bool, rr_earned: i64) -> RankedGame {
        RankedGame {
            started_at,
            won,
            is_draw: false,
            tier_after: 19,
            rr_earned: Some(rr_earned),
            rr_after: Some(50),
            is_placement: false,
            had_afk_penalty: false,
        }
    }

    fn alternating_games(count: usize, win_every: usize, gain: i64, loss: i64) -> Vec<RankedGame> {
        (0..count)
            .map(|index| {
                let won = index % win_every != 0;
                game(index as i64 * DAY_MS, won, if won { gain } else { -loss })
            })
            .collect()
    }

    #[test]
    fn should_skip_games_without_known_rr_when_building_progress() {
        let unknown = RankedGame { rr_after: None, rr_earned: None, ..game(0, false, 0) };
        let progress = rank_progress(&[unknown, game(DAY_MS, true, 18)]);
        assert_eq!(progress, vec![RankPoint { started_at: DAY_MS, tier: 19, rr: 50, rr_earned: 18 }]);
    }

    #[test]
    fn should_call_mmr_above_rank_when_gains_beat_losses() {
        let games = alternating_games(30, 3, 22, 14);
        let estimate = estimate_mmr(&games, &CurrentRank { tier: 19, rr: 50 }).unwrap();
        assert_eq!(estimate.verdict, MmrVerdict::Above);
        assert!(estimate.expected_rr_per_game > 0.0);
    }

    #[test]
    fn should_predict_few_games_to_next_tier_when_drift_is_positive() {
        let games = alternating_games(30, 3, 20, 15);
        let estimate = estimate_mmr(&games, &CurrentRank { tier: 19, rr: 50 }).unwrap();
        let next_tier = &estimate.targets[0];
        assert_eq!((next_tier.tier, next_tier.rr_needed), (20, 50));
        let median = next_tier.median_games.unwrap();
        assert!((3..=15).contains(&median), "median {median}");
    }

    #[test]
    fn should_not_estimate_games_when_losing_more_than_winning() {
        let games = alternating_games(30, 2, 15, 22);
        let estimate = estimate_mmr(&games, &CurrentRank { tier: 19, rr: 50 }).unwrap();
        assert_eq!(estimate.verdict, MmrVerdict::Below);
        assert!(estimate.targets.iter().all(|target| target.median_games.is_none()));
    }

    #[test]
    fn should_ignore_draws_when_reading_gains_and_losses() {
        let mut games = alternating_games(30, 2, 20, 20);
        let expected = estimate_mmr(&games, &CurrentRank { tier: 19, rr: 50 }).unwrap();
        games.push(RankedGame { is_draw: true, ..game(30 * DAY_MS, false, 2) });
        let estimate = estimate_mmr(&games, &CurrentRank { tier: 19, rr: 50 }).unwrap();
        assert_eq!((estimate.average_loss, estimate.win_rate), (expected.average_loss, expected.win_rate));
    }

    #[test]
    fn should_hide_typical_games_when_most_runs_never_arrive() {
        let games = alternating_games(30, 2, 18, 20);
        let estimate = estimate_mmr(&games, &CurrentRank { tier: 19, rr: 0 }).unwrap();
        for target in &estimate.targets {
            assert_eq!(target.median_games.is_some(), target.reach_probability > 0.5, "{target:?}");
        }
        assert!(estimate.targets[1].median_games.is_none());
    }

    #[test]
    fn should_drop_a_tier_only_when_losing_at_zero_rr() {
        let mut ladder = Ladder { tier: 20, rr: 13.0 };
        ladder.lose(20.0);
        assert_eq!((ladder.tier, ladder.rr), (20, 0.0));
        ladder.lose(20.0);
        assert_eq!((ladder.tier, ladder.rr), (19, 80.0));
        ladder.win(22.0);
        assert_eq!((ladder.tier, ladder.rr), (20, 10.0));
    }

    #[test]
    fn should_keep_loss_streak_when_a_draw_comes_between() {
        let draw = RankedGame { is_draw: true, ..game(HOUR_MS, false, 2) };
        let history = [game(0, false, -20), draw, game(2 * HOUR_MS, false, -20)];
        let contexts = with_session_context(&history.iter().collect::<Vec<_>>());
        assert_eq!(contexts.iter().map(|context| context.loss_streak).collect::<Vec<_>>(), vec![0, 1, 1]);
        assert_eq!(contexts[2].session_game, 3);
    }

    #[test]
    fn should_target_next_tier_and_next_division() {
        let targets = rank_targets(&CurrentRank { tier: 19, rr: 40 });
        assert_eq!(targets, vec![(20, 60), (21, 160)]);
        assert!(rank_targets(&CurrentRank { tier: 24, rr: 10 }).is_empty());
    }

    #[test]
    fn should_skip_estimate_when_too_few_rated_games() {
        let games = alternating_games(5, 2, 20, 15);
        assert!(estimate_mmr(&games, &CurrentRank { tier: 19, rr: 50 }).is_none());
    }

    fn tilted_history() -> Vec<RankedGame> {
        let mut games = Vec::new();
        for session in 0..12 {
            let start = session as i64 * DAY_MS;
            let results = [true, true, false, false, false];
            for (index, won) in results.iter().enumerate() {
                let started_at = start + index as i64 * HOUR_MS;
                games.push(game(started_at, *won, if *won { 20 } else { -20 }));
            }
        }
        games
    }

    #[test]
    fn should_show_lower_win_rate_after_loss_streak_when_player_tilts() {
        let report = analyze_tilt(&tilted_history(), 0).unwrap();
        let fresh = &report.by_loss_streak[0];
        let after_two = &report.by_loss_streak[2];
        assert!(after_two.smoothed_win_rate < fresh.smoothed_win_rate);
    }

    #[test]
    fn should_advise_break_when_current_session_is_on_a_loss_streak() {
        let history = tilted_history();
        let last_start = history.last().unwrap().started_at;
        let mut ongoing = history.clone();
        ongoing.push(game(last_start + DAY_MS, true, 20));
        ongoing.push(game(last_start + DAY_MS + HOUR_MS, false, -20));
        ongoing.push(game(last_start + DAY_MS + 2 * HOUR_MS, false, -20));
        let now = last_start + DAY_MS + 2 * HOUR_MS + HOUR_MS / 2;
        let report = analyze_tilt(&ongoing, now).unwrap();
        assert_eq!((report.next_game.loss_streak, report.next_game.session_game), (2, 4));
        assert!(report.next_game.should_take_break);
    }

    #[test]
    fn should_start_fresh_session_when_last_game_was_long_ago() {
        let history = tilted_history();
        let now = history.last().unwrap().started_at + 3 * DAY_MS;
        let report = analyze_tilt(&history, now).unwrap();
        assert_eq!((report.next_game.loss_streak, report.next_game.session_game), (0, 1));
    }

    #[test]
    fn should_use_only_games_with_known_rr_for_mmr() {
        let mut games = alternating_games(10, 3, 20, 15);
        for older in games.iter_mut().take(4) {
            older.rr_earned = None;
            older.rr_after = None;
        }
        let estimate = estimate_mmr(&games, &CurrentRank { tier: 19, rr: 50 });
        assert!(estimate.is_none(), "6 rated games is below the minimum");
        assert_eq!(build_insights(&games, 0).current, Some(CurrentRank { tier: 19, rr: 50 }));
    }

    #[test]
    fn should_solve_linear_system() {
        let solution = solve_3x3([[2.0, 1.0, 0.0], [1.0, 3.0, 1.0], [0.0, 1.0, 4.0]], [3.0, 5.0, 5.0]).unwrap();
        for (actual, expected) in solution.iter().zip([1.0, 1.0, 1.0]) {
            assert!((actual - expected).abs() < 1e-9);
        }
    }
}
