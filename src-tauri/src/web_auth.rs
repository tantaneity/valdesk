use std::fmt;
use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use serde_json::json;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::sync::oneshot;

use crate::riot::{Deployment, Tokens, read_json};

const AUTHORIZE_URL: &str = "https://auth.riotgames.com/authorize?redirect_uri=https%3A%2F%2Fplayvalorant.com%2Fopt_in&client_id=play-valorant-web-prod&response_type=token%20id_token&nonce=1&scope=account%20openid";
const REDIRECT_HOST: &str = "playvalorant.com";
const BLANK_PAGE: &str = "about:blank";
const ENTITLEMENTS_URL: &str = "https://entitlements.auth.riotgames.com/api/token/v1";
const USERINFO_URL: &str = "https://auth.riotgames.com/userinfo";
const GEO_URL: &str = "https://riot-geo.pas.si.riotgames.com/pas/v1/product/valorant";
pub const MAIN_WINDOW_LABEL: &str = "main";
const LOGIN_WINDOW_LABEL: &str = "riot-login";
const LOGIN_WINDOW_TITLE: &str = "Sign in with Riot";
const LOGIN_WINDOW_SIZE: (f64, f64) = (480.0, 720.0);
const LEGACY_LOGIN_MARKER_FILE: &str = "riot-web-login";
const SHARED_PROFILE_NAME: &str = "shared";
const PROFILE_ID_RADIX: u32 = 16;
const RIOT_COOKIE_DOMAINS: [&str; 2] = ["riotgames.com", "playvalorant.com"];
const SILENT_LOGIN_TIMEOUT: Duration = Duration::from_secs(15);
const TOKEN_REFRESH_MARGIN: Duration = Duration::from_secs(60);
static LOGIN_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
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

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum LoginProfile {
    Shared,
    Isolated(u128),
}

impl LoginProfile {
    pub fn create() -> Result<Self, String> {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| Self::Isolated(elapsed.as_nanos()))
            .map_err(|error| error.to_string())
    }

    fn window_label(self) -> String {
        match self {
            Self::Shared => LOGIN_WINDOW_LABEL.to_string(),
            Self::Isolated(_) => format!("{LOGIN_WINDOW_LABEL}-{self}"),
        }
    }
}

impl fmt::Display for LoginProfile {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Shared => formatter.write_str(SHARED_PROFILE_NAME),
            Self::Isolated(id) => write!(formatter, "{id:032x}"),
        }
    }
}

impl FromStr for LoginProfile {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, String> {
        if text == SHARED_PROFILE_NAME {
            return Ok(Self::Shared);
        }
        u128::from_str_radix(text, PROFILE_ID_RADIX)
            .map(Self::Isolated)
            .map_err(|error| format!("unreadable login profile {text}: {error}"))
    }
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

type LoginResult = Result<AuthTokens, String>;

struct PendingLogin {
    profile: LoginProfile,
    sender: oneshot::Sender<LoginResult>,
}

static PENDING_LOGIN: Mutex<Option<PendingLogin>> = Mutex::new(None);

fn deliver(profile: LoginProfile, result: LoginResult) {
    let Some(pending) = PENDING_LOGIN
        .lock()
        .ok()
        .and_then(|mut slot| slot.take_if(|pending| pending.profile == profile))
    else {
        return;
    };
    if pending.sender.send(result).is_err() {
        eprintln!("login result dropped: nobody is waiting for it");
    }
}

fn parse_url(raw: &str) -> Result<Url, String> {
    raw.parse().map_err(|error| format!("bad URL {raw}: {error}"))
}

fn login_window(app: &AppHandle, profile: LoginProfile) -> Result<WebviewWindow, String> {
    let label = profile.window_label();
    if let Some(window) = app.get_webview_window(&label) {
        return Ok(window);
    }
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(parse_url(BLANK_PAGE)?));
    if let LoginProfile::Isolated(id) = profile {
        builder = builder.profile_identifier(id.to_be_bytes());
    }
    let window = builder
        .title(LOGIN_WINDOW_TITLE)
        .inner_size(LOGIN_WINDOW_SIZE.0, LOGIN_WINDOW_SIZE.1)
        .visible(false)
        .on_navigation(move |url| match parse_redirect(url) {
            Some(tokens) => {
                deliver(profile, Ok(tokens));
                false
            }
            None => true,
        })
        .on_page_load(move |window, payload| {
            if payload.event() != PageLoadEvent::Finished {
                return;
            }
            if let Some(tokens) = window.url().ok().as_ref().and_then(parse_redirect) {
                deliver(profile, Ok(tokens));
            }
        })
        .build()
        .map_err(|error| error.to_string())?;

    let handle = window.clone();
    window.on_window_event(move |event| {
        let WindowEvent::CloseRequested { api, .. } = event else {
            return;
        };
        api.prevent_close();
        if let Err(error) = handle.hide() {
            eprintln!("could not hide login window: {error}");
        }
        deliver(profile, Err("login window was closed".to_string()));
    });
    Ok(window)
}

