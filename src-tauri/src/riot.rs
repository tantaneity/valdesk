use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

use crate::web_auth::{self, AuthTokens, LoginProfile, WebLogin};

const LOCAL_HOST: &str = "https://127.0.0.1";
const RATE_LIMIT_BACKOFF: Duration = Duration::from_secs(3);
const MAX_RATE_LIMIT_RETRIES: u32 = 4;
const LOCAL_USER: &str = "riot";
const PRESENCES_PATH: &str = "/chat/v4/presences";
const VALORANT_PRODUCT: &str = "valorant";
const LOCKFILE_PATH: &str = "Riot Games/Riot Client/Config/lockfile";
const SHOOTER_LOG_PATH: &str = "VALORANT/Saved/Logs/ShooterGame.log";
const VERSION_URL: &str = "https://valorant-api.com/v1/version";
const GLZ_MARKER: &str = "https://glz-";
const GLZ_REGION_END: &str = "-1.";
const PVP_DOMAIN: &str = ".a.pvp.net";
const ACCOUNT_API: &str = "https://api.account.riotgames.com";
const LOCKFILE_FIELD_COUNT: usize = 5;
const RETIRED_SESSION: &str = "account was switched";
const DEBUG_BODY_PREVIEW_CHARS: usize = 600;
const CLIENT_PLATFORM: &str = "ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9";

#[derive(Debug, PartialEq)]
pub struct Lockfile {
    pub port: u16,
    pub password: String,
}

#[derive(Debug, PartialEq, Clone)]
pub struct Deployment {
    pub region: String,
    pub shard: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub puuid: String,
    pub region: String,
    pub shard: String,
    pub is_web_login: bool,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Service {
    Pd,
    Glz,
    Shared,
    Account,
}

#[derive(Deserialize)]
struct PresenceList {
    presences: Vec<Presence>,
}

#[derive(Deserialize)]
struct Presence {
    puuid: String,
    #[serde(default)]
    product: String,
    #[serde(default)]
    private: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalTokens {
    access_token: String,
    token: String,
    subject: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VersionData {
    riot_client_version: String,
}

#[derive(Deserialize)]
struct VersionResponse {
    data: VersionData,
}

pub fn parse_lockfile(contents: &str) -> Result<Lockfile, String> {
    let fields: Vec<&str> = contents.trim().split(':').collect();
    if fields.len() != LOCKFILE_FIELD_COUNT {
        return Err(format!("unexpected lockfile format: {} fields", fields.len()));
    }
    let port = fields[2]
        .parse()
        .map_err(|_| format!("lockfile port is not a number: {}", fields[2]))?;
    Ok(Lockfile {
        port,
        password: fields[3].to_string(),
    })
}

pub fn parse_deployment(log: &str) -> Option<Deployment> {
    let region_start = log.rfind(GLZ_MARKER)? + GLZ_MARKER.len();
    let from_region = &log[region_start..];
    let region_end = from_region.find(GLZ_REGION_END)?;
    let from_shard = &from_region[region_end + GLZ_REGION_END.len()..];
    let shard_end = from_shard.find(PVP_DOMAIN)?;
    Some(Deployment {
        region: from_region[..region_end].to_string(),
        shard: from_shard[..shard_end].to_string(),
    })
}

fn read_text(path: &Path, missing_hint: &str) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|error| format!("{missing_hint} ({}: {error})", path.display()))
}

fn local_app_data() -> Result<PathBuf, String> {
    std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .map_err(|_| "Riot Client not found on this machine".to_string())
}

fn parse_body<T: for<'de> Deserialize<'de>>(status: reqwest::StatusCode, text: &str) -> Result<T, String> {
    if !status.is_success() {
        return Err(format!("{status}: {text}"));
    }
    let body = if text.trim().is_empty() { "null" } else { text };
    serde_json::from_str(body).map_err(|error| format!("bad JSON ({error}): {text}"))
}

pub async fn read_json<T: for<'de> Deserialize<'de>>(response: reqwest::Response) -> Result<T, String> {
    let status = response.status();
    let text = response.text().await.map_err(|error| error.to_string())?;
    parse_body(status, &text)
}

async fn fetch_client_version(http: &reqwest::Client) -> Result<String, String> {
    let response = http.get(VERSION_URL).send().await.map_err(|error| error.to_string())?;
    let version: VersionResponse = read_json(response).await?;
    Ok(version.data.riot_client_version)
}

#[derive(Clone)]
pub struct Tokens {
    pub access_token: String,
    pub entitlements_token: String,
}

struct LocalClient {
    lockfile: Lockfile,
    http: reqwest::Client,
}

impl LocalClient {
    fn discover() -> Result<(Self, Deployment), String> {
        let app_data = local_app_data()?;
        let lockfile = parse_lockfile(&read_text(
            &app_data.join(LOCKFILE_PATH),
            "Riot Client is not running",
        )?)?;
        let deployment = parse_deployment(&read_text(
            &app_data.join(SHOOTER_LOG_PATH),
            "VALORANT log not found, launch the game once",
        )?)
        .ok_or("region not found in ShooterGame.log, launch VALORANT")?;
        let http = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .build()
            .map_err(|error| error.to_string())?;
        Ok((Self { lockfile, http }, deployment))
    }

