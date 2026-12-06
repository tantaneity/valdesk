mod riot;

use std::sync::{Arc, RwLock};

use riot::{RiotSession, Service, SessionInfo};
use serde_json::Value;
use tauri::State;

#[derive(Default)]
struct AppState {
    session: RwLock<Option<Arc<RiotSession>>>,
}

const POISONED_LOCK: &str = "session lock poisoned";

#[tauri::command]
async fn riot_connect(state: State<'_, AppState>) -> Result<SessionInfo, String> {
    let (session, info) = RiotSession::connect().await?;
    *state.session.write().map_err(|_| POISONED_LOCK)? = Some(Arc::new(session));
    Ok(info)
}

#[tauri::command]
async fn riot_request(
    state: State<'_, AppState>,
    service: Service,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    let session = state
        .session
        .read()
        .map_err(|_| POISONED_LOCK)?
        .clone()
        .ok_or("not connected to the Riot Client")?;
    session.request(service, &method, &path, body).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![riot_connect, riot_request])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
