mod analytics;
mod coach;
mod db;
mod match_details;
mod network;
mod riot;
mod round_stats;
mod sync;
mod web_auth;
mod win_model;

use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use analytics::Insights;
use coach::CoachReport;
use db::{Database, MatchRow, PlayerCard, Teammate};
use riot::{RiotSession, Service, SessionInfo};
use round_stats::{MatchRounds, RoundStats};
use sync::SyncReport;
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WindowEvent};
use web_auth::LoginMode;
use win_model::{MatchTimeline, ModelQuality, WinModel};

#[derive(Default)]
struct AppState {
    session: RwLock<Option<Arc<RiotSession>>>,
}

struct TrainedCoach {
    match_count: i64,
    model: WinModel,
    quality: ModelQuality,
    timelines: Vec<MatchTimeline>,
}

#[derive(Default)]
struct CoachCache(Mutex<Option<Arc<TrainedCoach>>>);

const POISONED_LOCK: &str = "session lock poisoned";
const POISONED_DATABASE: &str = "database lock poisoned";
const DATABASE_FILE: &str = "valdesk.sqlite3";
const MAX_PLAYER_MATCH_COUNT: usize = 100;
const ROUND_STATS_MATCHES: i64 = 100;
const TEAMMATE_MIN_GAMES: i64 = 3;

impl AppState {
    fn store(&self, session: Option<RiotSession>) -> Result<(), String> {
        *self.session.write().map_err(|_| POISONED_LOCK)? = session.map(Arc::new);
        Ok(())
    }

    fn current(&self) -> Result<Arc<RiotSession>, String> {
        self.session
            .read()
            .map_err(|_| POISONED_LOCK)?
            .clone()
            .ok_or_else(|| "not connected to Riot".to_string())
    }
}

async fn connect_web(app: &AppHandle, mode: LoginMode) -> Result<(RiotSession, SessionInfo), String> {
    let auth = web_auth::authorize(app, mode).await?;
    let connected = RiotSession::connect_web(app.clone(), auth).await?;
    web_auth::remember_login(app)?;
    Ok(connected)
}

#[tauri::command]
async fn riot_connect(app: AppHandle, state: State<'_, AppState>) -> Result<SessionInfo, String> {
    let (session, info) = match RiotSession::connect_local().await {
        Ok(connected) => connected,
        Err(local_error) if !web_auth::has_remembered_login(&app) => return Err(local_error),
        Err(_) => connect_web(&app, LoginMode::Silent).await?,
    };
    state.store(Some(session))?;
    Ok(info)
}

#[tauri::command]
async fn riot_login(app: AppHandle, state: State<'_, AppState>) -> Result<SessionInfo, String> {
    let (session, info) = connect_web(&app, LoginMode::Interactive).await?;
    state.store(Some(session))?;
    Ok(info)
}

#[tauri::command]
async fn get_own_presence(state: State<'_, AppState>) -> Result<Option<String>, String> {
    state.current()?.own_presence().await
}

#[tauri::command]
async fn riot_logout(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    web_auth::forget_login(&app)?;
    state.store(None)
}

#[tauri::command]
async fn riot_request(
    state: State<'_, AppState>,
    service: Service,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    state.current()?.request(service, &method, &path, body).await
}

#[tauri::command]
async fn sync_matches(
    app: AppHandle,
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
) -> Result<SyncReport, String> {
    let session = state.current()?;
    sync::sync_matches(&app, &session, &database).await
}

#[tauri::command]
async fn sync_player_matches(
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    puuid: String,
    match_count: usize,
) -> Result<SyncReport, String> {
    let session = state.current()?;
    sync::sync_player(&session, &database, &puuid, match_count.clamp(1, MAX_PLAYER_MATCH_COUNT)).await
}

#[tauri::command]
async fn list_matches(
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    limit: i64,
    puuid: Option<String>,
) -> Result<Vec<MatchRow>, String> {
    let session = state.current()?;
    let player = puuid.as_deref().unwrap_or(session.puuid());
    database.lock().map_err(|_| POISONED_DATABASE)?.list_matches(player, limit)
}

#[tauri::command]
async fn get_player_card(database: State<'_, Mutex<Database>>, puuid: String) -> Result<Option<PlayerCard>, String> {
    database.lock().map_err(|_| POISONED_DATABASE)?.player_card(&puuid)
}

#[tauri::command]
async fn get_scoreboard(database: State<'_, Mutex<Database>>, match_id: String) -> Result<Vec<MatchRow>, String> {
    database.lock().map_err(|_| POISONED_DATABASE)?.scoreboard(&match_id)
}

#[tauri::command]
async fn get_round_stats(
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    puuid: Option<String>,
) -> Result<RoundStats, String> {
    let session = state.current()?;
    let player = puuid.as_deref().unwrap_or(session.puuid());
    let documents = database.lock().map_err(|_| POISONED_DATABASE)?.competitive_details_json(player, ROUND_STATS_MATCHES)?;
    let facts = documents
        .iter()
        .map(|document| round_stats::match_facts(document, player))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(round_stats::aggregate(&facts))
}