    async fn fetch_presences(&self) -> Result<PresenceList, String> {
        let url = format!("{LOCAL_HOST}:{}{PRESENCES_PATH}", self.lockfile.port);
        let response = self
            .http
            .get(url)
            .basic_auth(LOCAL_USER, Some(&self.lockfile.password))
            .send()
            .await
            .map_err(|error| format!("Riot Client did not answer: {error}"))?;
        read_json(response).await
    }

    async fn fetch_tokens(&self) -> Result<LocalTokens, String> {
        let url = format!("{LOCAL_HOST}:{}/entitlements/v1/token", self.lockfile.port);
        let response = self
            .http
            .get(url)
            .basic_auth(LOCAL_USER, Some(&self.lockfile.password))
            .send()
            .await
            .map_err(|error| format!("Riot Client did not answer: {error}"))?;
        read_json(response).await
    }
}

enum TokenSource {
    Local(LocalClient),
    Web(WebLogin),
}

pub struct RiotSession {
    puuid: String,
    source: TokenSource,
    deployment: Deployment,
    client_version: String,
    http: reqwest::Client,
    is_retired: AtomicBool,
}

impl RiotSession {
    pub async fn connect_local() -> Result<(Self, SessionInfo), String> {
        let (local, deployment) = LocalClient::discover()?;
        let puuid = local.fetch_tokens().await?.subject;
        let http = reqwest::Client::new();
        let client_version = fetch_client_version(&http).await?;
        let source = TokenSource::Local(local);
        let session = Self { puuid, source, deployment, client_version, http, is_retired: AtomicBool::new(false) };
        let info = session.info();
        Ok((session, info))
    }

    pub async fn connect_web(
        app: AppHandle,
        profile: LoginProfile,
        auth: AuthTokens,
    ) -> Result<(Self, SessionInfo), String> {
        let http = reqwest::Client::new();
        let puuid = web_auth::fetch_puuid(&http, &auth.access_token).await?;
        let deployment = web_auth::fetch_deployment(&http, &auth).await?;
        let client_version = fetch_client_version(&http).await?;
        let web_login = WebLogin::new(app, profile, http.clone(), &auth).await?;
        let source = TokenSource::Web(web_login);
        let session = Self { puuid, source, deployment, client_version, http, is_retired: AtomicBool::new(false) };
        let info = session.info();
        Ok((session, info))
    }

    pub async fn own_presence(&self) -> Result<Option<String>, String> {
        let TokenSource::Local(local) = &self.source else { return Ok(None) };
        let presences = local.fetch_presences().await?;
        Ok(presences
            .presences
            .into_iter()
            .find(|presence| presence.puuid == self.puuid && presence.product == VALORANT_PRODUCT)
            .and_then(|presence| presence.private))
    }

    pub fn puuid(&self) -> &str {
        &self.puuid
    }

    pub fn retire(&self) {
        self.is_retired.store(true, Ordering::Relaxed);
    }

