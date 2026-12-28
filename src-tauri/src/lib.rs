mod accounts;
mod analytics;
mod db;
mod connect_ai;
mod game_content;
mod habits;
mod match_details;
mod mcp;
mod riot;
mod round_stats;
mod sync;
mod wardrobe;
mod web_auth;

use std::sync::{Arc, Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use accounts::SavedAccount;
use analytics::Insights;
use db::{Database, MatchRow, PlayerCard, Teammate};
use riot::{RiotSession, Service, SessionInfo};
use round_stats::{MatchRounds, RoundStats};
use sync::SyncReport;
use wardrobe::{LoadoutDraft, LoadoutFolder, Wardrobe};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WindowEvent};
use web_auth::{LoginMode, LoginProfile};

#[derive(Default)]
struct AppState {
    session: RwLock<Option<Arc<RiotSession>>>,
    unused_profile: Mutex<Option<LoginProfile>>,
}

const POISONED_LOCK: &str = "session lock poisoned";
const POISONED_DATABASE: &str = "database lock poisoned";
const POISONED_PROFILE: &str = "login profile lock poisoned";
const ACCOUNT_NOT_AVAILABLE: &str = "sign in to this account or open it in Riot Client";
const DATABASE_FILE: &str = "valdesk.sqlite3";
pub const MCP_FLAG: &str = "--mcp";
const CONTENT_FILE: &str = "game-content.json";
const MAX_PLAYER_MATCH_COUNT: usize = 100;
const TEAMMATE_MIN_GAMES: i64 = 3;

impl AppState {
    fn store(&self, session: Option<RiotSession>) -> Result<(), String> {
        let mut slot = self.session.write().map_err(|_| POISONED_LOCK)?;
        if let Some(previous) = slot.take() {
            previous.retire();
        }
        *slot = session.map(Arc::new);
        Ok(())
    }

    fn profile_for_new_login(&self) -> Result<LoginProfile, String> {
        let mut unused = self.unused_profile.lock().map_err(|_| POISONED_PROFILE)?;
        let profile = match *unused {
            Some(profile) => profile,
            None => LoginProfile::create()?,
        };
        *unused = Some(profile);
        Ok(profile)
    }

    fn mark_profile_used(&self, profile: LoginProfile) -> Result<(), String> {
        self.unused_profile.lock().map_err(|_| POISONED_PROFILE)?.take_if(|unused| *unused == profile);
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

type Connected = (RiotSession, SessionInfo);

fn now_ms() -> Result<i64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .map_err(|error| error.to_string())
}

async fn connect_web(
    app: &AppHandle,
    database: &Mutex<Database>,
    profile: LoginProfile,
    mode: LoginMode,
) -> Result<Connected, String> {
    let auth = web_auth::authorize(app, profile, mode).await?;
    let connected = RiotSession::connect_web(app.clone(), profile, auth).await?;
    let replaced = database
        .lock()
        .map_err(|_| POISONED_DATABASE)?
        .remember_account(connected.0.puuid(), Some(profile), now_ms()?)?;
    if let Some(Err(error)) = replaced.map(|old_profile| web_auth::forget_login(app, old_profile)) {
        eprintln!("could not clear the replaced login: {error}");
    }
    web_auth::clear_legacy_login(app)?;
    Ok(connected)
}

async fn connect_local(database: &Mutex<Database>) -> Result<Connected, String> {
    let connected = RiotSession::connect_local().await?;
    database
        .lock()
        .map_err(|_| POISONED_DATABASE)?
        .remember_account(connected.0.puuid(), None, now_ms()?)?;
    Ok(connected)
}

fn last_login_profile(app: &AppHandle, database: &Mutex<Database>) -> Result<Option<LoginProfile>, String> {
    let saved = database.lock().map_err(|_| POISONED_DATABASE)?.latest_login_profile()?;
    Ok(saved.or_else(|| web_auth::has_legacy_login(app).then_some(LoginProfile::Shared)))
}

#[tauri::command]
async fn riot_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
) -> Result<SessionInfo, String> {
    let (session, info) = match connect_local(&database).await {
        Ok(connected) => connected,
        Err(local_error) => {
            let profile = last_login_profile(&app, &database)?.ok_or(local_error)?;
            connect_web(&app, &database, profile, LoginMode::Silent).await?
        }
    };
    state.store(Some(session))?;
    Ok(info)
}

#[tauri::command]
async fn riot_login(
    app: AppHandle,
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    puuid: Option<String>,
) -> Result<SessionInfo, String> {
    let saved = match puuid {
        Some(puuid) => database.lock().map_err(|_| POISONED_DATABASE)?.login_profile(&puuid)?,
        None => None,
    };
    let profile = saved.map_or_else(|| state.profile_for_new_login(), Ok)?;
    let (session, info) = connect_web(&app, &database, profile, LoginMode::Interactive).await?;
    state.mark_profile_used(profile)?;
    state.store(Some(session))?;
    Ok(info)
}

