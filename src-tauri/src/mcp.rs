use std::io::{BufRead, Write};
use std::path::Path;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::db::{Database, MatchRow};
use crate::game_content::GameContent;
use crate::habits::{MatchSample, find_habits, nearest_teammate, player_rounds, sample};
use crate::wardrobe::{GunChoice, LoadoutDraft, LoadoutFolder, OwnedSkin};
use crate::{CONTENT_FILE, DATABASE_FILE, now_ms};
use crate::round_stats::{KillEvent, RoundDetails, RoundFacts, kill_item, parse};

const MODERN_VERSION: &str = "2026-07-28";
const LEGACY_VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSION_KEY: &str = "io.modelcontextprotocol/protocolVersion";
const SERVER_INFO_KEY: &str = "io.modelcontextprotocol/serverInfo";
const PARSE_ERROR: i64 = -32700;
const METHOD_NOT_FOUND: i64 = -32601;
const INVALID_PARAMS: i64 = -32602;
const UNSUPPORTED_VERSION: i64 = -32022;
const TOOLS_TTL_MS: i64 = 3_600_000;
const DEFAULT_QUEUE: &str = "competitive";
const DEFAULT_MATCHES: i64 = 10;
const MAX_MATCHES: i64 = 50;
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
const MS_PER_SECOND: i64 = 1000;
const MAX_DRAFT_NAME: usize = 40;

