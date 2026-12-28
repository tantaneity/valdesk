use std::io::{Cursor, Write};
use std::path::Path;

use serde_json::json;
use tauri::{AppHandle, Manager};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::MCP_FLAG;

const BUNDLE_FILE: &str = "valdesk.mcpb";
const MANIFEST_FILE: &str = "manifest.json";
const MANIFEST_VERSION: &str = "0.3";
const NOTE_FILE: &str = "about.txt";
const NOTE: &str = "This extension starts the valdesk app installed on this computer.";

fn own_path() -> Result<String, String> {
    let path = std::env::current_exe().map_err(|error| error.to_string())?;
    path.to_str().map(str::to_string).ok_or_else(|| "The app folder has a name that can't be used here".to_string())
}

fn bundle(executable: &str) -> Result<Vec<u8>, String> {
    let manifest = json!({
        "manifest_version": MANIFEST_VERSION,
        "name": "valdesk",
        "display_name": "valdesk",
        "version": env!("CARGO_PKG_VERSION"),
        "description": "Goes through your finished VALORANT matches and drafts loadouts from skins you own",
        "author": { "name": env!("CARGO_PKG_AUTHORS") },
        "server": {
            "type": "binary",
            "entry_point": NOTE_FILE,
            "mcp_config": { "command": executable, "args": [MCP_FLAG], "env": {} }
        }
    });
    let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (name, text) in [(MANIFEST_FILE, manifest.to_string()), (NOTE_FILE, NOTE.to_string())] {
        archive.start_file(name, options).map_err(|error| error.to_string())?;
        archive.write_all(text.as_bytes()).map_err(|error| error.to_string())?;
    }
    archive.finish().map(Cursor::into_inner).map_err(|error| error.to_string())
}

fn write_bundle(folder: &Path, executable: &str) -> Result<std::path::PathBuf, String> {
    let path = folder.join(BUNDLE_FILE);
    std::fs::write(&path, bundle(executable)?).map_err(|error| error.to_string())?;
    Ok(path)
}

fn terminal_command(executable: &str) -> String {
    format!(r#"claude mcp add -s user valdesk "--" "{executable}" {MCP_FLAG}"#)
}

#[tauri::command]
pub fn claude_code_command() -> Result<String, String> {
    own_path().map(|path| terminal_command(&path))
}

#[tauri::command]
pub async fn add_to_claude(app: AppHandle) -> Result<(), String> {
    let folder = app.path().download_dir().map_err(|error| error.to_string())?;
    let path = write_bundle(&folder, &own_path()?)?;
    tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use super::*;

    #[test]
    fn should_quote_separator_when_command_is_pasted_into_powershell() {
        let command = terminal_command(r"C:\Some One\valdesk.exe");
        assert_eq!(command, r#"claude mcp add -s user valdesk "--" "C:\Some One\valdesk.exe" --mcp"#);
    }

    #[test]
    fn should_point_claude_at_installed_app_when_bundle_is_opened() {
        let executable = r"C:\Users\Some One\AppData\Local\valdesk\valdesk.exe";
        let mut archive = zip::ZipArchive::new(Cursor::new(bundle(executable).unwrap())).unwrap();
        let mut text = String::new();
        archive.by_name(MANIFEST_FILE).unwrap().read_to_string(&mut text).unwrap();
        let manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(manifest["server"]["mcp_config"]["command"], executable);
        assert_eq!(manifest["server"]["mcp_config"]["args"], json!([MCP_FLAG]));
        assert!(archive.by_name(manifest["server"]["entry_point"].as_str().unwrap()).is_ok());
    }
}
