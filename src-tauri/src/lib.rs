mod analytics;
mod db;
mod match_details;
mod riot;
mod round_stats;
mod sync;
mod web_auth;

use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use analytics::Insights;
use db::{Database, MatchRow, PlayerCard, Teammate};
use riot::{RiotSession, Service, SessionInfo};
use round_stats::{MatchRounds, RoundStats};
use sync::SyncReport;
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WindowEvent};
use web_auth::LoginMode;

#[derive(Default)]
struct AppState {
    session: RwLock<Option<Arc<RiotSession>>>,
}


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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState::default())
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
            get_own_presence
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