const RANKS: [&str; 8] = ["Iron", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Ascendant", "Immortal"];
const DIVISIONS_PER_RANK: i64 = 3;
const FIRST_RANKED_TIER: i64 = 3;
const RADIANT_TIER: i64 = 27;
const INSTRUCTIONS: &str = "Reviews the user's own finished VALORANT matches saved by valdesk.
Rules for the answer:
- Say one or two things, not a list. Each one needs its number, the lobby's number next to it and the rounds it comes from, so the user can open them.
- Only use what the tools return. No generic advice (aim more, use utility, communicate, play with your team), no praise, no grades, no motivation.
- Read measure before quoting you and lobby: most shares are per round, not per death.
- A habit marked weak may be luck: call it something to check, not a problem. If no habits come back, say the data shows nothing unusual and stop there.
- For dies_here_more_often look at fights_won_at_this_spot first. If the user wins about as many fights there as the lobby, it is just where they fight: say that plainly and do not tell them to avoid the spot.
- The lobby comparison does not know roles. A sentinel holding one site dies there more often than the lobby. Look at the agents in the examples first and say so when that could explain it.
- The data has no movement between kills, no crosshair placement, no comms and no ability use per round. Never guess about them: ask the user what happened in the round instead.
- Opponents come without names. A low account level or one big game does not prove a smurf: low level accounts score like everyone else in saved lobbies. Never call an opponent a smurf from this data. valdesk marks suspects itself, in Live and on the match scoreboard, because it can see their rank rating history: point the user there.
- Spots are the nearest map callout and ignore height, so neighbouring spots can be mixed up.
Answer in the user's language and keep it short.

valdesk can also take loadout ideas. When the user asks for a loadout, call list_skins, choose from what they own and call create_loadout_draft.
- You see skin and variant names, not pictures. Choose by the skin line and by colors written in variant names, and say so when a color is your guess.
- If they don't own enough skins for the idea, use the closest ones and name the weapons that don't match.
- A draft waits in the Loadout tab of valdesk until the user looks at it and saves it. You can't equip anything, so never say a loadout is on.";

fn rank_name(tier: i64) -> String {
    match tier {
        RADIANT_TIER => "Radiant".to_string(),
        FIRST_RANKED_TIER..RADIANT_TIER => {
            let step = tier - FIRST_RANKED_TIER;
            format!("{} {}", RANKS[(step / DIVISIONS_PER_RANK) as usize], step % DIVISIONS_PER_RANK + 1)
        }
        _ => "Unranked".to_string(),
    }
}

struct Reviewer {
    database: Database,
    content: GameContent,
    puuid: String,
    loadouts: LoadoutFolder,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ListArguments {
    limit: Option<i64>,
    queue: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MatchArguments {
    match_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HabitArguments {
    queue: Option<String>,
    map: Option<String>,
    agent: Option<String>,
    days: Option<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SkinArguments {
    weapons: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DraftArguments {
    name: String,
    guns: Vec<GunChoice>,
    #[serde(default)]
    agents: Vec<String>,
    #[serde(default)]
    all_other_agents: bool,
}

struct RpcError {
    code: i64,
    message: String,
    data: Option<Value>,
}

impl RpcError {
    fn new(code: i64, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), data: None }
    }
}

fn arguments<T: for<'a> Deserialize<'a>>(value: Value) -> Result<T, String> {
    serde_json::from_value(value).map_err(|error| format!("Wrong arguments: {error}"))
}

fn is_same_name(filter: &Option<String>, name: &str) -> bool {
    filter.as_ref().is_none_or(|wanted| wanted.eq_ignore_ascii_case(name))
}

impl Reviewer {
    fn open(app_data: &Path) -> Result<Self, String> {
        let database = Database::open_read_only(&app_data.join(DATABASE_FILE))
            .map_err(|reason| format!("valdesk has no saved matches here yet, open the app and sign in first ({reason})"))?;
        let puuid = database.latest_account()?.ok_or("Sign in to valdesk first, there is no account yet")?;
        Ok(Self {
            content: GameContent::load(&app_data.join(CONTENT_FILE), now_ms()?)?,
            loadouts: LoadoutFolder::open(app_data, &puuid)?,
            database,
            puuid,
        })
    }

    fn call(&self, name: &str, input: Value) -> Result<Value, String> {
        match name {
            "list_matches" => self.list_matches(arguments(input)?),
            "get_match" => self.get_match(arguments(input)?),
            "find_habits" => self.find_habits(arguments(input)?),
            "list_skins" => self.list_skins(arguments(input)?),
            "create_loadout_draft" => self.create_loadout_draft(arguments(input)?),
            _ => Err(format!("Unknown tool: {name}")),
        }
    }

    fn list_matches(&self, input: ListArguments) -> Result<Value, String> {
        let limit = input.limit.unwrap_or(DEFAULT_MATCHES).clamp(1, MAX_MATCHES);
        let queue = input.queue.unwrap_or_else(|| DEFAULT_QUEUE.to_string());
        let rows = self.database.list_queue_matches(&self.puuid, &queue, limit)?;
        let matches = rows.iter().map(|row| self.describe_match(row)).collect::<Result<Vec<_>, _>>()?;
        Ok(json!({ "queue": queue, "matches": matches }))
    }

    fn describe_match(&self, row: &MatchRow) -> Result<Value, String> {
        Ok(json!({
            "match_id": row.match_id,
            "played": self.database.local_time(row.started_at)?,
            "map": self.content.map(&row.map_id),
            "agent": self.content.agent(&row.agent_id),
            "won": row.won,
            "score": format!("{}:{}", row.rounds_won, row.rounds_lost),
            "kda": format!("{}/{}/{}", row.kills, row.deaths, row.assists),
            "damage_per_round": row.damage / row.rounds_played.max(1),
            "first_kills": row.first_kills,
            "first_deaths": row.first_deaths,
            "rank_rating": row.rr_earned,
        }))
    }

    fn get_match(&self, input: MatchArguments) -> Result<Value, String> {
        let document = self
            .database
            .match_details_json(&input.match_id)?
            .ok_or_else(|| format!("Match {} is not saved. Take an id from list_matches", input.match_id))?;
        let details = parse(&document)?;
        let scoreboard = self.database.scoreboard(&input.match_id)?;
        let row = scoreboard
            .iter()
            .find(|row| row.puuid == self.puuid)
            .ok_or("The signed in account did not play this match")?;
        let opponents: Vec<Value> = scoreboard
            .iter()
            .filter(|player| player.team_id != row.team_id)
            .map(|player| self.describe_opponent(&details, player))
            .collect();
        let rounds: Vec<Value> = player_rounds(&details, &self.puuid, &self.content)
            .iter()
            .map(|round| self.describe_round(&details, &round.facts))
            .collect();
        Ok(json!({ "match": self.describe_match(row)?, "opponents": opponents, "rounds": rounds }))
    }

    fn describe_opponent(&self, details: &RoundDetails, row: &MatchRow) -> Value {
        json!({
            "agent": self.content.agent(&row.agent_id),
            "rank": rank_name(row.competitive_tier),
            "account_level": details.players.iter().find(|player| player.subject == row.puuid).map(|player| player.account_level),
            "kda": format!("{}/{}/{}", row.kills, row.deaths, row.assists),
            "combat_score": row.score / row.rounds_played.max(1),
            "damage_per_round": row.damage / row.rounds_played.max(1),
            "first_kills": row.first_kills,
        })
    }

    fn describe_round(&self, details: &RoundDetails, facts: &RoundFacts) -> Value {
        let mut kills: Vec<&KillEvent> = details.kills.iter().filter(|kill| kill.round == facts.number).collect();
        kills.sort_by_key(|kill| kill.round_time);
        let my_kills: Vec<Value> = kills
            .iter()
            .filter(|kill| kill.killer == self.puuid && kill.victim != self.puuid)
            .map(|kill| self.describe_kill(details, kill, &kill.victim))
            .collect();
        let death = kills.iter().find(|kill| kill.victim == self.puuid).map(|kill| {
            let mut death = self.describe_kill(details, kill, &kill.killer);
            death["meters_to_nearest_teammate"] = json!(nearest_teammate(kill, details));
            death["traded"] = json!(facts.traded);
            death
        });
        json!({
            "round": facts.number + 1,
            "side": facts.side,
            "won": facts.won,
            "ended_by": facts.result,
            "plant": facts.plant_site,
            "opening": facts.opening,
            "clutch_against": facts.clutch_opponents,
            "team_buy": facts.team_buy,
            "enemy_buy": facts.enemy_buy,
            "kills": my_kills,
            "death": death,
        })
    }

    fn describe_kill(&self, details: &RoundDetails, kill: &KillEvent, opponent: &str) -> Value {
        let player = |subject: &str| details.players.iter().find(|player| player.subject == subject);
        let my_team = player(&self.puuid).map(|player| &player.team_id);
        let alive = |is_ally: bool| {
            let is_on_side = |subject: &str| player(subject).is_some_and(|player| (Some(&player.team_id) == my_team) == is_ally);
            kill.player_locations.iter().filter(|entry| entry.subject != kill.victim && is_on_side(&entry.subject)).count()
        };
        json!({
            "second": kill.round_time / MS_PER_SECOND,
            "enemy": player(opponent).map(|player| self.content.agent(&player.character_id)),
            "weapon": self.content.weapon(&kill_item(kill)),
            "victim_spot": self.content.spot(&details.match_info.map_id, kill.victim_location),
            "alive_after": format!("{}v{}", alive(true), alive(false)),
        })
    }

    fn find_habits(&self, input: HabitArguments) -> Result<Value, String> {
        let queue = input.queue.unwrap_or_else(|| DEFAULT_QUEUE.to_string());
        if input.days.is_some_and(|days| days < 1) {
            return Err("days must be 1 or more".to_string());
        }
        let since = input.days.map_or(Ok(0), |days| now_ms().map(|now| now - days.saturating_mul(DAY_MS)))?;
        let samples: Vec<MatchSample> = self
            .database
            .read_match_details(&self.puuid, Some(&queue), |document| Ok(sample(&parse(document)?, &self.puuid, &self.content)))?
            .into_iter()
            .filter(|sample| sample.started_at >= since)
            .filter(|sample| is_same_name(&input.map, &sample.map) && is_same_name(&input.agent, &sample.agent))
            .collect();
        let mut report = serde_json::to_value(find_habits(&samples)).map_err(|error| error.to_string())?;
        for example in report["habits"].as_array_mut().into_iter().flatten().flat_map(|habit| habit["examples"].as_array_mut()).flatten() {
            let started_at = example["played"].take().as_i64().unwrap_or_default();
            example["played"] = json!(self.database.local_time(started_at)?);
        }
        Ok(report)
    }

    fn list_skins(&self, input: SkinArguments) -> Result<Value, String> {
        let is_wanted = |name: &str| input.weapons.as_ref().is_none_or(|wanted| wanted.iter().any(|weapon| weapon.eq_ignore_ascii_case(name)));
        let weapons: serde_json::Map<String, Value> = self
            .loadouts
            .wardrobe()?
            .weapons
            .iter()
            .filter(|weapon| is_wanted(&weapon.name))
            .map(|weapon| (weapon.name.clone(), weapon.skins.iter().map(describe_skin).collect()))
            .collect();
        Ok(json!({ "owned": weapons }))
    }

    fn create_loadout_draft(&self, input: DraftArguments) -> Result<Value, String> {
        let name = input.name.trim();
        if name.is_empty() || name.chars().count() > MAX_DRAFT_NAME {
            return Err(format!("name must have 1 to {MAX_DRAFT_NAME} characters"));
        }
        let find_agent = |agent: &String| self.content.agent_id(agent).ok_or_else(|| format!("There is no agent called {agent}"));
        let created_at = now_ms()?;
        self.loadouts.save_draft(LoadoutDraft {
            id: created_at.to_string(),
            created_at,
            name: name.to_string(),
            agent_ids: input.agents.iter().map(find_agent).collect::<Result<_, _>>()?,
            is_for_all_agents: input.all_other_agents,
            guns: self.loadouts.wardrobe()?.pick_all(&input.guns)?,
        })?;
        Ok(json!({
            "draft": name,
            "weapons_changed": input.guns.len(),
            "next": "Not equipped. It waits in the Loadout tab of valdesk, where the user can look at it and save or delete it."
        }))
    }
}

fn describe_skin(skin: &OwnedSkin) -> Value {
    if skin.variants.len() < 2 {
        return json!({ "skin": skin.name });
    }
    let variants: Vec<&str> = skin.variants.iter().map(|variant| variant.name.as_str()).collect();
    json!({ "skin": skin.name, "variants": variants })
}

fn tools() -> Value {
    let queue = json!({ "type": "string", "description": "Riot queue id: competitive (default), unrated, swiftplay" });
    let read_only = json!({ "readOnlyHint": true, "openWorldHint": false });
    json!([
        {
            "name": "find_habits",
            "title": "Find habits",
            "description": "Start here for any question about what to improve. Compares where the user dies, how often they die first and how often their deaths get traded with everyone else in the same matches, by map and side. Returns at most three differences that are unlikely to be luck, with numbers and example rounds, or none.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "queue": queue,
                    "map": { "type": "string", "description": "English map name, for example Lotus" },
                    "agent": { "type": "string", "description": "Only matches where the user played this agent, for example Jett" },
                    "days": { "type": "integer", "minimum": 1, "description": "Only the last N days" }
                },
                "additionalProperties": false
            },
            "annotations": read_only
        },
        {
            "name": "list_matches",
            "title": "List matches",
            "description": "The user's latest matches with map, agent, score and rank rating. Use it to get a match_id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "queue": queue,
                    "limit": { "type": "integer", "minimum": 1, "maximum": MAX_MATCHES, "description": "How many, 10 by default" }
                },
                "additionalProperties": false
            },
            "annotations": read_only
        },
        {
            "name": "get_match",
            "title": "Get match rounds",
            "description": "One match round by round: side, buys, the user's kills and death with time, place, weapon, players alive, distance to the nearest teammate and whether the death was traded, plus the opponents by agent with rank, account level and stats. Use it to look at the example rounds from find_habits or to go through one game.",
            "inputSchema": {
                "type": "object",
                "properties": { "match_id": { "type": "string" } },
                "required": ["match_id"],
                "additionalProperties": false
            },
            "annotations": read_only
        },
        {
            "name": "list_skins",
            "title": "List owned skins",
            "description": "Weapon skins the user owns, by weapon, with the variants they unlocked. Call it before create_loadout_draft.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "weapons": { "type": "array", "items": { "type": "string" }, "description": "Only these weapons, for example Vandal and Melee. All of them by default" }
                },
                "additionalProperties": false
            },
            "annotations": read_only
        },
        {
            "name": "create_loadout_draft",
            "title": "Draft a loadout",
            "description": "Leaves a loadout draft in the Loadout tab of valdesk. Only skins and variants from list_skins, spelled the same. It equips nothing: the user looks at the draft and saves or deletes it. Weapons left out keep the skin the user wears now. A draft with the same name replaces the one still waiting.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "maxLength": MAX_DRAFT_NAME, "description": "Short name for the preset" },
                    "guns": {
                        "type": "array",
                        "minItems": 1,
                        "items": {
                            "type": "object",
                            "properties": {
                                "weapon": { "type": "string" },
                                "skin": { "type": "string" },
                                "variant": { "type": "string", "description": "The first one if left out" }
                            },
                            "required": ["weapon", "skin"],
                            "additionalProperties": false
                        }
                    },
                    "agents": { "type": "array", "items": { "type": "string" }, "description": "Agents the saved preset goes on for, for example Reyna. Only the ones the user named" },
                    "all_other_agents": { "type": "boolean", "description": "Also use it for every agent without a preset of their own. Only if the user asked" }
                },
                "required": ["name", "guns"],
                "additionalProperties": false
            },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "idempotentHint": true, "openWorldHint": false }
        }
    ])
}

