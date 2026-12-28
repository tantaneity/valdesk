// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

const MCP_FLAG: &str = "--mcp";

fn main() {
    if !std::env::args().any(|argument| argument == MCP_FLAG) {
        return valdesk_lib::run();
    }
    if let Err(reason) = valdesk_lib::run_mcp() {
        eprintln!("{reason}");
        std::process::exit(1);
    }
}