    pub fn is_retired(&self) -> bool {
        self.is_retired.load(Ordering::Relaxed)
    }

    fn info(&self) -> SessionInfo {
        SessionInfo {
            puuid: self.puuid.clone(),
            region: self.deployment.region.clone(),
            shard: self.deployment.shard.clone(),
            is_web_login: matches!(self.source, TokenSource::Web(_)),
        }
    }

    async fn tokens(&self) -> Result<Tokens, String> {
        match &self.source {
            TokenSource::Local(local) => {
                let local_tokens = local.fetch_tokens().await?;
                Ok(Tokens {
                    access_token: local_tokens.access_token,
                    entitlements_token: local_tokens.token,
                })
            }
            TokenSource::Web(web_login) => web_login.tokens().await,
        }
    }

    fn base_url(&self, service: Service) -> String {
        let Deployment { region, shard } = &self.deployment;
        match service {
            Service::Pd => format!("https://pd.{shard}{PVP_DOMAIN}"),
            Service::Glz => format!("https://glz-{region}-1.{shard}{PVP_DOMAIN}"),
            Service::Shared => format!("https://shared.{shard}{PVP_DOMAIN}"),
            Service::Account => ACCOUNT_API.to_string(),
        }
    }

    async fn send(
        &self,
        service: Service,
        method: &reqwest::Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<(reqwest::StatusCode, String), String> {
        if self.is_retired() {
            return Err(RETIRED_SESSION.to_string());
        }
        let tokens = self.tokens().await?;
        let mut request = self
            .http
            .request(method.clone(), format!("{}{path}", self.base_url(service)))
            .bearer_auth(&tokens.access_token)
            .header("X-Riot-Entitlements-JWT", &tokens.entitlements_token)
            .header("X-Riot-ClientPlatform", CLIENT_PLATFORM)
            .header("X-Riot-ClientVersion", &self.client_version);
        if let Some(body) = body {
            request = request.json(body);
        }
        let response = request.send().await.map_err(|error| error.to_string())?;
        let status = response.status();
        let text = response.text().await.map_err(|error| error.to_string())?;
        if cfg!(debug_assertions) {
            let preview: String = text.chars().take(DEBUG_BODY_PREVIEW_CHARS).collect();
            eprintln!("[riot] {method} {path} -> {status} {preview}");
        }
        Ok((status, text))
    }

    pub async fn request(
        &self,
        service: Service,
        method: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, String> {
        let http_method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|error| error.to_string())?;
        let (mut status, mut text) = self.send(service, &http_method, path, body.as_ref()).await?;
        if let (reqwest::StatusCode::UNAUTHORIZED, TokenSource::Web(web_login)) = (status, &self.source) {
            web_login.expire().await;
            (status, text) = self.send(service, &http_method, path, body.as_ref()).await?;
        }
        let mut attempt = 0;
        while status == reqwest::StatusCode::TOO_MANY_REQUESTS && attempt < MAX_RATE_LIMIT_RETRIES {
            attempt += 1;
            tokio::time::sleep(RATE_LIMIT_BACKOFF * attempt).await;
            (status, text) = self.send(service, &http_method, path, body.as_ref()).await?;
        }
        parse_body(status, &text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn should_read_port_and_password_when_lockfile_is_valid() {
        let lockfile = parse_lockfile("Riot Client:12345:61234:s3cr3t:https\n").unwrap();
        assert_eq!(lockfile, Lockfile { port: 61234, password: "s3cr3t".into() });
    }

    #[test]
    fn should_fail_when_lockfile_has_wrong_field_count() {
        assert!(parse_lockfile("Riot Client:12345").is_err());
    }

    #[test]
    fn should_take_latest_region_when_log_has_several() {
        let log = "GET https://glz-na-1.na.a.pvp.net/x\nGET https://glz-eu-1.eu.a.pvp.net/parties/v1";
        assert_eq!(
            parse_deployment(log),
            Some(Deployment { region: "eu".into(), shard: "eu".into() })
        );
    }

    #[test]
    fn should_return_none_when_log_has_no_glz_url() {
        assert_eq!(parse_deployment("nothing here"), None);
    }
}