fn server_info() -> Value {
    json!({ "name": "valdesk", "version": env!("CARGO_PKG_VERSION") })
}

fn check_version(params: &Value) -> Result<(), RpcError> {
    match params["_meta"][VERSION_KEY].as_str() {
        Some(requested) if requested != MODERN_VERSION => Err(RpcError {
            code: UNSUPPORTED_VERSION,
            message: "Unsupported protocol version".to_string(),
            data: Some(json!({ "supported": [MODERN_VERSION], "requested": requested })),
        }),
        _ => Ok(()),
    }
}

fn initialize(params: &Value) -> Value {
    let requested = params["protocolVersion"].as_str().unwrap_or_default();
    let version = LEGACY_VERSIONS.into_iter().find(|version| *version == requested).unwrap_or(LEGACY_VERSIONS[0]);
    json!({ "protocolVersion": version, "capabilities": { "tools": {} }, "serverInfo": server_info(), "instructions": INSTRUCTIONS })
}

fn call_tool(params: &Value, run: &impl Fn(&str, Value) -> Result<Value, String>) -> Result<Value, RpcError> {
    let name = params["name"].as_str().ok_or_else(|| RpcError::new(INVALID_PARAMS, "Tool name is missing"))?;
    let input = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
    let (text, is_error) = match run(name, input) {
        Ok(result) => (result.to_string(), false),
        Err(reason) => (reason, true),
    };
    Ok(json!({ "resultType": "complete", "content": [{ "type": "text", "text": text }], "isError": is_error }))
}