#[tauri::command]
async fn riot_switch(
    app: AppHandle,
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    puuid: String,
) -> Result<SessionInfo, String> {
    let profile = database.lock().map_err(|_| POISONED_DATABASE)?.login_profile(&puuid)?;
    let local = RiotSession::connect_local().await.ok().filter(|(session, _)| session.puuid() == puuid);
    let (session, info) = match (local, profile) {
        (Some(connected), _) => {
            database.lock().map_err(|_| POISONED_DATABASE)?.remember_account(&puuid, None, now_ms()?)?;
            connected
        }
        (None, Some(profile)) => connect_web(&app, &database, profile, LoginMode::Silent).await?,
        (None, None) => return Err(ACCOUNT_NOT_AVAILABLE.to_string()),
    };
    state.store(Some(session))?;
    Ok(info)
}

#[tauri::command]
async fn list_accounts(database: State<'_, Mutex<Database>>) -> Result<Vec<SavedAccount>, String> {
    database.lock().map_err(|_| POISONED_DATABASE)?.list_accounts()
}

#[tauri::command]
async fn describe_account(database: State<'_, Mutex<Database>>, account: SavedAccount) -> Result<(), String> {
    database.lock().map_err(|_| POISONED_DATABASE)?.describe_account(&account)
}

#[tauri::command]
async fn get_own_presence(state: State<'_, AppState>) -> Result<Option<String>, String> {
    state.current()?.own_presence().await
}

#[tauri::command]
async fn riot_logout(
    app: AppHandle,
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    puuid: String,
) -> Result<(), String> {
    let profile = database.lock().map_err(|_| POISONED_DATABASE)?.login_profile(&puuid)?;
    if let Some(profile) = profile {
        web_auth::forget_login(&app, profile)?;
    }
    database.lock().map_err(|_| POISONED_DATABASE)?.remove_account(&puuid)?;
    if state.current().is_ok_and(|session| session.puuid() == puuid) {
        state.store(None)?;
    }
    Ok(())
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
    queue_id: Option<String>,
) -> Result<RoundStats, String> {
    let session = state.current()?;
    let player = puuid.as_deref().unwrap_or(session.puuid());
    let facts = database
        .lock()
        .map_err(|_| POISONED_DATABASE)?
        .read_match_details(player, queue_id.as_deref(), |document| round_stats::match_facts(document, player))?;
    Ok(round_stats::aggregate(&facts))
}

#[tauri::command]
async fn get_teammates(
    state: State<'_, AppState>,
    database: State<'_, Mutex<Database>>,
    puuid: Option<String>,
    queue_id: String,
) -> Result<Vec<Teammate>, String> {
    let session = state.current()?;
    let player = puuid.as_deref().unwrap_or(session.puuid());
    database.lock().map_err(|_| POISONED_DATABASE)?.teammates(player, &queue_id, TEAMMATE_MIN_GAMES)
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
    Ok(analytics::build_insights(&games, now_ms()?))
}

#[tauri::command]
async fn save_picture(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(picture) = request.body() else {
        return Err("expected picture bytes".to_string());
    };
    let folder = app.path().download_dir().map_err(|error| error.to_string())?;
    let path = folder.join(format!("valdesk-{}.png", now_ms()?));
    std::fs::write(&path, picture).map_err(|error| error.to_string())?;
    tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|error| error.to_string())
}

fn own_loadouts(app: &AppHandle, state: &AppState, puuid: &str) -> Result<LoadoutFolder, String> {
    if state.current()?.puuid() != puuid {
        return Err("another account is open now".to_string());
    }
    LoadoutFolder::open(&app.path().app_data_dir().map_err(|error| error.to_string())?, puuid)
}

#[tauri::command]
async fn save_wardrobe(app: AppHandle, state: State<'_, AppState>, puuid: String, wardrobe: Wardrobe) -> Result<(), String> {
    own_loadouts(&app, &state, &puuid)?.save_wardrobe(&wardrobe)
}

#[tauri::command]
async fn list_loadout_drafts(app: AppHandle, state: State<'_, AppState>, puuid: String) -> Result<Vec<LoadoutDraft>, String> {
    own_loadouts(&app, &state, &puuid)?.drafts()
}

#[tauri::command]
async fn remove_loadout_draft(app: AppHandle, state: State<'_, AppState>, puuid: String, id: String) -> Result<(), String> {
    own_loadouts(&app, &state, &puuid)?.remove_draft(&id)
}

fn app_context() -> tauri::Context {
    tauri::generate_context!()
}

pub fn run_mcp() -> Result<(), String> {
    let folder = dirs::data_dir().ok_or("no app data folder")?.join(&app_context().config().identifier);
    mcp::serve(&folder)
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
            riot_switch,
            riot_logout,
            list_accounts,
            describe_account,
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
            get_own_presence,
            save_picture,
            save_wardrobe,
            list_loadout_drafts,
            remove_loadout_draft,
            connect_ai::claude_code_command,
            connect_ai::add_to_claude
        ])
        .run(app_context())
        .expect("error while running tauri application");
}
