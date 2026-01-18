mod commands;

use tauri_plugin_sql::{Migration, MigrationKind};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Define database migrations
    let migrations = vec![Migration {
        version: 1,
        description: "create_initial_tables",
        sql: include_str!("../migrations/001_initial.sql"),
        kind: MigrationKind::Up,
    }];

    tauri::Builder::default()
        // SQL plugin with migrations
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:iptvnator.db", migrations)
                .build(),
        )
        // Shell plugin for external player spawning
        .plugin(tauri_plugin_shell::init())
        // Dialog plugin for file open/save dialogs
        .plugin(tauri_plugin_dialog::init())
        // File system plugin
        .plugin(tauri_plugin_fs::init())
        // HTTP plugin with unsafe headers for custom User-Agent/Referer
        .plugin(tauri_plugin_http::init())
        // OS plugin for platform detection
        .plugin(tauri_plugin_os::init())
        // Process plugin for app control
        .plugin(tauri_plugin_process::init())
        // Store plugin for settings persistence
        .plugin(tauri_plugin_store::Builder::default().build())
        // Opener plugin for opening URLs externally
        .plugin(tauri_plugin_opener::init())
        // Updater plugin (desktop only)
        .setup(|app| {
            #[cfg(desktop)]
            {
                // Log plugin in debug mode
                if cfg!(debug_assertions) {
                    app.handle().plugin(
                        tauri_plugin_log::Builder::default()
                            .level(log::LevelFilter::Info)
                            .build(),
                    )?;
                }
                
                // Initialize updater plugin
                // Note: Requires signing keys to be configured in tauri.conf.json
                // and a valid update server. Uncomment when ready:
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            Ok(())
        })
        // Register custom commands
        .invoke_handler(tauri::generate_handler![
            // System commands
            commands::system::get_local_ip_addresses,
            // Player commands
            commands::player::open_mpv_player,
            commands::player::open_vlc_player,
            // Xtream API commands
            commands::xtream::xtream_request,
            commands::xtream::fetch_xtream_content,
            // Stalker API commands
            commands::stalker::stalker_request,
            // EPG commands
            commands::epg::fetch_epg,
            commands::epg::get_channel_programs,
            commands::epg::search_epg_programs,
            commands::epg::clear_all_epg,
            // Settings commands
            commands::settings::update_settings,
            commands::settings::get_ai_settings,
            // Remote control commands
            commands::remote_control::get_remote_control_status,
            commands::remote_control::start_remote_control_server,
            commands::remote_control::stop_remote_control_server,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