fn respond(method: &str, params: &Value, run: &impl Fn(&str, Value) -> Result<Value, String>) -> Result<Value, RpcError> {
    check_version(params)?;
    match method {
        "initialize" => Ok(initialize(params)),
        "server/discover" => Ok(json!({
            "resultType": "complete",
            "supportedVersions": [MODERN_VERSION],
            "capabilities": { "tools": {} },
            "_meta": { SERVER_INFO_KEY: server_info() },
            "instructions": INSTRUCTIONS,
            "ttlMs": TOOLS_TTL_MS,
            "cacheScope": "public"
        })),
        "ping" => Ok(json!({ "resultType": "complete" })),
        "tools/list" => {
            Ok(json!({ "resultType": "complete", "tools": tools(), "ttlMs": TOOLS_TTL_MS, "cacheScope": "public" }))
        }
        "tools/call" => call_tool(params, run),
        _ => Err(RpcError::new(METHOD_NOT_FOUND, format!("Method not found: {method}"))),
    }
}

fn answer(line: &str, run: &impl Fn(&str, Value) -> Result<Value, String>) -> Option<Value> {
    let failure = |id: Value, error: RpcError| {
        let mut body = json!({ "code": error.code, "message": error.message });
        if let Some(data) = error.data {
            body["data"] = data;
        }
        json!({ "jsonrpc": "2.0", "id": id, "error": body })
    };
    let request: Value = match serde_json::from_str(line) {
        Ok(request) => request,
        Err(error) => return Some(failure(Value::Null, RpcError::new(PARSE_ERROR, error.to_string()))),
    };
    let id = request.get("id")?.clone();
    let method = request["method"].as_str().unwrap_or_default();
    Some(match respond(method, &request["params"], run) {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err(error) => failure(id, error),
    })
}