pub async fn authorize(app: &AppHandle, profile: LoginProfile, mode: LoginMode) -> LoginResult {
    let _login_guard = LOGIN_LOCK.lock().await;
    let (sender, receiver) = oneshot::channel();
    *PENDING_LOGIN.lock().map_err(|_| "login state lock poisoned")? = Some(PendingLogin { profile, sender });

    let window = login_window(app, profile)?;
    window.navigate(parse_url(AUTHORIZE_URL)?).map_err(|error| error.to_string())?;
    if mode == LoginMode::Interactive {
        window.show().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
    }

    let cancelled = || Err("login was cancelled".to_string());
    let outcome = match mode {
        LoginMode::Interactive => receiver.await.unwrap_or_else(|_| cancelled()),
        LoginMode::Silent => match tokio::time::timeout(SILENT_LOGIN_TIMEOUT, receiver).await {
            Ok(received) => received.unwrap_or_else(|_| cancelled()),
            Err(_) => Err("Riot session expired, sign in again".to_string()),
        },
    };
    window.hide().map_err(|error| error.to_string())?;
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

fn legacy_login_marker(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join(LEGACY_LOGIN_MARKER_FILE))
        .map_err(|error| error.to_string())
}

pub fn has_legacy_login(app: &AppHandle) -> bool {
    legacy_login_marker(app).is_ok_and(|marker| marker.exists())
}

pub fn clear_legacy_login(app: &AppHandle) -> Result<(), String> {
    let marker = legacy_login_marker(app)?;
    if marker.exists() {
        std::fs::remove_file(marker).map_err(|error| error.to_string())?;
    }
    Ok(())
}

fn is_riot_domain(domain: &str) -> bool {
    let host = domain.trim_start_matches('.');
    RIOT_COOKIE_DOMAINS
        .iter()
        .any(|riot| host == *riot || host.strip_suffix(riot).is_some_and(|prefix| prefix.ends_with('.')))
}

fn delete_riot_cookies(window: &WebviewWindow) -> Result<(), String> {
    for cookie in window.cookies().map_err(|error| error.to_string())? {
        if cookie.domain().is_some_and(is_riot_domain) {
            window.delete_cookie(cookie).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

pub fn forget_login(app: &AppHandle, profile: LoginProfile) -> Result<(), String> {
    let window = login_window(app, profile)?;
    match profile {
        LoginProfile::Shared => delete_riot_cookies(&window),
        LoginProfile::Isolated(_) => window.clear_all_browsing_data().map_err(|error| error.to_string()),
    }
}

struct CachedTokens {
    tokens: Tokens,
    expires_at: SystemTime,
}

pub struct WebLogin {
    app: AppHandle,
    profile: LoginProfile,
    http: reqwest::Client,
    cached: tokio::sync::Mutex<CachedTokens>,
}

impl WebLogin {
    pub async fn new(
        app: AppHandle,
        profile: LoginProfile,
        http: reqwest::Client,
        auth: &AuthTokens,
    ) -> Result<Self, String> {
        let entitlements_token = fetch_entitlements(&http, &auth.access_token).await?;
        let cached = CachedTokens {
            tokens: Tokens {
                access_token: auth.access_token.clone(),
                entitlements_token,
            },
            expires_at: SystemTime::now() + auth.expires_in,
        };
        Ok(Self {
            app,
            profile,
            http,
            cached: tokio::sync::Mutex::new(cached),
        })
    }

    pub async fn tokens(&self) -> Result<Tokens, String> {
        let mut cached = self.cached.lock().await;
        if SystemTime::now() + TOKEN_REFRESH_MARGIN < cached.expires_at {
            return Ok(cached.tokens.clone());
        }
        let auth = authorize(&self.app, self.profile, LoginMode::Silent).await?;
        cached.tokens = Tokens {
            entitlements_token: fetch_entitlements(&self.http, &auth.access_token).await?,
            access_token: auth.access_token,
        };
        cached.expires_at = SystemTime::now() + auth.expires_in;
        Ok(cached.tokens.clone())
    }

    pub async fn expire(&self) {
        self.cached.lock().await.expires_at = SystemTime::UNIX_EPOCH;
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
    fn should_restore_profile_when_read_back_from_text() {
        for profile in [LoginProfile::Shared, LoginProfile::Isolated(42), LoginProfile::Isolated(u128::MAX)] {
            assert_eq!(profile.to_string().parse(), Ok(profile));
        }
        assert!("not a profile".parse::<LoginProfile>().is_err());
    }

    #[test]
    fn should_match_only_riot_hosts_when_filtering_cookies() {
        assert!(is_riot_domain(".riotgames.com"));
        assert!(is_riot_domain("auth.riotgames.com"));
        assert!(!is_riot_domain("notriotgames.com"));
        assert!(!is_riot_domain("localhost"));
    }

    #[test]
    fn should_map_latin_regions_to_na_shard() {
        assert_eq!(shard_for_region("latam"), "na");
        assert_eq!(shard_for_region("br"), "na");
        assert_eq!(shard_for_region("eu"), "eu");
    }
}