#[tauri::command]
async fn get_teammates(
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    puuid: Option<String>,
) -> Result<Vec<Teammate>, String> {
    let session = state.current()?;
    let player = puuid.as_deref().unwrap_or(session.puuid());
    database.lock().map_err(|_| POISONED_DATABASE)?.teammates(player, TEAMMATE_MIN_GAMES)
}

#[tauri::command]
async fn get_match_rounds(
    database: State<'_, Mutex<Database>>,
    match_id: String,
    puuid: String,
) -> Result<MatchRounds, String> {
    let document = database
        .lock()
        .map_err(|_| POISONED_DATABASE)?
        .match_details_json(&match_id)?
        .ok_or_else(|| format!("Match {match_id} is not saved yet"))?;
    round_stats::match_rounds(&document, &puuid)
}

#[tauri::command]
async fn get_insights(state: State<'_, AppState>, database: State<'_, Mutex<Database>>) -> Result<Insights, String> {
    let session = state.current()?;
    let games = database.lock().map_err(|_| POISONED_DATABASE)?.ranked_games(session.puuid())?;
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis() as i64;
    Ok(analytics::build_insights(&games, now_ms))
}

fn train_coach(match_count: i64, documents: Vec<String>) -> Option<TrainedCoach> {
    let timelines: Vec<MatchTimeline> = documents.iter().filter_map(|document| win_model::parse_timeline(document)).collect();
    let (model, quality) = win_model::train(&timelines)?;
    Some(TrainedCoach { match_count, model, quality, timelines })
}

async fn trained_coach(
    database: &Mutex<Database>,
    cache: &CoachCache,
) -> Result<Option<Arc<TrainedCoach>>, String> {
    let match_count = database.lock().map_err(|_| POISONED_DATABASE)?.match_count()?;
    let cached = cache.0.lock().map_err(|_| POISONED_LOCK)?.clone();
    if let Some(trained) = cached.filter(|trained| trained.match_count == match_count) {
        return Ok(Some(trained));
    }
    let documents = database.lock().map_err(|_| POISONED_DATABASE)?.all_details_json()?;
    let trained = tauri::async_runtime::spawn_blocking(move || train_coach(match_count, documents))
        .await
        .map_err(|error| error.to_string())?
        .map(Arc::new);
    *cache.0.lock().map_err(|_| POISONED_LOCK)? = trained.clone();
    Ok(trained)
}

#[tauri::command]
async fn get_coach_report(
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    cache: State<'_, CoachCache>,
    puuid: Option<String>,
) -> Result<Option<CoachReport>, String> {
    let session = state.current()?;
    let player = puuid.unwrap_or_else(|| session.puuid().to_string());
    let Some(trained) = trained_coach(&database, &cache).await? else { return Ok(None) };
    let report = tauri::async_runtime::spawn_blocking(move || {
        coach::build_report(&trained.model, &trained.quality, &trained.timelines, &player)
    })
    .await
    .map_err(|error| error.to_string())?;
    Ok(Some(report))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
        .manage(CoachCache::default())
        .setup(|app| {
            let path = app.path().app_data_dir()?.join(DATABASE_FILE);
            app.manage(Mutex::new(Database::open(&path).map_err(|error| error.to_string())?));
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == web_auth::MAIN_WINDOW_LABEL && matches!(event, WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            riot_connect,
            riot_login,
            riot_logout,
            riot_request,
            sync_matches,
            sync_player_matches,
            list_matches,
            get_scoreboard,
            get_player_card,
            get_insights,
            get_round_stats,
            get_match_rounds,
            get_teammates,
            get_coach_report,
            get_own_presence
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    const DATABASE_VARIABLE: &str = "VALDESK_DB";
    const PLAYER_VARIABLE: &str = "VALDESK_PUUID";

    #[test]
    #[ignore = "needs a real match database in VALDESK_DB"]
    fn should_beat_the_alive_count_baseline_when_trained_on_real_matches() {
        let path = std::env::var(DATABASE_VARIABLE).expect("VALDESK_DB is not set");
        let database = Database::open(std::path::Path::new(&path)).unwrap();
        let documents = database.all_details_json().unwrap();
        let trained = train_coach(0, documents).expect("not enough rounds to train");
        println!("{:#?}", trained.quality);
        if let Ok(puuid) = std::env::var(PLAYER_VARIABLE) {
            let report = coach::build_report(&trained.model, &trained.quality, &trained.timelines, &puuid);
            println!("{}", serde_json::to_string_pretty(&report).unwrap());
        }
        assert!(trained.quality.model_log_loss < trained.quality.baseline_log_loss);
    }
}
