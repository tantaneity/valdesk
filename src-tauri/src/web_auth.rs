use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::json;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tokio::sync::oneshot;

use crate::riot::{Deployment, Tokens, read_json};

const AUTHORIZE_URL: &str = "https://auth.riotgames.com/authorize?redirect_uri=https%3A%2F%2Fplayvalorant.com%2Fopt_in&client_id=play-valorant-web-prod&response_type=token%20id_token&nonce=1&scope=account%20openid";
const REDIRECT_HOST: &str = "playvalorant.com";
const ENTITLEMENTS_URL: &str = "https://entitlements.auth.riotgames.com/api/token/v1";
const USERINFO_URL: &str = "https://auth.riotgames.com/userinfo";
const GEO_URL: &str = "https://riot-geo.pas.si.riotgames.com/pas/v1/product/valorant";
const LOGIN_WINDOW_LABEL: &str = "riot-login";
const LOGIN_WINDOW_TITLE: &str = "Sign in with Riot";
const LOGIN_WINDOW_SIZE: (f64, f64) = (480.0, 720.0);
const LOGIN_MARKER_FILE: &str = "riot-web-login";
const SILENT_LOGIN_TIMEOUT: Duration = Duration::from_secs(15);
const TOKEN_REFRESH_MARGIN: Duration = Duration::from_secs(60);
const SHARDS_BY_REGION: [(&str, &str); 3] = [("latam", "na"), ("br", "na"), ("pbe", "pbe")];

#[derive(Debug, PartialEq)]
pub struct AuthTokens {
    pub access_token: String,
    pub id_token: String,
    pub expires_in: Duration,
}

#[derive(Clone, Copy, PartialEq)]
pub enum LoginMode {
    Interactive,
    Silent,
}

#[derive(Deserialize)]
struct EntitlementsResponse {
    entitlements_token: String,
}

#[derive(Deserialize)]
struct UserInfo {
    sub: String,
}

#[derive(Deserialize)]
struct GeoAffinities {
    live: String,
}

#[derive(Deserialize)]
struct GeoResponse {
    affinities: GeoAffinities,
}

pub fn parse_redirect(url: &Url) -> Option<AuthTokens> {
    if url.host_str() != Some(REDIRECT_HOST) {
        return None;
    }
    let fragment = url.fragment()?;
    let field = |name: &str| {
        fragment
            .split('&')
            .filter_map(|pair| pair.split_once('='))
            .find(|(key, _)| *key == name)
            .map(|(_, value)| value.to_string())
    };
    Some(AuthTokens {
        access_token: field("access_token")?,
        id_token: field("id_token")?,
        expires_in: Duration::from_secs(field("expires_in")?.parse().ok()?),
    })
}

pub fn shard_for_region(region: &str) -> String {
    SHARDS_BY_REGION
        .iter()
        .find(|(candidate, _)| *candidate == region)
        .map_or(region, |(_, shard)| shard)
        .to_string()
}

type TokenSender = Arc<Mutex<Option<oneshot::Sender<Result<AuthTokens, String>>>>>;

fn deliver(sender: &TokenSender, result: Result<AuthTokens, String>) {
    let Some(sender) = sender.lock().ok().and_then(|mut slot| slot.take()) else {
        return;
    };
    if sender.send(result).is_err() {
        eprintln!("login result dropped: nobody is waiting for it");
    }
}

pub async fn authorize(app: &AppHandle, mode: LoginMode) -> Result<AuthTokens, String> {
    if let Some(stale) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        stale.destroy().map_err(|error| error.to_string())?;
    }
    let (sender, receiver) = oneshot::channel();
    let sender: TokenSender = Arc::new(Mutex::new(Some(sender)));
    let navigation_sender = sender.clone();
    let page_load_sender = sender.clone();
    let close_sender = sender.clone();

    let window = WebviewWindowBuilder::new(
        app,
        LOGIN_WINDOW_LABEL,
        WebviewUrl::External(AUTHORIZE_URL.parse().map_err(|error| format!("{error}"))?),
    )
    .title(LOGIN_WINDOW_TITLE)
    .inner_size(LOGIN_WINDOW_SIZE.0, LOGIN_WINDOW_SIZE.1)
    .visible(mode == LoginMode::Interactive)
    .on_navigation(move |url| match parse_redirect(url) {
        Some(tokens) => {
            deliver(&navigation_sender, Ok(tokens));
            false
        }
        None => true,
    })
    .on_page_load(move |window, payload| {
        if payload.event() != PageLoadEvent::Finished {
            return;
        }
        if let Some(tokens) = window.url().ok().as_ref().and_then(parse_redirect) {
            deliver(&page_load_sender, Ok(tokens));
        }
    })
    .build()
    .map_err(|error| error.to_string())?;

    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            deliver(&close_sender, Err("login window was closed".to_string()));
        }
    });

    let cancelled = || Err("login was cancelled".to_string());
    let outcome = match mode {
        LoginMode::Interactive => receiver.await.unwrap_or_else(|_| cancelled()),
        LoginMode::Silent => match tokio::time::timeout(SILENT_LOGIN_TIMEOUT, receiver).await {
            Ok(received) => received.unwrap_or_else(|_| cancelled()),
            Err(_) => Err("Riot session expired, sign in again".to_string()),
        },
    };
    if let Some(window) = app.get_webview_window(LOGIN_WINDOW_LABEL) {
        window.destroy().map_err(|error| error.to_string())?;
    }
    outcome
}

