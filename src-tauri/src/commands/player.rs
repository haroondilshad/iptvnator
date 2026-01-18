use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_shell::ShellExt;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerOptions {
    pub url: String,
    pub title: Option<String>,
    pub user_agent: Option<String>,
    pub referer: Option<String>,
    pub origin: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PlayerError {
    pub player: String,
    pub message: String,
}

/// Open stream in MPV player
#[tauri::command]
pub async fn open_mpv_player(
    app: AppHandle,
    options: PlayerOptions,
) -> Result<(), String> {
    let shell = app.shell();
    
    let mut args = vec![
        options.url.clone(),
        format!("--title={}", options.title.unwrap_or_else(|| "IPTVnator".to_string())),
        "--force-window=immediate".to_string(),
    ];
    
    // Add user agent if provided
    if let Some(ref user_agent) = options.user_agent {
        args.push(format!("--user-agent={}", user_agent));
    }
    
    // Add referer if provided
    if let Some(ref referer) = options.referer {
        args.push(format!("--http-header-fields=Referer: {}", referer));
    }
    
    // Add origin if provided
    if let Some(ref origin) = options.origin {
        args.push(format!("--http-header-fields=Origin: {}", origin));
    }
    
    let args_str: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    
    match shell.command("mpv").args(&args_str).spawn() {
        Ok(_) => Ok(()),
        Err(e) => {
            let error = PlayerError {
                player: "MPV".to_string(),
                message: e.to_string(),
            };
            let _ = app.emit("player-error", error.clone());
            Err(format!("Failed to start MPV: {}", e))
        }
    }
}

/// Open stream in VLC player
#[tauri::command]
pub async fn open_vlc_player(
    app: AppHandle,
    options: PlayerOptions,
) -> Result<(), String> {
    let shell = app.shell();
    
    let mut args = vec![options.url.clone()];
    
    // Add user agent if provided
    if let Some(ref user_agent) = options.user_agent {
        args.push(format!("--http-user-agent={}", user_agent));
    }
    
    // Add referer if provided
    if let Some(ref referer) = options.referer {
        args.push(format!("--http-referrer={}", referer));
    }
    
    let args_str: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    
    match shell.command("vlc").args(&args_str).spawn() {
        Ok(_) => Ok(()),
        Err(e) => {
            let error = PlayerError {
                player: "VLC".to_string(),
                message: e.to_string(),
            };
            let _ = app.emit("player-error", error.clone());
            Err(format!("Failed to start VLC: {}", e))
        }
    }
}
