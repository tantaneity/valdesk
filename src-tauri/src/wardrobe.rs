use std::fs;
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

const LOADOUTS_FOLDER: &str = "loadouts";
const WARDROBE_FILE: &str = "wardrobe.json";
const DRAFTS_FOLDER: &str = "drafts";
const DRAFT_EXTENSION: &str = "json";
const UNFINISHED_EXTENSION: &str = "part";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Variant {
    pub chroma_id: String,
    pub name: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedSkin {
    pub skin_id: String,
    pub name: String,
    pub variants: Vec<Variant>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeaponSkins {
    pub weapon_id: String,
    pub name: String,
    pub skins: Vec<OwnedSkin>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wardrobe {
    pub weapons: Vec<WeaponSkins>,
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DraftGun {
    pub weapon_id: String,
    pub skin_id: String,
    pub chroma_id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadoutDraft {
    pub id: String,
    pub created_at: i64,
    pub name: String,
    pub agent_ids: Vec<String>,
    pub is_for_all_agents: bool,
    pub guns: Vec<DraftGun>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GunChoice {
    pub weapon: String,
    pub skin: String,
    pub variant: Option<String>,
}

fn find_named<'a, T>(items: &'a [T], wanted: &str, name: impl Fn(&T) -> &str) -> Option<&'a T> {
    items.iter().find(|item| name(item).eq_ignore_ascii_case(wanted.trim()))
}

impl Wardrobe {
    fn pick(&self, choice: &GunChoice) -> Result<DraftGun, String> {
        let weapon = find_named(&self.weapons, &choice.weapon, |weapon| &weapon.name)
            .ok_or_else(|| format!("There is no weapon called {}", choice.weapon))?;
        let skin = find_named(&weapon.skins, &choice.skin, |skin| &skin.name)
            .ok_or_else(|| format!("The user doesn't own {} for {}", choice.skin, weapon.name))?;
        let variant = match &choice.variant {
            Some(wanted) => find_named(&skin.variants, wanted, |variant| &variant.name),
            None => skin.variants.first(),
        }
        .ok_or_else(|| format!("The user doesn't own that variant of {}", skin.name))?;
        Ok(DraftGun {
            weapon_id: weapon.weapon_id.clone(),
            skin_id: skin.skin_id.clone(),
            chroma_id: variant.chroma_id.clone(),
        })
    }

    pub fn pick_all(&self, choices: &[GunChoice]) -> Result<Vec<DraftGun>, String> {
        let (picked, refused): (Vec<_>, Vec<_>) = choices.iter().map(|choice| self.pick(choice)).partition(Result::is_ok);
        let mut problems: Vec<String> = refused.into_iter().filter_map(Result::err).collect();
        let guns: Vec<DraftGun> = picked.into_iter().filter_map(Result::ok).collect();
        let has_repeat = guns.iter().enumerate().any(|(index, gun)| guns[..index].iter().any(|other| other.weapon_id == gun.weapon_id));
        if has_repeat {
            problems.push("One weapon is listed twice".to_string());
        }
        if choices.is_empty() {
            problems.push("Pick a skin for at least one weapon".to_string());
        }
        if problems.is_empty() { Ok(guns) } else { Err(problems.join(". ")) }
    }
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, String> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    serde_json::from_slice(&bytes).map_err(|error| format!("{}: {error}", path.display()))
}

fn write_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let unfinished = path.with_extension(UNFINISHED_EXTENSION);
    let bytes = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    fs::write(&unfinished, bytes).map_err(|error| error.to_string())?;
    fs::rename(&unfinished, path).map_err(|error| error.to_string())
}

pub struct LoadoutFolder {
    folder: PathBuf,
}

impl LoadoutFolder {
    pub fn open(app_data: &Path, puuid: &str) -> Result<Self, String> {
        let folder = app_data.join(LOADOUTS_FOLDER).join(puuid);
        fs::create_dir_all(folder.join(DRAFTS_FOLDER)).map_err(|error| error.to_string())?;
        Ok(Self { folder })
    }

    pub fn save_wardrobe(&self, wardrobe: &Wardrobe) -> Result<(), String> {
        write_json(&self.folder.join(WARDROBE_FILE), wardrobe)
    }

    pub fn wardrobe(&self) -> Result<Wardrobe, String> {
        let path = self.folder.join(WARDROBE_FILE);
        if !path.exists() {
            return Err("valdesk hasn't saved the list of owned skins yet. Ask the user to open valdesk and its Loadout tab once".to_string());
        }
        read_json(&path)
    }

    fn draft_path(&self, id: &str) -> Result<PathBuf, String> {
        let is_known_shape = !id.is_empty() && id.bytes().all(|byte| byte.is_ascii_digit());
        if !is_known_shape {
            return Err(format!("{id} is not a draft"));
        }
        Ok(self.folder.join(DRAFTS_FOLDER).join(id).with_extension(DRAFT_EXTENSION))
    }

    pub fn drafts(&self) -> Result<Vec<LoadoutDraft>, String> {
        let entries = fs::read_dir(self.folder.join(DRAFTS_FOLDER)).map_err(|error| error.to_string())?;
        let paths = entries.map(|entry| entry.map(|entry| entry.path())).collect::<Result<Vec<_>, _>>().map_err(|error| error.to_string())?;
        let is_draft = |path: &&PathBuf| path.extension().is_some_and(|extension| extension == DRAFT_EXTENSION);
        let mut drafts = paths.iter().filter(is_draft).map(|path| read_json(path)).collect::<Result<Vec<LoadoutDraft>, _>>()?;
        drafts.sort_by_key(|draft| std::cmp::Reverse(draft.created_at));
        Ok(drafts)
    }

    pub fn save_draft(&self, mut draft: LoadoutDraft) -> Result<(), String> {
        if let Some(waiting) = self.drafts()?.into_iter().find(|waiting| waiting.name.eq_ignore_ascii_case(&draft.name)) {
            draft.id = waiting.id;
        }
        write_json(&self.draft_path(&draft.id)?, &draft)
    }

    pub fn remove_draft(&self, id: &str) -> Result<(), String> {
        fs::remove_file(self.draft_path(id)?).map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wardrobe() -> Wardrobe {
        let variant = |id: &str, name: &str| Variant { chroma_id: id.to_string(), name: name.to_string() };
        let reaver = OwnedSkin {
            skin_id: "reaver".to_string(),
            name: "Reaver Vandal".to_string(),
            variants: vec![variant("base", "Default"), variant("red", "Variant 1 Red")],
        };
        Wardrobe { weapons: vec![WeaponSkins { weapon_id: "vandal".to_string(), name: "Vandal".to_string(), skins: vec![reaver] }] }
    }

    fn choice(weapon: &str, skin: &str, variant: Option<&str>) -> GunChoice {
        GunChoice { weapon: weapon.to_string(), skin: skin.to_string(), variant: variant.map(str::to_string) }
    }

    fn draft(id: &str, name: &str) -> LoadoutDraft {
        LoadoutDraft { id: id.to_string(), created_at: 1, name: name.to_string(), agent_ids: vec![], is_for_all_agents: false, guns: vec![] }
    }

    #[test]
    fn should_pick_owned_variant_when_names_differ_in_case() {
        let chroma = |variant: Option<&str>| wardrobe().pick_all(&[choice("vandal", "REAVER vandal", variant)]).unwrap()[0].chroma_id.clone();
        assert_eq!((chroma(Some("variant 1 red")), chroma(None)), ("red".to_string(), "base".to_string()));
    }

    #[test]
    fn should_name_every_problem_when_choices_are_not_owned() {
        let choices = [choice("Vandal", "Prime Vandal", None), choice("Vandal", "Reaver Vandal", Some("Variant 2")), choice("Bow", "Any", None)];
        let refusal = wardrobe().pick_all(&choices).unwrap_err();
        assert!(["Prime Vandal", "variant of Reaver Vandal", "called Bow"].iter().all(|part| refusal.contains(part)), "{refusal}");
        assert!(wardrobe().pick_all(&[]).is_err());
        let twice = [choice("Vandal", "Reaver Vandal", None), choice("Vandal", "Reaver Vandal", None)];
        assert!(wardrobe().pick_all(&twice).unwrap_err().contains("twice"));
    }

    #[test]
    fn should_replace_waiting_draft_when_name_repeats() {
        let app_data = std::env::temp_dir().join(format!("valdesk-drafts-{}", std::process::id()));
        let folder = LoadoutFolder::open(&app_data, "me").unwrap();
        for (id, name) in [("1", "Reyna"), ("2", "reyna"), ("3", "Jett")] {
            folder.save_draft(draft(id, name)).unwrap();
        }
        let mut names: Vec<_> = folder.drafts().unwrap().into_iter().map(|draft| (draft.id, draft.name)).collect();
        names.sort();
        assert_eq!(names, [("1".to_string(), "reyna".to_string()), ("3".to_string(), "Jett".to_string())]);
        folder.remove_draft("1").unwrap();
        assert_eq!(folder.drafts().unwrap().len(), 1);
        assert!(folder.remove_draft("../wardrobe").is_err());
        fs::remove_dir_all(&app_data).unwrap();
    }
}
