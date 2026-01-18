use serde::{Deserialize, Serialize};

/// Application settings structure
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub mpv_player_path: Option<String>,
    pub vlc_player_path: Option<String>,
    pub mpv_reuse_instance: Option<bool>,
    pub language: Option<String>,
    pub theme: Option<String>,
    pub epg_refresh_interval: Option<u32>,
}

/// Window bounds for persistence
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// AI settings
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AiSettings {
    pub enabled: Option<bool>,
    pub api_key: Option<String>,
    pub model: Option<String>,
}

/// Update application settings
#[tauri::command]
pub async fn update_settings(settings: AppSettings) -> Result<(), String> {
    // Settings are handled by tauri-plugin-store from the frontend
    // This command is kept for any server-side settings validation
    log::info!("Settings update received: {:?}", settings);
    Ok(())
}

/// Get AI settings
#[tauri::command]
pub async fn get_ai_settings() -> Result<AiSettings, String> {
    // AI settings are handled by tauri-plugin-store from the frontend
    Ok(AiSettings {
        enabled: Some(false),
        api_key: None,
        model: None,
    })
}
