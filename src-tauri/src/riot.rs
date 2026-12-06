use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const LOCAL_HOST: &str = "https://127.0.0.1";
const LOCAL_USER: &str = "riot";
const LOCKFILE_PATH: &str = "Riot Games/Riot Client/Config/lockfile";
const SHOOTER_LOG_PATH: &str = "VALORANT/Saved/Logs/ShooterGame.log";
const VERSION_URL: &str = "https://valorant-api.com/v1/version";
const GLZ_MARKER: &str = "https://glz-";
const GLZ_REGION_END: &str = "-1.";
const PVP_DOMAIN: &str = ".a.pvp.net";
const LOCKFILE_FIELD_COUNT: usize = 5;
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
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Service {
    Pd,
    Glz,
    Shared,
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
        .map_err(|_| "LOCALAPPDATA is not set: the Riot Client runs only on Windows".to_string())
}

async fn read_json<T: for<'de> Deserialize<'de>>(response: reqwest::Response) -> Result<T, String> {
    let status = response.status();
    let text = response.text().await.map_err(|error| error.to_string())?;
    if !status.is_success() {
        return Err(format!("{status}: {text}"));
    }
    let body = if text.trim().is_empty() { "null" } else { &text };
    serde_json::from_str(body).map_err(|error| format!("bad JSON ({error}): {text}"))
}

pub struct RiotSession {
    lockfile: Lockfile,
    deployment: Deployment,
    client_version: String,
    local_http: reqwest::Client,
    remote_http: reqwest::Client,
}

impl RiotSession {
    pub async fn connect() -> Result<(Self, SessionInfo), String> {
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

        let local_http = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .build()
            .map_err(|error| error.to_string())?;
        let remote_http = reqwest::Client::new();
        let version: VersionResponse = read_json(
            remote_http.get(VERSION_URL).send().await.map_err(|error| error.to_string())?,
        )
        .await?;

        let session = Self {
            lockfile,
            deployment,
            client_version: version.data.riot_client_version,
            local_http,
            remote_http,
        };
        let tokens = session.fetch_tokens().await?;
        let info = SessionInfo {
            puuid: tokens.subject,
            region: session.deployment.region.clone(),
            shard: session.deployment.shard.clone(),
        };
        Ok((session, info))
    }

    async fn fetch_tokens(&self) -> Result<LocalTokens, String> {
        let url = format!("{LOCAL_HOST}:{}/entitlements/v1/token", self.lockfile.port);
        let response = self
            .local_http
            .get(url)
            .basic_auth(LOCAL_USER, Some(&self.lockfile.password))
            .send()
            .await
            .map_err(|error| format!("Riot Client did not answer: {error}"))?;
        read_json(response).await
    }

    fn base_url(&self, service: Service) -> String {
        let Deployment { region, shard } = &self.deployment;
        match service {
            Service::Pd => format!("https://pd.{shard}{PVP_DOMAIN}"),
            Service::Glz => format!("https://glz-{region}-1.{shard}{PVP_DOMAIN}"),
            Service::Shared => format!("https://shared.{shard}{PVP_DOMAIN}"),
        }
    }

    pub async fn request(
        &self,
        service: Service,
        method: &str,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value, String> {
        let tokens = self.fetch_tokens().await?;
        let method = reqwest::Method::from_bytes(method.as_bytes()).map_err(|error| error.to_string())?;
        let mut request = self
            .remote_http
            .request(method, format!("{}{path}", self.base_url(service)))
            .bearer_auth(&tokens.access_token)
            .header("X-Riot-Entitlements-JWT", &tokens.token)
            .header("X-Riot-ClientPlatform", CLIENT_PLATFORM)
            .header("X-Riot-ClientVersion", &self.client_version);
        if let Some(body) = body {
            request = request.json(&body);
        }
        read_json(request.send().await.map_err(|error| error.to_string())?).await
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