pub async fn fetch_entitlements(http: &reqwest::Client, access_token: &str) -> Result<String, String> {
    let response = http
        .post(ENTITLEMENTS_URL)
        .bearer_auth(access_token)
        .json(&json!({}))
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let entitlements: EntitlementsResponse = read_json(response).await?;
    Ok(entitlements.entitlements_token)
}

pub async fn fetch_puuid(http: &reqwest::Client, access_token: &str) -> Result<String, String> {
    let response = http
        .get(USERINFO_URL)
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let user: UserInfo = read_json(response).await?;
    Ok(user.sub)
}

pub async fn fetch_deployment(http: &reqwest::Client, tokens: &AuthTokens) -> Result<Deployment, String> {
    let response = http
        .put(GEO_URL)
        .bearer_auth(&tokens.access_token)
        .json(&json!({ "id_token": tokens.id_token }))
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let geo: GeoResponse = read_json(response).await?;
    Ok(Deployment {
        shard: shard_for_region(&geo.affinities.live),
        region: geo.affinities.live,
    })
}

fn login_marker(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join(LOGIN_MARKER_FILE))
        .map_err(|error| error.to_string())
}

pub fn has_remembered_login(app: &AppHandle) -> bool {
    login_marker(app).is_ok_and(|marker| marker.exists())
}

pub fn remember_login(app: &AppHandle) -> Result<(), String> {
    let marker = login_marker(app)?;
    if let Some(directory) = marker.parent() {
        std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    }
    std::fs::write(marker, []).map_err(|error| error.to_string())
}

pub fn forget_login(app: &AppHandle) -> Result<(), String> {
    let marker = login_marker(app)?;
    if marker.exists() {
        std::fs::remove_file(marker).map_err(|error| error.to_string())?;
    }
    let main_window = app.get_webview_window("main").ok_or("main window not found")?;
    main_window.clear_all_browsing_data().map_err(|error| error.to_string())
}

struct CachedTokens {
    tokens: Tokens,
    expires_at: Instant,
}

pub struct WebLogin {
    app: AppHandle,
    http: reqwest::Client,
    cached: tokio::sync::Mutex<CachedTokens>,
}

impl WebLogin {
    pub async fn new(app: AppHandle, http: reqwest::Client, auth: &AuthTokens) -> Result<Self, String> {
        let entitlements_token = fetch_entitlements(&http, &auth.access_token).await?;
        let cached = CachedTokens {
            tokens: Tokens {
                access_token: auth.access_token.clone(),
                entitlements_token,
            },
            expires_at: Instant::now() + auth.expires_in,
        };
        Ok(Self {
            app,
            http,
            cached: tokio::sync::Mutex::new(cached),
        })
    }

    pub async fn tokens(&self) -> Result<Tokens, String> {
        let mut cached = self.cached.lock().await;
        if Instant::now() + TOKEN_REFRESH_MARGIN < cached.expires_at {
            return Ok(cached.tokens.clone());
        }
        let auth = authorize(&self.app, LoginMode::Silent).await?;
        cached.tokens = Tokens {
            entitlements_token: fetch_entitlements(&self.http, &auth.access_token).await?,
            access_token: auth.access_token,
        };
        cached.expires_at = Instant::now() + auth.expires_in;
        Ok(cached.tokens.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn should_extract_tokens_when_redirect_has_fragment() {
        let url: Url = "https://playvalorant.com/opt_in#access_token=abc.def&scope=openid&id_token=xyz&token_type=Bearer&expires_in=3600"
            .parse()
            .unwrap();
        assert_eq!(
            parse_redirect(&url),
            Some(AuthTokens {
                access_token: "abc.def".into(),
                id_token: "xyz".into(),
                expires_in: Duration::from_secs(3600),
            })
        );
    }

    #[test]
    fn should_ignore_url_when_host_is_not_redirect() {
        let url: Url = "https://auth.riotgames.com/login#access_token=abc&id_token=xyz&expires_in=1".parse().unwrap();
        assert_eq!(parse_redirect(&url), None);
    }

    #[test]
    fn should_ignore_redirect_when_tokens_are_missing() {
        let url: Url = "https://playvalorant.com/opt_in#error=login_required".parse().unwrap();
        assert_eq!(parse_redirect(&url), None);
    }

    #[test]
    fn should_map_latin_regions_to_na_shard() {
        assert_eq!(shard_for_region("latam"), "na");
        assert_eq!(shard_for_region("br"), "na");
        assert_eq!(shard_for_region("eu"), "eu");
    }
}