pub fn serve(app_data: &Path) -> Result<(), String> {
    let run = |name: &str, input: Value| Reviewer::open(app_data)?.call(name, input);
    let mut output = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let line = line.map_err(|error| error.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        if let Some(response) = answer(&line, &run) {
            writeln!(output, "{response}").and_then(|()| output.flush()).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(method: &str, params: Value) -> Option<Value> {
        let run = |name: &str, _: Value| if name == "works" { Ok(json!({ "fine": true })) } else { Err("broken".to_string()) };
        answer(&json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params }).to_string(), &run)
    }

    #[test]
    fn should_keep_requested_version_when_old_client_initializes() {
        let version = |requested: &str| {
            ask("initialize", json!({ "protocolVersion": requested })).unwrap()["result"]["protocolVersion"].clone()
        };
        assert_eq!((version("2025-06-18"), version("1999-01-01")), (json!("2025-06-18"), json!(LEGACY_VERSIONS[0])));
    }

    #[test]
    fn should_name_supported_version_when_modern_client_asks_for_unknown_one() {
        let discover = |version: &str| ask("server/discover", json!({ "_meta": { VERSION_KEY: version } })).unwrap();
        assert_eq!(discover(MODERN_VERSION)["result"]["supportedVersions"], json!([MODERN_VERSION]));
        let refused = discover("1900-01-01");
        assert_eq!((&refused["error"]["code"], &refused["error"]["data"]["supported"]), (&json!(UNSUPPORTED_VERSION), &json!([MODERN_VERSION])));
    }

    #[test]
    fn should_name_rank_when_tier_is_first_last_or_missing() {
        assert_eq!([3, 20, 26, 27, 0].map(rank_name), ["Iron 1", "Diamond 3", "Immortal 3", "Radiant", "Unranked"]);
    }

    #[test]
    fn should_mark_result_as_error_when_tool_fails() {
        let call = |name: &str| ask("tools/call", json!({ "name": name })).unwrap()["result"].clone();
        assert_eq!((&call("works")["isError"], &call("missing")["isError"]), (&json!(false), &json!(true)));
        assert_eq!(call("missing")["content"][0]["text"], "broken");
    }

    #[test]
    fn should_not_reply_when_message_is_a_notification() {
        let run = |_: &str, _: Value| Ok(Value::Null);
        assert!(answer(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#, &run).is_none());
        assert_eq!(answer("not json", &run).unwrap()["error"]["code"], json!(PARSE_ERROR));
    }
}
