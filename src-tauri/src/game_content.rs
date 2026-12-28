use std::collections::{BTreeSet, HashMap};
use std::path::Path;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::round_stats::Point;

const CONTENT_URL: &str = "https://valorant-api.com/v1";
const SAME_PLACE_UNITS: f64 = 400.0;
const REFRESH_AFTER_MS: i64 = 7 * 24 * 60 * 60 * 1000;

#[derive(Serialize, Deserialize, Default)]
pub struct GameContent {
    fetched_at: i64,
    agents: HashMap<String, String>,
    weapons: HashMap<String, String>,
    maps: HashMap<String, GameMap>,
}

#[derive(Serialize, Deserialize)]
struct GameMap {
    name: String,
    callouts: Vec<Callout>,
}

#[derive(Serialize, Deserialize)]
struct Callout {
    name: String,
    x: f64,
    y: f64,
}

#[derive(Deserialize)]
struct Envelope<T> {
    data: Vec<T>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NamedItem {
    uuid: String,
    display_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MapItem {
    map_url: String,
    display_name: String,
    callouts: Option<Vec<CalloutItem>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CalloutItem {
    region_name: String,
    super_region_name: String,
    location: Point,
}

async fn fetch<T: DeserializeOwned>(path: &str) -> Result<Vec<T>, String> {
    let response = reqwest::get(format!("{CONTENT_URL}/{path}")).await.and_then(|response| response.error_for_status());
    let envelope: Envelope<T> = response.map_err(|error| error.to_string())?.json().await.map_err(|error| error.to_string())?;
    Ok(envelope.data)
}

fn names(items: Vec<NamedItem>) -> HashMap<String, String> {
    items.into_iter().map(|item| (item.uuid.to_lowercase(), item.display_name)).collect()
}

fn index_maps(items: Vec<MapItem>) -> HashMap<String, GameMap> {
    let callout = |item: CalloutItem| Callout {
        name: format!("{} {}", item.super_region_name, item.region_name),
        x: item.location.x,
        y: item.location.y,
    };
    items
        .into_iter()
        .map(|item| {
            let callouts = item.callouts.unwrap_or_default().into_iter().map(callout).collect();
            (item.map_url, GameMap { name: item.display_name, callouts })
        })
        .collect()
}

impl GameContent {
    pub fn load(cache: &Path, now: i64) -> Result<Self, String> {
        let saved: Option<Self> = std::fs::read(cache).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
        let saved = match saved {
            Some(content) if now - content.fetched_at < REFRESH_AFTER_MS => return Ok(content),
            stale => stale,
        };
        match tauri::async_runtime::block_on(Self::download(now)) {
            Ok(content) => {
                let bytes = serde_json::to_vec(&content).map_err(|error| error.to_string())?;
                std::fs::write(cache, bytes).map_err(|error| error.to_string())?;
                Ok(content)
            }
            Err(reason) => saved.ok_or_else(|| format!("map and agent names are not available: {reason}")),
        }
    }

    async fn download(now: i64) -> Result<Self, String> {
        let agents = names(fetch("agents").await?);
        let weapons = names(fetch("weapons").await?);
        let maps = index_maps(fetch("maps").await?);
        Ok(Self { fetched_at: now, agents, weapons, maps })
    }

    pub fn agent(&self, agent_id: &str) -> String {
        self.agents.get(&agent_id.to_lowercase()).cloned().unwrap_or_else(|| "unknown agent".to_string())
    }

    pub fn agent_id(&self, name: &str) -> Option<String> {
        self.agents.iter().find(|(_, agent)| agent.eq_ignore_ascii_case(name.trim())).map(|(id, _)| id.clone())
    }

    pub fn weapon(&self, item: &str) -> String {
        self.weapons.get(item).cloned().unwrap_or_else(|| item.to_string())
    }

    pub fn map(&self, map_url: &str) -> String {
        self.maps.get(map_url).map_or_else(|| "unknown map".to_string(), |map| map.name.clone())
    }

    pub fn spot(&self, map_url: &str, point: Point) -> Option<String> {
        let distance = |callout: &Callout| (callout.x - point.x).hypot(callout.y - point.y);
        let callouts = &self.maps.get(map_url)?.callouts;
        let nearest = callouts.iter().min_by(|left, right| distance(left).total_cmp(&distance(right)))?;
        let is_same_place = |callout: &&Callout| (callout.x - nearest.x).hypot(callout.y - nearest.y) < SAME_PLACE_UNITS;
        let names: BTreeSet<&str> = callouts.iter().filter(is_same_place).map(|callout| callout.name.as_str()).collect();
        Some(names.into_iter().collect::<Vec<_>>().join(" / "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn should_join_names_when_callouts_share_one_place() {
        let callout = |name: &str, x: f64| Callout { name: name.to_string(), x, y: 0.0 };
        let callouts = vec![callout("A Site", 0.0), callout("A Hut", 180.0), callout("A Tree", 1300.0)];
        let maps = HashMap::from([("lotus".to_string(), GameMap { name: "Lotus".to_string(), callouts })]);
        let content = GameContent { maps, ..GameContent::default() };
        let spot = |x: f64| content.spot("lotus", Point { x, y: 0.0 });
        assert_eq!((spot(-50.0), spot(300.0)), (Some("A Hut / A Site".to_string()), Some("A Hut / A Site".to_string())));
        assert_eq!((spot(1200.0), content.spot("unknown", Point::default())), (Some("A Tree".to_string()), None));
    }
}
