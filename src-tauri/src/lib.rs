mod riot;
mod web_auth;

use std::sync::{Arc, RwLock};

use riot::{RiotSession, Service, SessionInfo};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WindowEvent};
use web_auth::LoginMode;

#[derive(Default)]
struct AppState {
    session: RwLock<Option<Arc<RiotSession>>>,
}

const POISONED_LOCK: &str = "session lock poisoned";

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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .on_window_event(|window, event| {
            if window.label() == web_auth::MAIN_WINDOW_LABEL && matches!(event, WindowEvent::Destroyed) {
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![riot_connect, riot_login, riot_logout, riot_request])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
