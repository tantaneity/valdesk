use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};

use crate::db::{Database, RankUpdate};
use crate::match_details::{MatchDetails, summarize_players};
use crate::riot::{RiotSession, Service};

const HISTORY_PAGE_SIZE: usize = 25;
const RANK_UPDATES_PAGE_SIZE: usize = 20;
const REQUEST_SPACING: Duration = Duration::from_millis(250);
const RATE_LIMIT_BACKOFF: Duration = Duration::from_secs(5);
const MAX_RATE_LIMIT_RETRIES: u32 = 4;
const RATE_LIMITED_STATUS: &str = "429";
const OUT_OF_RANGE_STATUS: &str = "400";
const SYNC_PROGRESS_EVENT: &str = "match-sync";
const POISONED_DATABASE: &str = "database lock poisoned";

static SYNC_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct HistoryPage {
    total: usize,
    history: Vec<HistoryEntry>,
}

#[derive(Deserialize)]
struct HistoryEntry {
    #[serde(rename = "MatchID")]
    match_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct RankUpdatesPage {
    matches: Vec<RankUpdate>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SyncProgress {
    done: usize,
    total: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub new_matches: usize,
    pub failed_matches: usize,
    pub new_rank_updates: usize,
}

async fn get_with_retry(session: &RiotSession, path: &str) -> Result<Value, String> {
    let mut attempt = 0;
    loop {
        match session.request(Service::Pd, "GET", path, None).await {
            Err(error) if error.starts_with(RATE_LIMITED_STATUS) && attempt < MAX_RATE_LIMIT_RETRIES => {
                attempt += 1;
                tokio::time::sleep(RATE_LIMIT_BACKOFF * attempt).await;
            }
            result => return result,
        }
    }
}

fn parse<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, String> {
    serde_json::from_value(value).map_err(|error| format!("unexpected response: {error}"))
}

async fn fetch_match_ids(session: &RiotSession, puuid: &str, limit: usize) -> Result<Vec<String>, String> {
    let mut match_ids = Vec::new();
    loop {
        let start = match_ids.len();
        let path = format!(
            "/match-history/v1/history/{puuid}?startIndex={start}&endIndex={}",
            start + HISTORY_PAGE_SIZE.min(limit - start)
        );
        let page: HistoryPage = parse(get_with_retry(session, &path).await?)?;
        let is_last_page = page.history.is_empty();
        match_ids.extend(page.history.into_iter().map(|entry| entry.match_id));
        if is_last_page || match_ids.len() >= page.total.min(limit) {
            return Ok(match_ids);
        }
    }
}

async fn missing_match_ids(
    session: &RiotSession,
    database: &Mutex<Database>,
    puuid: &str,
    limit: usize,
) -> Result<Vec<String>, String> {
    let known = database.lock().map_err(|_| POISONED_DATABASE)?.known_match_ids()?;
    Ok(fetch_match_ids(session, puuid, limit)
        .await?
        .into_iter()
        .filter(|match_id| !known.contains(match_id))
        .collect())
}

async fn store_match(session: &RiotSession, database: &Mutex<Database>, match_id: &str) -> Result<(), String> {
    let value = get_with_retry(session, &format!("/match-details/v1/matches/{match_id}")).await?;
    let details_json = value.to_string();
    let details: MatchDetails = parse(value)?;
    let players = summarize_players(&details);
    database
        .lock()
        .map_err(|_| POISONED_DATABASE)?
        .save_match(&details.match_info, &players, &details_json)
}

async fn sync_rank_updates(session: &RiotSession, database: &Mutex<Database>, puuid: &str) -> Result<usize, String> {
    let mut start = 0;
    let mut inserted_total = 0;
    loop {
        let path = format!(
            "/mmr/v1/players/{puuid}/competitiveupdates?startIndex={start}&endIndex={}&queue=competitive",
            start + RANK_UPDATES_PAGE_SIZE
        );
        let value = match get_with_retry(session, &path).await {
            Ok(value) => value,
            Err(error) if start > 0 && error.starts_with(OUT_OF_RANGE_STATUS) => return Ok(inserted_total),
            Err(error) => return Err(error),
        };
        let page: RankUpdatesPage = parse(value)?;
        if page.matches.is_empty() {
            return Ok(inserted_total);
        }
        let inserted = database
            .lock()
            .map_err(|_| POISONED_DATABASE)?
            .save_rank_updates(puuid, &page.matches)?;
        inserted_total += inserted;
        if inserted == 0 {
            return Ok(inserted_total);
        }
        start += RANK_UPDATES_PAGE_SIZE;
    }
}

fn report_progress(app: &AppHandle, done: usize, total: usize) {
    if let Err(error) = app.emit(SYNC_PROGRESS_EVENT, SyncProgress { done, total }) {
        eprintln!("could not report sync progress: {error}");
    }
}

async fn store_matches(
    session: &RiotSession,
    database: &Mutex<Database>,
    match_ids: &[String],
    on_stored: impl Fn(usize),
) -> SyncReport {
    let mut report = SyncReport { new_matches: 0, failed_matches: 0, new_rank_updates: 0 };
    for (index, match_id) in match_ids.iter().enumerate() {
        match store_match(session, database, match_id).await {
            Ok(()) => report.new_matches += 1,
            Err(error) => {
                eprintln!("match {match_id} skipped: {error}");
                report.failed_matches += 1;
            }
        }
        on_stored(index + 1);
        tokio::time::sleep(REQUEST_SPACING).await;
    }
    report
}

pub async fn sync_matches(app: &AppHandle, session: &RiotSession, database: &Mutex<Database>) -> Result<SyncReport, String> {
    let _sync_guard = SYNC_LOCK.lock().await;
    let missing = missing_match_ids(session, database, session.puuid(), usize::MAX).await?;
    report_progress(app, 0, missing.len());
    let mut report = store_matches(session, database, &missing, |done| report_progress(app, done, missing.len())).await;
    report.new_rank_updates = sync_rank_updates(session, database, session.puuid()).await?;
    Ok(report)
}

pub async fn sync_player(
    session: &RiotSession,
    database: &Mutex<Database>,
    puuid: &str,
    match_count: usize,
) -> Result<SyncReport, String> {
    let _sync_guard = SYNC_LOCK.lock().await;
    let missing = missing_match_ids(session, database, puuid, match_count).await?;
    let mut report = store_matches(session, database, &missing, |_| {}).await;
    report.new_rank_updates = sync_rank_updates(session, database, puuid).await?;
    Ok(report)
}
