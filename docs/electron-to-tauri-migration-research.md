# Electron to Tauri v2 Migration Research

> **Generated**: January 18, 2026
> **Purpose**: Comprehensive research for migrating IPTVnator from Electron to Tauri v2

---

## Table of Contents

1. [Current Codebase Analysis](#current-codebase-analysis)
2. [Electron Components Inventory](#electron-components-inventory)
3. [Tauri v2 Equivalent Mappings](#tauri-v2-equivalent-mappings)
4. [Required Tauri Plugins](#required-tauri-plugins)
5. [IPC Command Migration Reference](#ipc-command-migration-reference)
6. [Database Migration Strategy](#database-migration-strategy)
7. [Key Architecture Differences](#key-architecture-differences)
8. [Tauri v2 Documentation Excerpts](#tauri-v2-documentation-excerpts)

---

## Current Codebase Analysis

### Project Structure Overview

```
iptvnator/
├── apps/
│   ├── electron-backend/          # Electron main process (TO BE REPLACED)
│   │   ├── src/
│   │   │   ├── main.ts            # Entry point
│   │   │   └── app/
│   │   │       ├── api/
│   │   │       │   └── main.preload.ts   # IPC bridge (45+ methods)
│   │   │       ├── app.ts         # BrowserWindow management
│   │   │       ├── database/      # Re-exports from libs/shared/database
│   │   │       ├── events/        # IPC event handlers
│   │   │       ├── server/        # HTTP server for remote control
│   │   │       ├── services/      # Store service (electron-conf)
│   │   │       └── workers/       # Worker threads (EPG parser)
│   ├── web/                       # Angular frontend (MOSTLY UNCHANGED)
│   │   └── src/app/
│   │       ├── services/
│   │       │   ├── electron.service.ts  # Uses window.electron.*
│   │       │   └── pwa.service.ts       # HTTP API for web
│   │       └── xtream-tauri/
│   │           └── data-sources/        # Abstraction layer for DB
├── libs/
│   ├── shared/database/           # Drizzle ORM schema & connection
│   └── services/                  # DataService abstract class
├── electron-builder.json          # Build config (TO BE REPLACED)
└── package.json                   # Dependencies
```

### Dual-Mode Architecture

The app already has a factory pattern for environment-specific services:

```typescript
// apps/web/src/app/app.config.ts
export function DataFactory() {
    if (window.electron) {
        return new ElectronService();
    }
    return new PwaService();
}
```

**This pattern will be adapted for Tauri:**
```typescript
export function DataFactory() {
    if (window.__TAURI__) {
        return new TauriService();
    }
    if (window.electron) {
        return new ElectronService();
    }
    return new PwaService();
}
```

---

## Electron Components Inventory

### 1. Main Process Entry (`apps/electron-backend/src/main.ts`)

```typescript
// Current Electron initialization
import { app, BrowserWindow } from 'electron';
import App from './app/app';
import { initDatabase } from './app/database/connection';
// ... event bootstrapping

app.whenReady().then(async () => {
    await Main.bootstrapAppEvents();
});
```

**Tauri Equivalent**: `src-tauri/src/main.rs` with `tauri::Builder`

### 2. BrowserWindow Management (`apps/electron-backend/src/app/app.ts`)

Key features to migrate:
- Window creation with dimensions, preload script
- Window state persistence (position, size) via `store.set(WINDOW_BOUNDS, bounds)`
- macOS title bar styling (`titleBarStyle: 'hidden'`)
- Context menu for input fields (Cut/Copy/Paste/Select All)
- Development mode detection (`app.isPackaged`)
- External URL handling via `shell.openExternal()`
- Screen size detection via `screen.getPrimaryDisplay().workAreaSize`

**Current Implementation:**
```typescript
import { app, BrowserWindow, Menu, screen, shell } from 'electron';

// Get screen size
const workAreaSize = screen.getPrimaryDisplay().workAreaSize;
const width = Math.min(1280, workAreaSize.width || 1280);

// Create window
App.mainWindow = new BrowserWindow({
    title: 'IPTVnator',
    width: width,
    height: height,
    show: false,
    webPreferences: {
        contextIsolation: true,
        backgroundThrottling: false,
        preload: join(__dirname, 'main.preload.js'),
    },
    minHeight: 600,
    minWidth: 900,
    ...(process.platform === 'darwin' ? {
        titleBarStyle: 'hidden',
        titleBarOverlay: true,
    } : {}),
});

// Disable menu
App.mainWindow.setMenu(null);

// Context menu for input fields
App.mainWindow.webContents.on('context-menu', (event, params) => {
    if (params.isEditable) {
        Menu.buildFromTemplate([
            { label: 'Cut', role: 'cut' },
            { label: 'Copy', role: 'copy' },
            { label: 'Paste', role: 'paste' },
            { type: 'separator' },
            { label: 'Select All', role: 'selectAll' },
        ]).popup();
    }
});

// External links
shell.openExternal(url);

// Save window bounds on close
store.set(WINDOW_BOUNDS, App.mainWindow.getNormalBounds());
```

**Tauri v2 Equivalent:**
```json
// tauri.conf.json
{
  "app": {
    "windows": [
      {
        "title": "IPTVnator",
        "width": 1280,
        "height": 720,
        "minWidth": 900,
        "minHeight": 600,
        "center": true,
        "visible": true,
        "decorations": true,
        "transparent": false
      }
    ],
    "macOSPrivateApi": true
  }
}
```

```typescript
// Window bounds persistence
import { getCurrentWindow } from '@tauri-apps/api/window';
import { load } from '@tauri-apps/plugin-store';

const window = getCurrentWindow();
const store = await load('settings.json');

// Save bounds on close
window.onCloseRequested(async () => {
    const position = await window.outerPosition();
    const size = await window.outerSize();
    await store.set('windowBounds', { x: position.x, y: position.y, width: size.width, height: size.height });
    await store.save();
});

// Restore bounds on startup
const bounds = await store.get('windowBounds');
if (bounds) {
    await window.setPosition(new LogicalPosition(bounds.x, bounds.y));
    await window.setSize(new LogicalSize(bounds.width, bounds.height));
}

// External URLs
import { open } from '@tauri-apps/plugin-opener';
await open(url);

// Screen info
import { currentMonitor, availableMonitors } from '@tauri-apps/api/window';
const monitor = await currentMonitor();
const screenSize = monitor?.size;
```

**Note**: Context menu for input fields is handled by the browser automatically in Tauri webviews. No special handling needed.

### 3. Preload Script (`apps/electron-backend/src/app/api/main.preload.ts`)

Exposes **45+ IPC methods** via `contextBridge.exposeInMainWorld('electron', {...})`:

```typescript
// Complete list of exposed methods:
contextBridge.exposeInMainWorld('electron', {
    // Event listeners
    onChannelChange: (callback) => ipcRenderer.on('CHANNEL_CHANGE', ...),
    onPlayerError: (callback) => ipcRenderer.on('player-error', ...),
    onEpgProgress: (callback) => ipcRenderer.on('EPG_PROGRESS_UPDATE', ...),
    onDbSaveContentProgress: (callback) => ipcRenderer.on('DB_SAVE_CONTENT_PROGRESS', ...),
    removeDbSaveContentProgress: () => ipcRenderer.removeAllListeners(...),
    
    // App info
    getAppVersion: () => ipcRenderer.invoke('get-app-version'),
    platform: process.platform,
    
    // Playlist operations
    fetchPlaylistByUrl: (url, title?) => ipcRenderer.invoke('fetch-playlist-by-url', ...),
    updatePlaylistFromFilePath: (filePath, title) => ipcRenderer.invoke(...),
    openPlaylistFromFile: () => ipcRenderer.invoke('open-playlist-from-file'),
    saveFileDialog: (defaultPath, filters?) => ipcRenderer.invoke('save-file-dialog', ...),
    writeFile: (filePath, content) => ipcRenderer.invoke('write-file', ...),
    
    // User agent/headers
    setUserAgent: (userAgent, referer?) => ipcRenderer.invoke('set-user-agent', ...),
    
    // External players
    openInMpv: (url, title, userAgent, referer?, origin?) => ipcRenderer.invoke('OPEN_MPV_PLAYER', ...),
    openInVlc: (url, title, userAgent, referer?, origin?) => ipcRenderer.invoke('OPEN_VLC_PLAYER', ...),
    
    // Playlist auto-update
    autoUpdatePlaylists: (playlists) => ipcRenderer.invoke('AUTO_UPDATE', ...),
    
    // EPG operations
    fetchEpg: (urls) => ipcRenderer.invoke('FETCH_EPG', ...),
    getChannelPrograms: (channelId) => ipcRenderer.invoke('GET_CHANNEL_PROGRAMS', ...),
    getEpgChannels: () => ipcRenderer.invoke('EPG_GET_CHANNELS'),
    getEpgChannelsByRange: (skip, limit) => ipcRenderer.invoke('EPG_GET_CHANNELS_BY_RANGE', ...),
    forceFetchEpg: (url) => ipcRenderer.invoke('EPG_FORCE_FETCH', ...),
    clearEpgData: () => ipcRenderer.invoke('EPG_CLEAR_ALL'),
    checkEpgFreshness: (urls, maxAgeHours?) => ipcRenderer.invoke('EPG_CHECK_FRESHNESS', ...),
    searchEpgPrograms: (searchTerm, limit?) => ipcRenderer.invoke('EPG_DB_SEARCH_PROGRAMS', ...),
    
    // Player settings
    setMpvPlayerPath: (path) => ipcRenderer.invoke('SET_MPV_PLAYER_PATH', ...),
    setVlcPlayerPath: (path) => ipcRenderer.invoke('SET_VLC_PLAYER_PATH', ...),
    
    // App settings
    updateSettings: (settings) => ipcRenderer.invoke('SETTINGS_UPDATE', ...),
    getAiSettings: () => ipcRenderer.invoke('GET_AI_SETTINGS'),
    
    // Stalker portal
    stalkerRequest: (payload) => ipcRenderer.invoke('STALKER_REQUEST', ...),
    
    // Xtream Codes
    xtreamRequest: (payload) => ipcRenderer.invoke('XTREAM_REQUEST', ...),
    
    // Database CRUD
    dbCreatePlaylist: (playlist) => ipcRenderer.invoke('DB_CREATE_PLAYLIST', ...),
    dbGetPlaylist: (playlistId) => ipcRenderer.invoke('DB_GET_PLAYLIST', ...),
    dbUpdatePlaylist: (playlistId, updates) => ipcRenderer.invoke('DB_UPDATE_PLAYLIST', ...),
    dbDeletePlaylist: (playlistId) => ipcRenderer.invoke('DB_DELETE_PLAYLIST', ...),
    dbDeleteXtreamContent: (playlistId) => ipcRenderer.invoke('DB_DELETE_XTREAM_CONTENT', ...),
    dbRestoreXtreamUserData: (...) => ipcRenderer.invoke('DB_RESTORE_XTREAM_USER_DATA', ...),
    dbHasCategories: (playlistId, type) => ipcRenderer.invoke('DB_HAS_CATEGORIES', ...),
    dbGetCategories: (playlistId, type) => ipcRenderer.invoke('DB_GET_CATEGORIES', ...),
    dbSaveCategories: (...) => ipcRenderer.invoke('DB_SAVE_CATEGORIES', ...),
    dbGetAllCategories: (playlistId, type) => ipcRenderer.invoke('DB_GET_ALL_CATEGORIES', ...),
    dbUpdateCategoryVisibility: (categoryIds, hidden) => ipcRenderer.invoke(...),
    dbHasContent: (playlistId, type) => ipcRenderer.invoke('DB_HAS_CONTENT', ...),
    dbGetContent: (playlistId, type) => ipcRenderer.invoke('DB_GET_CONTENT', ...),
    dbSaveContent: (playlistId, streams, type) => ipcRenderer.invoke('DB_SAVE_CONTENT', ...),
    dbSearchContent: (playlistId, searchTerm, types) => ipcRenderer.invoke('DB_SEARCH_CONTENT', ...),
    dbGlobalSearch: (searchTerm, types) => ipcRenderer.invoke('DB_GLOBAL_SEARCH', ...),
    dbGetRecentlyViewed: () => ipcRenderer.invoke('DB_GET_RECENTLY_VIEWED'),
    dbClearRecentlyViewed: () => ipcRenderer.invoke('DB_CLEAR_RECENTLY_VIEWED'),
    dbAddFavorite: (contentId, playlistId) => ipcRenderer.invoke('DB_ADD_FAVORITE', ...),
    dbRemoveFavorite: (contentId, playlistId) => ipcRenderer.invoke('DB_REMOVE_FAVORITE', ...),
    dbIsFavorite: (contentId, playlistId) => ipcRenderer.invoke('DB_IS_FAVORITE', ...),
    dbGetFavorites: (playlistId) => ipcRenderer.invoke('DB_GET_FAVORITES', ...),
    dbGetRecentItems: (playlistId) => ipcRenderer.invoke('DB_GET_RECENT_ITEMS', ...),
    dbAddRecentItem: (contentId, playlistId) => ipcRenderer.invoke('DB_ADD_RECENT_ITEM', ...),
    dbClearPlaylistRecentItems: (playlistId) => ipcRenderer.invoke(...),
    dbRemoveRecentItem: (contentId, playlistId) => ipcRenderer.invoke('DB_REMOVE_RECENT_ITEM', ...),
    dbGetContentByXtreamId: (xtreamId, playlistId) => ipcRenderer.invoke(...),
    dbDeleteAllPlaylists: () => ipcRenderer.invoke('DB_DELETE_ALL_PLAYLISTS'),
    
    // Network info
    getLocalIpAddresses: () => ipcRenderer.invoke('get-local-ip-addresses'),
});
```

### 4. Event Handlers (IPC Implementations)

#### `player.events.ts` - External Player Integration
- Spawns MPV and VLC processes using `child_process.spawn()`
- Manages MPV IPC socket for reuse
- Platform-specific player path detection
- Error handling with notifications to renderer

```typescript
// Key patterns to migrate
const proc = spawn(mpvPath, args, { detached: true, stdio: 'ignore' });
proc.on('error', (err) => sendPlayerErrorNotification('MPV', err.message));
```

#### `epg.events.ts` - EPG Parsing with Workers
- Uses `worker_threads` for background parsing
- Streaming SAX parser for large XMLTV files
- Database operations in worker to avoid blocking

#### `xtream.events.ts` & `stalker.events.ts` - API Proxies
- Uses `axios` for HTTP requests
- Custom headers (User-Agent, Cookie, Authorization)
- Error handling and response formatting

#### `playlist.events.ts` - File Operations
- `dialog.showOpenDialog()` for file selection
- `dialog.showSaveDialog()` for export
- File reading with `fs.readFile()`
- M3U playlist parsing

### 5. Database Layer

**Schema (`libs/shared/database/src/lib/schema.ts`)**:
```typescript
// Tables defined with Drizzle ORM
export const playlists = sqliteTable('playlists', {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    serverUrl: text('serverUrl'),
    username: text('username'),
    password: text('password'),
    type: text('type', { enum: ['xtream', 'stalker', 'm3u-file', 'm3u-text', 'm3u-url'] }).notNull(),
    // ... more fields
});

export const categories = sqliteTable('categories', { /* ... */ });
export const content = sqliteTable('content', { /* ... */ });
export const recentlyViewed = sqliteTable('recently_viewed', { /* ... */ });
export const favorites = sqliteTable('favorites', { /* ... */ });
export const epgChannels = sqliteTable('epg_channels', { /* ... */ });
export const epgPrograms = sqliteTable('epg_programs', { /* ... */ });
```

**Connection (`libs/shared/database/src/lib/connection.ts`)**:
```typescript
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';

// Database path: ~/.iptvnator/databases/iptvnator.db
export function getDatabasePath(): string {
    const dbDir = join(homedir(), '.iptvnator', 'databases');
    return join(dbDir, 'iptvnator.db');
}
```

---

## Tauri v2 Equivalent Mappings

| Electron Concept | Tauri v2 Equivalent | Notes |
|------------------|---------------------|-------|
| `ipcMain.handle('cmd', handler)` | `#[tauri::command] fn cmd()` | Rust function with attribute |
| `ipcRenderer.invoke('cmd', args)` | `invoke('cmd', args)` | From `@tauri-apps/api/core` |
| `contextBridge.exposeInMainWorld()` | Not needed | Tauri auto-exposes registered commands |
| `BrowserWindow` | `WebviewWindow` | Different API surface |
| `dialog.showOpenDialog()` | `open()` | From `@tauri-apps/plugin-dialog` |
| `dialog.showSaveDialog()` | `save()` | From `@tauri-apps/plugin-dialog` |
| `fs.readFile()` | `readFile()` | From `@tauri-apps/plugin-fs` |
| `fs.writeFile()` | `writeFile()` | From `@tauri-apps/plugin-fs` |
| `child_process.spawn()` | `Command.create().spawn()` | From `@tauri-apps/plugin-shell` |
| `axios.get()` | `fetch()` or `tauri-plugin-http` | Built-in fetch works with permissions |
| `better-sqlite3` | `rusqlite` or `sqlx` | Rust SQLite libraries |
| `electron-conf` | `tauri-plugin-store` | Key-value storage |
| `process.platform` | `platform()` | From `@tauri-apps/plugin-os` |
| `Worker` (threads) | Rust `tokio::spawn` | Native async |
| `session.defaultSession.webRequest` | Custom Rust command | Handle headers server-side |
| `Menu` | `@tauri-apps/api/menu` | JavaScript Menu API |
| `screen` | `availableMonitors()`, `currentMonitor()` | From `@tauri-apps/api/window` |
| `shell.openExternal()` | `open()` | From `@tauri-apps/plugin-opener` or `shell` |
| `autoUpdater` | `@tauri-apps/plugin-updater` | Requires signing keys |
| `app.getVersion()` | `getVersion()` | From `@tauri-apps/api/app` |
| `app.getAppPath()` | `appDataDir()`, `resourceDir()` | From `@tauri-apps/api/path` |
| `app.quit()` | `exit()` | From `@tauri-apps/plugin-process` |
| `fix-path` | Not needed | Tauri resolves paths correctly |
| `saxes` (XML parser) | `quick-xml` crate | Rust streaming XML parser |
| `iptv-playlist-parser` | Keep in frontend | Pure JS, no Node.js deps |
| `zlib.createGunzip()` | `flate2` crate | Gzip decompression |
| `worker_threads.Worker` | `tokio::spawn` or `std::thread` | Background processing |
| `net.createConnection()` | `std::os::unix::net` | Unix sockets (MPV IPC) |
| `fs.*` | `std::fs` or `tauri-plugin-fs` | File operations |
| `os.homedir()` | `dirs` crate | Home directory path |
| `path.*` | `std::path::PathBuf` | Path manipulation |
| `http.createServer()` | `axum` or `warp` crate | HTTP server |
| `drizzle-orm` | Frontend SQL or Rust | Can still use in frontend with SQL plugin |

---

## Required Tauri Plugins

### Core Plugins (Official)

```toml
# src-tauri/Cargo.toml
[dependencies]
tauri = { version = "2", features = [] }
tauri-plugin-sql = { version = "2", features = ["sqlite"] }
tauri-plugin-shell = "2"
tauri-plugin-dialog = "2"
tauri-plugin-fs = "2"
tauri-plugin-http = { version = "2", features = ["unsafe-headers"] }
tauri-plugin-os = "2"
tauri-plugin-process = "2"
tauri-plugin-store = "2"
tauri-plugin-updater = "2"
tauri-plugin-localhost = "2"  # For remote control HTTP server
tauri-plugin-opener = "2"  # For opening URLs/files externally

# Additional Rust dependencies
reqwest = { version = "0.11", features = ["json"] }
tokio = { version = "1", features = ["full"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
rusqlite = { version = "0.29", features = ["bundled"] }
quick-xml = "0.30"  # For EPG XMLTV parsing
local-ip-address = "0.6"  # For get-local-ip-addresses
```

```json
// package.json devDependencies
{
  "devDependencies": {
    "@tauri-apps/cli": "^2"
  },
  "dependencies": {
    "@tauri-apps/api": "^2",
    "@tauri-apps/plugin-sql": "^2",
    "@tauri-apps/plugin-shell": "^2",
    "@tauri-apps/plugin-dialog": "^2",
    "@tauri-apps/plugin-fs": "^2",
    "@tauri-apps/plugin-http": "^2",
    "@tauri-apps/plugin-os": "^2",
    "@tauri-apps/plugin-process": "^2",
    "@tauri-apps/plugin-store": "^2",
    "@tauri-apps/plugin-updater": "^2",
    "@tauri-apps/plugin-localhost": "^2",
    "@tauri-apps/plugin-opener": "^2"
  }
}
```

### Plugin Initialization

```rust
// src-tauri/src/lib.rs
use tauri_plugin_sql::{Migration, MigrationKind};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Define database migrations
    let migrations = vec![
        Migration {
            version: 1,
            description: "create_initial_tables",
            sql: include_str!("../migrations/001_initial.sql"),
            kind: MigrationKind::Up,
        },
    ];

    tauri::Builder::default()
        // SQL plugin with migrations
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:iptvnator.db", migrations)
                .build(),
        )
        // Other plugins
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        // Updater plugin (desktop only)
        .setup(|app| {
            #[cfg(desktop)]
            app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            Ok(())
        })
        // Register custom commands
        .invoke_handler(tauri::generate_handler![
            // EPG commands
            commands::epg::fetch_epg,
            commands::epg::get_channel_programs,
            commands::epg::search_epg_programs,
            // Player commands
            commands::player::open_mpv_player,
            commands::player::open_vlc_player,
            // API proxy commands
            commands::xtream::xtream_request,
            commands::stalker::stalker_request,
            // Settings commands
            commands::settings::update_settings,
            // System commands
            commands::system::get_local_ip_addresses,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
```

---

## IPC Command Migration Reference

### Pattern: Electron → Tauri

**Electron (TypeScript/Node.js):**
```typescript
// main.preload.ts
xtreamRequest: (payload) => ipcRenderer.invoke('XTREAM_REQUEST', payload)

// xtream.events.ts
ipcMain.handle('XTREAM_REQUEST', async (event, payload) => {
    const response = await axios.get(url, { headers });
    return { payload: response.data, action: payload.params.action };
});
```

**Tauri (Rust):**
```rust
// src-tauri/src/commands/xtream.rs
use reqwest;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub struct XtreamPayload {
    url: String,
    params: std::collections::HashMap<String, String>,
}

#[derive(Serialize)]
pub struct XtreamResponse {
    payload: serde_json::Value,
    action: String,
}

#[tauri::command]
pub async fn xtream_request(payload: XtreamPayload) -> Result<XtreamResponse, String> {
    let client = reqwest::Client::new();
    let response = client
        .get(&format!("{}/player_api.php", payload.url))
        .query(&payload.params)
        .header("User-Agent", "Mozilla/5.0 ...")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    let data = response.json().await.map_err(|e| e.to_string())?;
    
    Ok(XtreamResponse {
        payload: data,
        action: payload.params.get("action").cloned().unwrap_or_default(),
    })
}
```

**Frontend (TypeScript):**
```typescript
// tauri.service.ts
import { invoke } from '@tauri-apps/api/core';

async xtreamRequest(payload: { url: string; params: Record<string, string> }) {
    return invoke('xtream_request', { payload });
}
```

### Complete Command Migration List

| Electron IPC Channel | Tauri Command | Plugin Needed |
|---------------------|---------------|---------------|
| `get-app-version` | `get_app_version` | None (core) |
| `quit` | `exit()` | `tauri-plugin-process` |
| `get-local-ip-addresses` | `get_local_ip_addresses` | Custom (use `local-ip-address` crate) |
| `fetch-playlist-by-url` | `fetch_playlist_by_url` | `tauri-plugin-http` |
| `update-playlist-from-file-path` | `update_playlist_from_file_path` | `tauri-plugin-fs` |
| `open-playlist-from-file` | Use `open()` | `tauri-plugin-dialog` |
| `save-file-dialog` | Use `save()` | `tauri-plugin-dialog` |
| `write-file` | Use `writeFile()` | `tauri-plugin-fs` |
| `set-user-agent` | `set_user_agent` | Custom state management |
| `OPEN_MPV_PLAYER` | `open_mpv_player` | `tauri-plugin-shell` |
| `OPEN_VLC_PLAYER` | `open_vlc_player` | `tauri-plugin-shell` |
| `AUTO_UPDATE` | `auto_update_playlists` | `tauri-plugin-http` |
| `FETCH_EPG` | `fetch_epg` | Custom (with tokio spawn) |
| `GET_CHANNEL_PROGRAMS` | `get_channel_programs` | `tauri-plugin-sql` |
| `EPG_GET_CHANNELS` | `get_epg_channels` | `tauri-plugin-sql` |
| `STALKER_REQUEST` | `stalker_request` | `tauri-plugin-http` |
| `XTREAM_REQUEST` | `xtream_request` | `tauri-plugin-http` |
| `DB_*` (all CRUD) | Direct SQL or custom | `tauri-plugin-sql` |
| `SETTINGS_UPDATE` | `update_settings` | `tauri-plugin-store` |

---

## Database Migration Strategy

### Option 1: Use `tauri-plugin-sql` with Raw SQL

```javascript
// Frontend
import Database from '@tauri-apps/plugin-sql';

const db = await Database.load('sqlite:iptvnator.db');
const playlists = await db.select('SELECT * FROM playlists WHERE id = $1', [id]);
await db.execute('INSERT INTO playlists (id, name) VALUES ($1, $2)', [id, name]);
```

### Option 2: Keep Database Logic in Rust

```rust
// src-tauri/src/database/mod.rs
use rusqlite::{Connection, Result};
use std::sync::Mutex;
use tauri::State;

pub struct Database(pub Mutex<Connection>);

#[tauri::command]
pub fn get_playlist(db: State<Database>, id: String) -> Result<Playlist, String> {
    let conn = db.0.lock().unwrap();
    // Query logic here
}
```

### Option 3: Hybrid Approach (Recommended)

- Use `tauri-plugin-sql` for simple CRUD from frontend
- Create custom Rust commands for complex operations (EPG parsing, batch inserts)
- Migrate Drizzle schema to raw SQL DDL for Tauri migrations

---

## Key Architecture Differences

### 1. No Preload Script
Tauri doesn't need a preload script. Commands are registered in Rust and automatically available via `invoke()`.

### 2. Permission System
Tauri v2 requires explicit permissions in `src-tauri/capabilities/*.json`:

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "shell:allow-execute",
    "dialog:allow-open",
    "dialog:allow-save",
    "fs:default",
    "fs:allow-read-text-file",
    "fs:allow-write-text-file",
    "sql:default",
    "http:default",
    "process:default"
  ]
}
```

### 3. Async/Threading
- Electron: Worker threads for CPU-intensive tasks
- Tauri: Use `tokio::spawn` for async background work

```rust
#[tauri::command]
async fn fetch_epg(urls: Vec<String>) -> Result<(), String> {
    tauri::async_runtime::spawn(async move {
        // Background EPG parsing
    });
    Ok(())
}
```

### 4. Event System
- Electron: `ipcRenderer.on()` / `webContents.send()`
- Tauri: `emit()` / `listen()` from `@tauri-apps/api/event`

```rust
// Rust side
app.emit("epg-progress", payload)?;
```

```typescript
// Frontend
import { listen } from '@tauri-apps/api/event';
await listen('epg-progress', (event) => console.log(event.payload));
```

---

## Tauri v2 Documentation Excerpts

### IPC Communication (invoke)

```typescript
import { invoke } from '@tauri-apps/api/core';

// Basic invocation
await invoke('my_command');

// With arguments
const result = await invoke('my_command', { arg1: 'value', arg2: 123 });

// Typed response
interface Response { message: string; }
const data = await invoke<Response>('my_command', { input: 'test' });
```

### Rust Command Definition

```rust
#[tauri::command]
fn my_command(arg1: String, arg2: i32) -> Result<String, String> {
    Ok(format!("Received: {} and {}", arg1, arg2))
}

// Async command
#[tauri::command]
async fn async_command(app: tauri::AppHandle) -> Result<(), String> {
    // Use app handle for state, emit events, etc.
    Ok(())
}

// With state
#[tauri::command]
fn with_state(state: tauri::State<MyState>) -> String {
    state.0.lock().unwrap().clone()
}
```

### Shell Plugin (External Process Spawning)

```typescript
import { Command } from '@tauri-apps/plugin-shell';

// Create and spawn command
const command = Command.create('mpv', ['--idle=yes', url]);
command.on('close', (data) => console.log(`Exited with code ${data.code}`));
command.on('error', (error) => console.error(`Error: ${error}`));
command.stdout.on('data', (line) => console.log(line));
const child = await command.spawn();

// Write to stdin
await child.write('loadfile new_url.m3u8');
```

### SQL Plugin

```typescript
import Database from '@tauri-apps/plugin-sql';

// Connect (path relative to app data dir)
const db = await Database.load('sqlite:iptvnator.db');

// Execute (INSERT, UPDATE, DELETE)
const result = await db.execute(
    'INSERT INTO playlists (id, name) VALUES ($1, $2)',
    [id, name]
);
console.log(`Inserted ${result.rowsAffected} rows`);

// Select
const rows = await db.select('SELECT * FROM playlists WHERE id = $1', [id]);

// Close
await db.close();
```

### Dialog Plugin

```typescript
import { open, save } from '@tauri-apps/plugin-dialog';

// Open file
const selected = await open({
    multiple: false,
    filters: [{ name: 'Playlists', extensions: ['m3u', 'm3u8'] }]
});

// Save file
const filePath = await save({
    defaultPath: 'playlist.m3u',
    filters: [{ name: 'M3U Playlist', extensions: ['m3u'] }]
});
```

### File System Plugin

```typescript
import { readTextFile, writeTextFile, BaseDirectory } from '@tauri-apps/plugin-fs';

// Read from app data directory
const content = await readTextFile('config.json', { 
    baseDir: BaseDirectory.AppData 
});

// Write to app data directory
await writeTextFile('output.txt', 'Hello, World!', { 
    baseDir: BaseDirectory.AppData 
});
```

---

## Additional Plugin Documentation

### HTTP Client Plugin (for Xtream/Stalker API Proxying)

**Installation:**
```bash
pnpm tauri add http
cargo add tauri-plugin-http --features sqlite  # in src-tauri
```

**JavaScript Usage:**
```typescript
import { fetch } from '@tauri-apps/plugin-http';

// Send a GET request
const response = await fetch('http://test.tauri.app/data.json', {
    method: 'GET',
});
console.log(response.status); // e.g. 200
console.log(response.statusText); // e.g. "OK"
```

**Rust Usage (via reqwest re-export):**
```rust
use tauri_plugin_http::reqwest;

let res = reqwest::get("http://my.api.host/data.json").await;
println!("{:?}", res.status()); // e.g. 200
println!("{:?}", res.text().await); // e.g Ok("{ Content }")
```

**Permission Configuration:**
```json
// src-tauri/capabilities/default.json
{
    "permissions": [
        {
            "identifier": "http:default",
            "allow": [{ "url": "https://*.tauri.app" }],
            "deny": [{ "url": "https://private.tauri.app" }]
        }
    ]
}
```

**Important Notes:**
- Origins must be explicitly allowed in capabilities
- For forbidden request headers (User-Agent, Referer), enable the `unsafe-headers` Cargo feature:
  ```toml
  tauri-plugin-http = { version = "2", features = ["unsafe-headers"] }
  ```
- Default permissions include: `allow-fetch`, `allow-fetch-cancel`, `allow-fetch-send`, `allow-fetch-read-body`

---

### Store Plugin (Replacing electron-conf for Settings)

**Installation:**
```bash
pnpm tauri add store
```

**JavaScript Usage:**
```typescript
import { load } from '@tauri-apps/plugin-store';

// Create or load a store
const store = await load('store.json', { autoSave: false });

// Set a value
await store.set('some-key', { value: 5 });

// Get a value (typed)
const val = await store.get<{ value: number }>('some-key');
console.log(val); // { value: 5 }

// Manual save (otherwise saves on graceful exit or after debounce)
await store.save();
```

**LazyStore (Loads on First Access):**
```typescript
import { LazyStore } from '@tauri-apps/plugin-store';

const store = new LazyStore('settings.json');
// Store is loaded when first get/set is called
```

**Rust Usage:**
```rust
use tauri_plugin_store::StoreBuilder;

// In setup
let store = StoreBuilder::new(app, "settings.json")
    .build()?;

// Set and get values
store.set("key", serde_json::json!({ "value": 5 }))?;
let value = store.get("key");
```

**Permission Configuration:**
```json
{
    "permissions": [
        "store:default"  // Enables all store operations
    ]
}
```

**Key Mapping from electron-conf:**
| electron-conf | tauri-plugin-store |
|--------------|-------------------|
| `store.get(key)` | `await store.get(key)` |
| `store.set(key, value)` | `await store.set(key, value)` |
| `store.delete(key)` | `await store.delete(key)` |
| `store.clear()` | `await store.clear()` |

---

### Event System (for Progress Updates & Notifications)

**Emit Global Event from Rust:**
```rust
use tauri::{AppHandle, Emitter};

#[tauri::command]
fn download(app: AppHandle, url: String) {
    app.emit("download-started", &url).unwrap();
    for progress in [1, 15, 50, 80, 100] {
        app.emit("download-progress", progress).unwrap();
    }
    app.emit("download-finished", &url).unwrap();
}
```

**Emit to Specific Webview:**
```rust
use tauri::{AppHandle, Emitter};

#[tauri::command]
fn login(app: AppHandle, user: String, password: String) {
    let authenticated = user == "tauri-apps" && password == "tauri";
    let result = if authenticated { "loggedIn" } else { "invalidCredentials" };
    app.emit_to("login", "login-result", result).unwrap();
}
```

**Listen in Frontend (TypeScript):**
```typescript
import { listen } from '@tauri-apps/api/event';

type DownloadStarted = {
    url: string;
    downloadId: number;
    contentLength: number;
};

// Global listener
const unlisten = await listen<DownloadStarted>('download-started', (event) => {
    console.log(`downloading ${event.payload.contentLength} bytes from ${event.payload.url}`);
});

// Cleanup when component unmounts
unlisten();
```

**Listen Once (Auto-Unregister):**
```typescript
import { once } from '@tauri-apps/api/event';

once('ready', (event) => {
    console.log('App is ready!');
});
```

**Webview-Specific Events:**
```typescript
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

const appWebview = getCurrentWebviewWindow();
appWebview.listen<string>('logged-in', (event) => {
    localStorage.setItem('session-token', event.payload);
});
```

**Listen for All Events (Catch-All):**
```typescript
import { listen } from '@tauri-apps/api/event';

listen('state-changed', (event) => {
    console.log('got state changed event', event);
}, {
    target: { kind: 'Any' },
});
```

**Emit from Frontend:**
```typescript
import { emit, emitTo } from '@tauri-apps/api/event';

// Global emit
emit('file-selected', '/path/to/file');

// Emit to specific webview
emitTo('settings', 'settings-update-requested', {
    key: 'notification',
    value: 'all',
});
```

**Structured Event Payloads (Rust):**
```rust
use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    download_id: usize,
    chunk_length: usize,
}

app.emit("download-progress", DownloadProgress {
    download_id: 1,
    chunk_length: 500,
}).unwrap();
```

**Listen in Rust Backend:**
```rust
use tauri::Listener;

tauri::Builder::default()
    .setup(|app| {
        app.listen("download-started", |event| {
            if let Ok(payload) = serde_json::from_str::<DownloadStarted>(&event.payload()) {
                println!("downloading {}", payload.url);
            }
        });
        Ok(())
    })
```

---

### Channels (for Streaming Data like EPG Progress)

Channels provide fast, ordered streaming communication for progress updates:

**Rust Backend:**
```rust
use tauri::{AppHandle, ipc::Channel};
use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
enum DownloadEvent<'a> {
    Started { url: &'a str, download_id: usize, content_length: usize },
    Progress { download_id: usize, chunk_length: usize },
    Finished { download_id: usize },
}

#[tauri::command]
fn download(app: AppHandle, url: String, on_event: Channel<DownloadEvent>) {
    let content_length = 1000;
    let download_id = 1;

    on_event.send(DownloadEvent::Started {
        url: &url,
        download_id,
        content_length,
    }).unwrap();

    for chunk_length in [15, 150, 35, 500, 300] {
        on_event.send(DownloadEvent::Progress {
            download_id,
            chunk_length,
        }).unwrap();
    }

    on_event.send(DownloadEvent::Finished { download_id }).unwrap();
}
```

**Frontend:**
```typescript
import { invoke, Channel } from '@tauri-apps/api/core';

type DownloadEvent =
    | { event: 'started'; data: { url: string; downloadId: number; contentLength: number } }
    | { event: 'progress'; data: { downloadId: number; chunkLength: number } }
    | { event: 'finished'; data: { downloadId: number } };

const onEvent = new Channel<DownloadEvent>();
onEvent.onmessage = (message) => {
    console.log(`got download event ${message.event}`);
};

await invoke('download', {
    url: 'https://example.com/file.xml',
    onEvent,
});
```

---

### Window Management (WebviewWindow API)

**Get Current Window:**
```typescript
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

const window = getCurrentWindow();
const webviewWindow = getCurrentWebviewWindow();
```

**Create New Webview:**
```typescript
import { Window } from '@tauri-apps/api/window';
import { Webview } from '@tauri-apps/api/webview';

const appWindow = new Window('my-label');

appWindow.once('tauri://created', async function() {
    const webview = new Webview(appWindow, 'my-label', {
        url: 'https://github.com/tauri-apps/tauri',
        x: 0,
        y: 0,
        width: 800,
        height: 600,
    });

    webview.once('tauri://created', function () {
        // webview successfully created
    });
    webview.once('tauri://error', function (e) {
        // an error happened creating the webview
    });
});
```

**Window Events:**
```typescript
import { getCurrentWindow } from '@tauri-apps/api/window';

// Listen to window movement
const unlisten = await getCurrentWindow().onMoved(({ payload: position }) => {
    console.log('Window moved', position);
});

// Listen to window resize
const unlisten = await getCurrentWindow().onResized(({ payload: size }) => {
    console.log('Window resized', size);
});

// Listen to focus changes
const unlisten = await getCurrentWindow().onFocusChanged(({ payload: focused }) => {
    console.log('Focus changed, window is focused? ' + focused);
});

// Listen to close request (can prevent closing)
import { confirm } from '@tauri-apps/plugin-dialog';
const unlisten = await getCurrentWindow().onCloseRequested(async (event) => {
    const confirmed = await confirm('Are you sure?');
    if (!confirmed) {
        event.preventDefault();
    }
});
```

**Webview Configuration Options:**
```typescript
{
    url: 'path/to/page.html',  // Local or remote URL
    x: 0,                       // Position X
    y: 0,                       // Position Y  
    width: 800,                 // Width
    height: 600,                // Height
    userAgent: 'Custom UA',     // Optional custom user agent
    transparent: false,         // Transparent background
    javascriptDisabled: false,  // Disable JS
    zoomHotkeysEnabled: true,   // Enable zoom with Ctrl +/-
}
```

**Create Window from Config (Rust):**
```rust
tauri::Builder::default()
    .setup(|app| {
        tauri::WebviewWindowBuilder::from_config(
            app.handle(), 
            app.config().app.windows[0]
        )?.build()?;
        Ok(())
    });
```

---

### SQL Plugin Migration Configuration

**Define Migrations in Rust:**
```rust
use tauri_plugin_sql::{Migration, MigrationKind};

let migration = Migration {
    version: 1,
    description: "create_initial_tables",
    sql: "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);",
    kind: MigrationKind::Up,
};

// Or load from file
let migration = Migration {
    version: 1,
    description: "create_initial_tables",
    sql: include_str!("../drizzle/0000_graceful_boomer.sql"),
    kind: MigrationKind::Up,
};
```

**Register Migrations:**
```rust
// src-tauri/src/main.rs
use tauri_plugin_sql::{Builder, Migration, MigrationKind};

fn main() {
    let migrations = vec![
        Migration {
            version: 1,
            description: "create_initial_tables",
            sql: "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT);",
            kind: MigrationKind::Up,
        }
    ];

    tauri::Builder::default()
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:mydatabase.db", migrations)
                .build(),
        )
        // ...
}
```

**Auto-Run Migrations via Config:**
```json
// src-tauri/tauri.conf.json
{
    "plugins": {
        "sql": {
            "preload": ["sqlite:mydatabase.db"]
        }
    }
}
```

**Permissions:**
```json
{
    "permissions": [
        "sql:default",
        "sql:allow-execute"  // Required for INSERT/UPDATE/DELETE
    ]
}
```

---

## Migration Considerations for IPTVnator

### 1. EPG Parser Worker Thread → Rust Async

The current EPG parser uses a Node.js worker thread with saxes for XML parsing. In Tauri:

```rust
// src-tauri/src/epg/parser.rs
use quick_xml::Reader;
use tauri::ipc::Channel;

#[tauri::command]
async fn fetch_epg(urls: Vec<String>, on_progress: Channel<EpgProgress>) {
    tauri::async_runtime::spawn(async move {
        for url in urls {
            // Use quick-xml for streaming XML parsing
            let reader = Reader::from_str(&content);
            // Parse and send progress
            on_progress.send(EpgProgress { ... }).unwrap();
        }
    });
}
```

### 2. External Player (MPV/VLC) via Shell Plugin

Configure in `tauri.conf.json`:
```json
{
    "plugins": {
        "shell": {
            "scope": [
                { "name": "mpv", "cmd": "mpv", "args": true },
                { "name": "vlc", "cmd": "vlc", "args": true }
            ]
        }
    }
}
```

### 3. HTTP Request Headers (User-Agent/Referer)

For Xtream/Stalker APIs that need custom headers, use the HTTP plugin with `unsafe-headers`:

```toml
# Cargo.toml
tauri-plugin-http = { version = "2", features = ["unsafe-headers"] }
```

### 4. Database Path

Current: `~/.iptvnator/databases/iptvnator.db`

In Tauri, use AppData directory:
```typescript
import Database from '@tauri-apps/plugin-sql';
// Automatically stored in app data directory
const db = await Database.load('sqlite:iptvnator.db');
```

---

## Frontend Integration Points (Files to Modify)

These Angular files directly use `window.electron` and need Tauri equivalents:

### 1. `apps/web/src/app/services/electron.service.ts`
- **Replace with**: `tauri.service.ts`
- Implements `DataService` abstract class
- Uses `window.electron.*` for all IPC calls
- **Action**: Create `TauriService` using `invoke()` from `@tauri-apps/api/core`

### 2. `apps/web/src/app/app.config.ts` (DataFactory)
- **Action**: Add Tauri detection before Electron:
```typescript
export function DataFactory() {
    if (window.__TAURI__) {
        return new TauriService();
    }
    if (window.electron) {
        return new ElectronService();
    }
    return new PwaService();
}
```

### 3. `apps/web/src/app/app.component.ts`
- Checks `window.electron` for macOS platform detection
- Keyboard shortcuts (Ctrl+F, Ctrl+R) for global search
- Opens files from command line args
- **Action**: Update platform detection to use `@tauri-apps/plugin-os`

### 4. `apps/web/src/app/services/epg-progress.service.ts`
- Uses `window.electron.onEpgProgress()` for progress updates
- **Action**: Use Tauri's `listen()` from `@tauri-apps/api/event` or `Channel`

### 5. `apps/web/src/app/home/video-player/video-player.component.ts`
- Uses `window.electron.onChannelChange()` for remote control
- Uses `window['electron']` for desktop detection
- **Action**: Use Tauri's `listen()` for channel change events

### 6. `apps/web/src/app/settings/settings.component.ts`
- Uses `window.electron` for settings sync
- **Action**: Use `invoke()` for settings commands

### 7. `global.d.ts` Type Declarations
- Add Tauri type declarations:
```typescript
declare global {
    interface Window {
        __TAURI__?: {
            core: {
                invoke: typeof import('@tauri-apps/api/core').invoke;
            };
        };
        electron?: {
            // existing Electron types
        };
    }
}
```

---

## Prerequisites for Development

Before starting Tauri development, install these dependencies:

### System Dependencies by Platform

**Linux (Debian/Ubuntu):**
```bash
sudo apt update
sudo apt install libwebkit2gtk-4.1-dev \
  build-essential \
  curl \
  wget \
  file \
  libxdo-dev \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev
```

**Linux (Fedora):**
```bash
sudo dnf check-update
sudo dnf install webkit2gtk4.1-devel \
  openssl-devel \
  curl \
  wget \
  file \
  libappindicator-gtk3-devel \
  librsvg2-devel \
  libxdo-devel
sudo dnf group install "c-development"
```

**Linux (Arch):**
```bash
sudo pacman -Syu
sudo pacman -S --needed \
  webkit2gtk-4.1 \
  base-devel \
  curl \
  wget \
  file \
  openssl \
  appmenu-gtk-module \
  libappindicator-gtk3 \
  librsvg \
  xdotool
```

**macOS:**
```bash
# Install Xcode Command Line Tools (or full Xcode from App Store)
xcode-select --install
```

**Windows:**
1. Download and install [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
   - During installation, check "Desktop development with C++"
2. Install [WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download-section)

### Rust Installation

**Linux/macOS:**
```bash
curl --proto '=https' --tlsv1.2 https://sh.rustup.rs -sSf | sh
```

**Windows (PowerShell):**
```powershell
winget install --id Rustlang.Rustup
```

### Node.js (Optional but Recommended)

Download from [nodejs.org](https://nodejs.org/) or use package manager:
```bash
# Enable pnpm/yarn
corepack enable
```

---

## Project Setup Guide

### Creating a New Tauri Project

**Using create-tauri-app (Recommended for New Projects):**

```bash
# Using pnpm
pnpm create tauri-app

# Using npm
npm create tauri-app@latest

# Using yarn
yarn create tauri-app
```

**Adding Tauri to Existing Angular Project:**

```bash
# Install Tauri CLI
pnpm add -D @tauri-apps/cli

# Initialize Tauri in existing project
pnpm tauri init
```

This creates the `src-tauri` folder with:
- `Cargo.toml` - Rust dependencies
- `tauri.conf.json` - Main configuration
- `src/main.rs` or `src/lib.rs` - Rust entry point
- `capabilities/` - Permission configuration

### Starting Development Server

```bash
# Start both frontend and Tauri dev server
pnpm tauri dev

# Build for production
pnpm tauri build
```

### Adding Plugins

```bash
# Automatically adds plugin to Cargo.toml and package.json
pnpm tauri add sql
pnpm tauri add shell
pnpm tauri add dialog
pnpm tauri add fs
pnpm tauri add http
pnpm tauri add store
pnpm tauri add os
pnpm tauri add process
```

---

## GitHub Actions CI/CD Workflow

### Complete Release Workflow for Multi-Platform Builds

```yaml
# .github/workflows/publish.yml
name: 'publish'

on:
  workflow_dispatch:
  push:
    branches:
      - release

jobs:
  publish-tauri:
    permissions:
      contents: write
    strategy:
      fail-fast: false
      matrix:
        include:
          - platform: 'macos-latest'
            args: '--target aarch64-apple-darwin'
          - platform: 'macos-latest'
            args: '--target x86_64-apple-darwin'
          - platform: 'ubuntu-22.04'
            args: ''
          - platform: 'windows-latest'
            args: ''

    runs-on: ${{ matrix.platform }}
    steps:
      - uses: actions/checkout@v4

      - name: install dependencies (ubuntu only)
        if: matrix.platform == 'ubuntu-22.04'
        run: |
          sudo apt-get update
          sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf

      - name: setup node
        uses: actions/setup-node@v4
        with:
          node-version: lts/*
          cache: 'pnpm'

      - name: install pnpm
        uses: pnpm/action-setup@v2
        with:
          version: 8

      - name: install Rust stable
        uses: dtolnay/rust-toolchain@stable
        with:
          targets: ${{ matrix.platform == 'macos-latest' && 'aarch64-apple-darwin,x86_64-apple-darwin' || '' }}

      - name: Rust cache
        uses: swatinem/rust-cache@v2
        with:
          workspaces: './src-tauri -> target'

      - name: install frontend dependencies
        run: pnpm install

      - uses: tauri-apps/tauri-action@v0
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
        with:
          tagName: app-v__VERSION__
          releaseName: 'App v__VERSION__'
          releaseBody: 'See the assets to download this version and install.'
          releaseDraft: true
          prerelease: false
          args: ${{ matrix.args }}
```

### Trigger on Version Tags

```yaml
on:
  push:
    tags:
      - 'app-v*'
```

### Windows Code Signing Step

```yaml
- name: import windows certificate
  if: matrix.platform == 'windows-latest'
  env:
    WINDOWS_CERTIFICATE: ${{ secrets.WINDOWS_CERTIFICATE }}
    WINDOWS_CERTIFICATE_PASSWORD: ${{ secrets.WINDOWS_CERTIFICATE_PASSWORD }}
  run: |
    New-Item -ItemType directory -Path certificate
    Set-Content -Path certificate/tempCert.txt -Value $env:WINDOWS_CERTIFICATE
    certutil -decode certificate/tempCert.txt certificate/certificate.pfx
    Remove-Item -path certificate -include tempCert.txt
    Import-PfxCertificate -FilePath certificate/certificate.pfx -CertStoreLocation Cert:\CurrentUser\My -Password (ConvertTo-SecureString -String $env:WINDOWS_CERTIFICATE_PASSWORD -Force -AsPlainText)
```

### macOS Code Signing Step

```yaml
- name: Import Apple Developer Certificate
  env:
    APPLE_CERTIFICATE: ${{ secrets.APPLE_CERTIFICATE }}
    APPLE_CERTIFICATE_PASSWORD: ${{ secrets.APPLE_CERTIFICATE_PASSWORD }}
    KEYCHAIN_PASSWORD: ${{ secrets.KEYCHAIN_PASSWORD }}
  run: |
    echo $APPLE_CERTIFICATE | base64 --decode > certificate.p12
    security create-keychain -p "$KEYCHAIN_PASSWORD" build.keychain
    security default-keychain -s build.keychain
    security unlock-keychain -p "$KEYCHAIN_PASSWORD" build.keychain
    security set-keychain-settings -t 3600 -u build.keychain
    security import certificate.p12 -k build.keychain -P "$APPLE_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" build.keychain
    security find-identity -v -p codesigning build.keychain
```

### Required GitHub Secrets

For releases, you'll need these secrets:
- `GITHUB_TOKEN` - Auto-provided with contents: write permission
- `WINDOWS_CERTIFICATE` - Base64 encoded .pfx certificate
- `WINDOWS_CERTIFICATE_PASSWORD` - Certificate password
- `APPLE_CERTIFICATE` - Base64 encoded Apple Dev certificate
- `APPLE_CERTIFICATE_PASSWORD` - Certificate password
- `KEYCHAIN_PASSWORD` - Temporary keychain password
- `APPLE_ID` - Apple Developer ID for notarization
- `APPLE_ID_PASSWORD` - App-specific password

---

## Configuration Reference (tauri.conf.json)

### Key Configuration Sections

```json
{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "IPTVnator",
  "version": "1.0.0",
  "identifier": "com.iptvnator.app",
  "build": {
    "beforeDevCommand": "pnpm dev",
    "beforeBuildCommand": "pnpm build",
    "devUrl": "http://localhost:4200",
    "frontendDist": "../web/browser"
  },
  "app": {
    "windows": [
      {
        "title": "IPTVnator",
        "width": 1280,
        "height": 720,
        "resizable": true,
        "fullscreen": false,
        "decorations": true,
        "transparent": false
      }
    ],
    "security": {
      "csp": null
    }
  },
  "bundle": {
    "active": true,
    "targets": "all",
    "icon": [
      "icons/32x32.png",
      "icons/128x128.png",
      "icons/128x128@2x.png",
      "icons/icon.icns",
      "icons/icon.ico"
    ],
    "linux": {
      "deb": {
        "depends": []
      },
      "appimage": {
        "bundleMediaFramework": true
      }
    },
    "macOS": {
      "minimumSystemVersion": "10.13"
    },
    "windows": {
      "wix": null,
      "nsis": null
    }
  },
  "plugins": {
    "sql": {
      "preload": ["sqlite:iptvnator.db"]
    },
    "shell": {
      "scope": [
        { "name": "mpv", "cmd": "mpv", "args": true },
        { "name": "vlc", "cmd": "vlc", "args": true }
      ]
    }
  }
}
```

### Capability Configuration (permissions)

Create `src-tauri/capabilities/default.json`:

```json
{
  "$schema": "../gen/schemas/desktop-schema.json",
  "identifier": "default",
  "description": "Default permissions for IPTVnator",
  "windows": ["main"],
  "permissions": [
    "core:default",
    "sql:default",
    "sql:allow-execute",
    "shell:default",
    {
      "identifier": "shell:allow-execute",
      "allow": [
        { "name": "mpv", "cmd": "mpv", "args": true },
        { "name": "vlc", "cmd": "vlc", "args": true }
      ]
    },
    "dialog:default",
    "dialog:allow-open",
    "dialog:allow-save",
    "fs:default",
    "fs:allow-read-text-file",
    "fs:allow-write-text-file",
    {
      "identifier": "http:default",
      "allow": [
        { "url": "http://**" },
        { "url": "https://**" }
      ]
    },
    "store:default",
    "os:default",
    "process:default"
  ]
}
```

---

## Additional Electron Components Found (Complete Inventory)

### Auto-Update System (`update.events.ts`)

**Current Electron Implementation:**
```typescript
import { autoUpdater, dialog } from 'electron';

autoUpdater.setFeedURL({
    url: `${updateServerUrl}/update/${platform_arch}/${version}`,
});
autoUpdater.checkForUpdates();

autoUpdater.on('update-downloaded', (event, releaseNotes, releaseName) => {
    dialog.showMessageBox({
        type: 'info',
        buttons: ['Restart', 'Later'],
        title: 'Application Update',
        message: 'A new version has been downloaded.',
    }).then((returnValue) => {
        if (returnValue.response === 0) autoUpdater.quitAndInstall();
    });
});
```

**Tauri v2 Equivalent (tauri-plugin-updater):**

Installation:
```bash
pnpm tauri add updater
```

Generate signing keys:
```bash
pnpm tauri signer generate -w ~/.tauri/iptvnator.key
```

Configuration in `tauri.conf.json`:
```json
{
  "bundle": {
    "createUpdaterArtifacts": true
  },
  "plugins": {
    "updater": {
      "pubkey": "<YOUR PUBLIC KEY FROM GENERATION>",
      "endpoints": [
        "https://releases.iptvnator.com/{{target}}/{{arch}}/{{current_version}}"
      ]
    }
  }
}
```

Frontend usage:
```typescript
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

const update = await check();
if (update) {
    console.log(`Found update ${update.version}`);
    await update.downloadAndInstall((event) => {
        switch (event.event) {
            case 'Started':
                console.log(`Downloading ${event.data.contentLength} bytes`);
                break;
            case 'Progress':
                console.log(`Progress: ${event.data.chunkLength} bytes`);
                break;
            case 'Finished':
                console.log('Download finished');
                break;
        }
    });
    await relaunch();
}
```

---

### Remote Control HTTP Server (`http-server.ts` + `remote-control.events.ts`)

**Current Electron Implementation:**
- Built-in Node.js HTTP server on configurable port (default 8765)
- Serves Angular remote-control-web app
- REST API endpoints: `/api/remote-control/channel/up`, `/api/remote-control/channel/down`
- IPC events for channel change notifications to renderer

**Tauri v2 Migration Options:**

**Option 1: Keep as Custom Command with Hyper/Warp**
```rust
use warp::Filter;

#[tauri::command]
async fn start_remote_control_server(port: u16) -> Result<(), String> {
    let channel_up = warp::path!("api" / "remote-control" / "channel" / "up")
        .and(warp::post())
        .map(|| {
            // Emit event to frontend
            warp::reply::json(&serde_json::json!({"success": true}))
        });
    
    tokio::spawn(async move {
        warp::serve(channel_up).run(([0, 0, 0, 0], port)).await;
    });
    
    Ok(())
}
```

**Option 2: Use Tauri's Localhost Plugin**
```bash
pnpm tauri add localhost
```

---

### Squirrel Events (Windows Installer - `squirrel.events.ts`)

**Current Electron Implementation:**
- Handles Windows installer events: `--squirrel-install`, `--squirrel-updated`, `--squirrel-uninstall`
- Creates/removes desktop and start menu shortcuts
- First-run detection

**Tauri v2 Equivalent:**
- NSIS installer handles shortcuts automatically via `tauri.conf.json`:
```json
{
  "bundle": {
    "windows": {
      "nsis": {
        "shortcuts": {
          "desktop": true,
          "startMenu": true
        }
      }
    }
  }
}
```
- No code needed - Tauri handles this at build time

---

### Store Service (`store.service.ts`)

**Current Electron Implementation (electron-conf):**
```typescript
import { Conf } from 'electron-conf/main';

export const store = new Conf<{
    WINDOW_BOUNDS: Electron.Rectangle;
    MPV_PLAYER_PATH: string;
    VLC_PLAYER_PATH: string;
    MPV_REUSE_INSTANCE: boolean;
}>();
```

**Tauri v2 Equivalent (tauri-plugin-store):**
```typescript
import { load } from '@tauri-apps/plugin-store';

const store = await load('settings.json');

// Get window bounds
const bounds = await store.get<{ x: number; y: number; width: number; height: number }>('windowBounds');

// Set player paths
await store.set('mpvPlayerPath', '/usr/bin/mpv');
await store.set('vlcPlayerPath', '/usr/bin/vlc');
await store.save();
```

---

### Complete IPC Command List (from `ipc-commands.ts` + preload)

This is the complete list of IPC commands that need migration:

**EPG Commands:**
- `FETCH_EPG` → `fetch_epg`
- `GET_CHANNEL_PROGRAMS` → `get_channel_programs`
- `EPG_GET_CHANNELS` → `get_epg_channels`
- `EPG_GET_CHANNELS_BY_RANGE` → `get_epg_channels_by_range`
- `EPG_FORCE_FETCH` → `force_fetch_epg`
- `EPG_CHECK_FRESHNESS` → `check_epg_freshness`
- `EPG_CLEAR_ALL` → `clear_all_epg`
- `EPG_DB_SAVE_CHANNELS` → `save_epg_channels`
- `EPG_DB_SAVE_PROGRAMS` → `save_epg_programs`
- `EPG_DB_GET_CHANNEL_PROGRAMS` → `get_epg_channel_programs`
- `EPG_DB_GET_CURRENT_PROGRAM` → `get_current_program`
- `EPG_DB_SEARCH_PROGRAMS` → `search_epg_programs`
- `EPG_DB_GET_CHANNELS` → `get_epg_db_channels`
- `EPG_DB_GET_CHANNEL` → `get_epg_channel`
- `EPG_DB_CLEANUP_EXPIRED` → `cleanup_expired_epg`
- `EPG_DB_CLEAR_SOURCE` → `clear_epg_source`
- `EPG_DB_CLEAR_ALL` → `clear_all_epg_db`
- `EPG_DB_GET_STATS` → `get_epg_stats`

**Playlist Commands:**
- `fetch-playlist-by-url` → `fetch_playlist_by_url`
- `update-playlist-from-file-path` → `update_playlist_from_file_path`
- `open-playlist-from-file` → Use `@tauri-apps/plugin-dialog`
- `save-file-dialog` → Use `@tauri-apps/plugin-dialog`
- `write-file` → Use `@tauri-apps/plugin-fs`
- `AUTO_UPDATE` → `auto_update_playlists`

**Player Commands:**
- `OPEN_MPV_PLAYER` → `open_mpv_player`
- `OPEN_VLC_PLAYER` → `open_vlc_player`
- `SET_MPV_PLAYER_PATH` → `set_mpv_player_path`
- `SET_VLC_PLAYER_PATH` → `set_vlc_player_path`
- `SET_MPV_REUSE_INSTANCE` → Store in tauri-plugin-store

**API Proxy Commands:**
- `XTREAM_REQUEST` → `xtream_request`
- `STALKER_REQUEST` → `stalker_request`

**Settings Commands:**
- `SETTINGS_UPDATE` → `update_settings`
- `GET_AI_SETTINGS` → `get_ai_settings`

**Remote Control Commands:**
- `REMOTE_CONTROL_CHANNEL_UP` → `remote_control_channel_up`
- `REMOTE_CONTROL_CHANNEL_DOWN` → `remote_control_channel_down`

**Database Commands (all prefixed with DB_):**
- `DB_CREATE_PLAYLIST` → SQL plugin or custom command
- `DB_GET_PLAYLIST` → SQL plugin or custom command
- `DB_UPDATE_PLAYLIST` → SQL plugin or custom command
- `DB_DELETE_PLAYLIST` → SQL plugin or custom command
- `DB_DELETE_XTREAM_CONTENT` → Custom command
- `DB_RESTORE_XTREAM_USER_DATA` → Custom command
- `DB_HAS_CATEGORIES` → SQL plugin
- `DB_GET_CATEGORIES` → SQL plugin
- `DB_SAVE_CATEGORIES` → SQL plugin
- `DB_GET_ALL_CATEGORIES` → SQL plugin
- `DB_HAS_CONTENT` → SQL plugin
- `DB_GET_CONTENT` → SQL plugin
- `DB_SAVE_CONTENT` → SQL plugin (with progress via Channel)
- `DB_SEARCH_CONTENT` → SQL plugin
- `DB_GLOBAL_SEARCH` → SQL plugin
- `DB_ADD_FAVORITE` → SQL plugin
- `DB_REMOVE_FAVORITE` → SQL plugin
- `DB_IS_FAVORITE` → SQL plugin
- `DB_GET_FAVORITES` → SQL plugin
- `DB_GET_RECENT_ITEMS` → SQL plugin
- `DB_ADD_RECENT_ITEM` → SQL plugin
- `DB_REMOVE_RECENT_ITEM` → SQL plugin
- `DB_CLEAR_RECENTLY_VIEWED` → SQL plugin
- `DB_GET_RECENTLY_VIEWED` → SQL plugin
- `DB_GET_CONTENT_BY_XTREAM_ID` → SQL plugin
- `DB_DELETE_ALL_PLAYLISTS` → SQL plugin
- `DB_CLEAR_PLAYLIST_RECENT_ITEMS` → SQL plugin

**App/System Commands:**
- `get-app-version` → `getVersion()` from `@tauri-apps/api/app`
- `quit` → `exit()` from `@tauri-apps/plugin-process`
- `get-local-ip-addresses` → Custom Rust command
- `set-user-agent` → Custom Rust state management

**Event Listeners (ipcRenderer.on → Tauri listen):**
- `CHANNEL_CHANGE` → `listen('channel-change', ...)`
- `player-error` → `listen('player-error', ...)`
- `EPG_PROGRESS_UPDATE` → `Channel` for streaming updates
- `DB_SAVE_CONTENT_PROGRESS` → `Channel` for streaming updates

---

## Comparison: electron-builder vs tauri.conf.json

| electron-builder.json | tauri.conf.json Equivalent |
|----------------------|----------------------------|
| `appId` | `identifier` |
| `productName` | `productName` |
| `directories.output` | Bundle outputs to `src-tauri/target/release/bundle/` |
| `files` | `build.frontendDist` |
| `asarUnpack` | Not needed (no asar) |
| `extraResources` | `bundle.resources` |
| `win.target` | `bundle.targets` or `bundle.windows` |
| `mac.target` | `bundle.targets` or `bundle.macOS` |
| `linux.target` | `bundle.targets` or `bundle.linux` |

---

## Quick Reference Summary

### Total Components to Migrate

| Category | Count | Status |
|----------|-------|--------|
| IPC Commands (Main) | 60+ | Documented |
| Database Operations | 30+ | Documented |
| Event Listeners | 4 | Documented |
| Frontend Services | 6 files | Documented |
| Workers | 1 (EPG parser) | Documented |
| External Processes | 2 (MPV, VLC) | Documented |
| HTTP Server | 1 (Remote Control) | Documented |
| Auto-Updater | 1 | Documented |

### Key Tauri Plugins Required

| Plugin | Purpose | Replaces |
|--------|---------|----------|
| `tauri-plugin-sql` | SQLite database | `better-sqlite3` |
| `tauri-plugin-shell` | External processes | `child_process` |
| `tauri-plugin-dialog` | File dialogs | `electron.dialog` |
| `tauri-plugin-fs` | File system access | `fs` module |
| `tauri-plugin-http` | HTTP requests | `axios` |
| `tauri-plugin-store` | Settings storage | `electron-conf` |
| `tauri-plugin-updater` | Auto-updates | `electron.autoUpdater` |
| `tauri-plugin-os` | Platform info | `process.platform` |
| `tauri-plugin-process` | App control | `app.quit()` |
| `tauri-plugin-opener` | Open URLs/files | `shell.openExternal()` |
| `tauri-plugin-localhost` | HTTP server | Custom Node.js HTTP |

### Critical Migration Patterns

1. **IPC**: `ipcMain.handle()` → `#[tauri::command]`
2. **IPC Invoke**: `ipcRenderer.invoke()` → `invoke()` from `@tauri-apps/api/core`
3. **Events**: `ipcRenderer.on()` → `listen()` from `@tauri-apps/api/event`
4. **Streaming**: `webContents.send()` loop → `Channel` for bidirectional streaming
5. **Workers**: `worker_threads` → `tokio::spawn` or Rust threads
6. **Window**: `BrowserWindow` → `WebviewWindow`

### Files to Create

1. `src-tauri/Cargo.toml` - Rust dependencies
2. `src-tauri/tauri.conf.json` - Main configuration
3. `src-tauri/src/lib.rs` - Entry point with plugins
4. `src-tauri/src/commands/*.rs` - IPC command implementations
5. `src-tauri/capabilities/default.json` - Permissions
6. `src-tauri/migrations/*.sql` - Database schema
7. `apps/web/src/app/services/tauri.service.ts` - Frontend service

### Files to Modify

1. `apps/web/src/app/app.config.ts` - Add Tauri to DataFactory
2. `apps/web/src/app/app.component.ts` - Platform detection
3. `apps/web/src/app/services/epg-progress.service.ts` - Event listeners
4. `apps/web/src/app/home/video-player/video-player.component.ts` - Remote control
5. `apps/web/src/app/settings/settings.component.ts` - Settings sync
6. `global.d.ts` - Tauri type declarations
7. `package.json` - Add Tauri dependencies
8. `.github/workflows/*.yml` - CI/CD for Tauri builds

---

## Migration Progress

### Phase 1: Foundation - COMPLETED (January 18, 2026)

**Completed Tasks:**
- Installed Rust toolchain and verified version 1.89.0
- Added `@tauri-apps/cli` to devDependencies
- Ran `pnpm tauri init` to create `src-tauri` folder structure
- Configured `tauri.conf.json` with:
  - App identifier: `com.iptvnator.app`
  - Window dimensions: 1280x720, min 900x600
  - Build commands aligned with Nx workspace
  - macOS private API enabled for title bar styling
- Updated `Cargo.toml` with all required plugins:
  - `tauri-plugin-sql`, `tauri-plugin-shell`, `tauri-plugin-dialog`
  - `tauri-plugin-fs`, `tauri-plugin-http` (with unsafe-headers)
  - `tauri-plugin-os`, `tauri-plugin-process`, `tauri-plugin-store`
  - `tauri-plugin-opener`, `tauri-plugin-updater`, `tauri-plugin-log`
- Created SQL migration file (`001_initial.sql`) with all tables
- Created Rust command modules structure:
  - `commands/system.rs` - Local IP addresses
  - `commands/database.rs` - Type definitions
  - `commands/player.rs` - MPV/VLC spawning
  - `commands/xtream.rs` - Xtream API proxy
  - `commands/stalker.rs` - Stalker portal proxy
  - `commands/epg.rs` - EPG parsing with progress channels
  - `commands/settings.rs` - Settings management
- Configured capabilities/permissions in `default.json`
- Verified Rust code compiles with `cargo check`
- Installed JavaScript Tauri API packages

**Files Created:**
- `src-tauri/Cargo.toml`
- `src-tauri/tauri.conf.json`
- `src-tauri/src/lib.rs`
- `src-tauri/src/main.rs`
- `src-tauri/src/commands/mod.rs`
- `src-tauri/src/commands/system.rs`
- `src-tauri/src/commands/database.rs`
- `src-tauri/src/commands/player.rs`
- `src-tauri/src/commands/xtream.rs`
- `src-tauri/src/commands/stalker.rs`
- `src-tauri/src/commands/epg.rs`
- `src-tauri/src/commands/settings.rs`
- `src-tauri/migrations/001_initial.sql`
- `src-tauri/capabilities/default.json`

### Phase 2-7: Core Implementation - COMPLETED (January 18, 2026)

**Completed Tasks:**
- Created `TauriService` (`apps/web/src/app/services/tauri.service.ts`)
  - Implements all DataService abstract methods
  - Database operations via tauri-plugin-sql
  - File operations via tauri-plugin-dialog and tauri-plugin-fs
  - Player launching via Rust commands
  - API proxying via Rust commands
- Created `TauriSettingsService` for plugin-store integration
- Updated `DataFactory` to prioritize Tauri over PWA
- Implemented all Rust commands for:
  - Player (MPV/VLC) spawning with custom headers
  - Xtream API proxying with custom User-Agent/Referer
  - Stalker portal API proxying with MAC authentication
  - EPG parsing with streaming progress via Channels
  - Settings management
  - Local IP address retrieval

### Phase 8-9: EPG & Remote Control - COMPLETED (January 18, 2026)

**Completed Tasks:**
- Implemented full EPG parser in Rust (`commands/epg.rs`)
  - Streaming XML parsing with quick-xml
  - Gzip decompression with flate2
  - Progress events via Tauri Channels
- Created remote control HTTP server (`commands/remote_control.rs`)
  - Simple HTTP server on configurable port
  - Channel up/down endpoints
  - Embedded remote control web UI
- Updated `EpgProgressService` for Tauri event listening

### Phase 10-11: Updater & Frontend - COMPLETED (January 18, 2026)

**Completed Tasks:**
- Configured tauri-plugin-updater in lib.rs
- Added updater configuration to tauri.conf.json (placeholder keys)
- Updated `app.component.ts` for Tauri-only desktop detection
- Updated keyboard shortcuts for Tauri
- Removed Electron-specific code paths

### Phase 12: CI/CD - COMPLETED (January 18, 2026)

**Completed Tasks:**
- Created `.github/workflows/tauri-build.yml`
  - Multi-platform builds (Windows, macOS x64/ARM, Linux)
  - Rust caching with swatinem/rust-cache
  - pnpm caching
  - Draft release creation on tags

### Phase 13-14: Cleanup & Finalization - COMPLETED (January 18, 2026)

**Completed Tasks:**
- Deleted Electron service files:
  - `apps/web/src/app/services/electron.service.ts`
  - `apps/web/src/app/services/electron.service.stub.ts`
- Deleted `electron-builder.json`
- Updated `package.json`:
  - Removed Electron dependencies (electron, electron-builder, nx-electron)
  - Removed Electron-specific dependencies (better-sqlite3, drizzle-orm, saxes, etc.)
  - Added Tauri scripts (tauri:dev, tauri:build, tauri:check)
  - Updated keywords (electron → tauri, rust)
- Simplified `global.d.ts` to only include Tauri types
- Updated all frontend components to use Tauri-only detection

**Files Removed:**
- `apps/web/src/app/services/electron.service.ts`
- `apps/web/src/app/services/electron.service.stub.ts`
- `electron-builder.json`

**Note:** The `apps/electron-backend/` folder is retained for reference but is no longer used. It can be deleted when ready.

---

## Migration Complete

The IPTVnator application has been fully migrated from Electron to Tauri v2.

### Summary of Changes

| Component | Before (Electron) | After (Tauri) |
|-----------|-------------------|---------------|
| Backend runtime | Node.js | Rust |
| IPC mechanism | ipcMain/ipcRenderer | Tauri commands |
| Database | better-sqlite3 + Drizzle | tauri-plugin-sql |
| Settings storage | electron-conf | tauri-plugin-store |
| File dialogs | electron.dialog | tauri-plugin-dialog |
| External processes | child_process | tauri-plugin-shell |
| HTTP requests | axios | tauri-plugin-http + reqwest |
| XML parsing | saxes (JS) | quick-xml (Rust) |
| Compression | zlib (Node) | flate2 (Rust) |
| Auto-updater | electron-updater | tauri-plugin-updater |

### Build Commands

```bash
# Development
pnpm tauri:dev

# Production build
pnpm tauri:build

# Check Rust code
pnpm tauri:check
```

### Next Steps (Post-Migration)

1. Generate Tauri signing keys: `pnpm tauri signer generate -w ~/.tauri/iptvnator.key`
2. Update `tauri.conf.json` with actual public key
3. Configure update server endpoint
4. Delete `apps/electron-backend/` folder when confirmed working
5. Update README.md with new build instructions
6. Configure mobile targets (iOS/Android) - see Phase 15 below

---

## Phase 15: Mobile Support (iOS & Android)

### Overview

Tauri v2 supports mobile platforms (iOS and Android) as first-class targets. This allows building native mobile apps from the same codebase used for desktop.

### Prerequisites

#### For Android Development

**All Platforms (Linux, macOS, Windows):**

1. **Install Android Studio** from the [Android Developers website](https://developer.android.com/studio)

2. **Set JAVA_HOME environment variable:**

   **Linux/macOS (add to `~/.bashrc` or `~/.zshrc`):**
   ```bash
   export JAVA_HOME=/opt/android-studio/jbr  # Linux
   export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"  # macOS
   ```

   **Windows (PowerShell - Run as Administrator):**
   ```powershell
   [System.Environment]::SetEnvironmentVariable("JAVA_HOME", "C:\Program Files\Android\Android Studio\jbr", "User")
   ```

3. **Use SDK Manager in Android Studio to install:**
   - Android SDK Platform
   - Android SDK Platform-Tools
   - NDK (Side by side)
   - Android SDK Build-Tools
   - Android SDK Command-line Tools

4. **Set ANDROID_HOME and NDK_HOME environment variables:**

   **Linux (add to `~/.bashrc` or `~/.zshrc`):**
   ```bash
   export ANDROID_HOME="$HOME/Android/Sdk"
   export NDK_HOME="$ANDROID_HOME/ndk/$(ls -1 $ANDROID_HOME/ndk)"
   ```

   **macOS (add to `~/.bashrc` or `~/.zshrc`):**
   ```bash
   export ANDROID_HOME="$HOME/Library/Android/sdk"
   export NDK_HOME="$ANDROID_HOME/ndk/$(ls -1 $ANDROID_HOME/ndk)"
   ```

   **Windows (PowerShell - Run as Administrator):**
   ```powershell
   [System.Environment]::SetEnvironmentVariable("ANDROID_HOME", "$env:LocalAppData\Android\Sdk", "User")
   # NDK path needs to be set after installing NDK via SDK Manager
   [System.Environment]::SetEnvironmentVariable("NDK_HOME", "$env:LocalAppData\Android\Sdk\ndk\<ndk-version>", "User")
   ```

5. **Add Android targets with rustup:**
   ```bash
   rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
   ```

#### For iOS Development (macOS only)

1. **Install Xcode** from the [Mac App Store](https://apps.apple.com/app/xcode/id497799835) or [Apple Developer website](https://developer.apple.com/xcode/)

2. **Launch Xcode** after installation to complete setup

3. **Add iOS targets with rustup:**
   ```bash
   rustup target add aarch64-apple-ios x86_64-apple-ios aarch64-apple-ios-sim
   ```

4. **Install Homebrew** (if not already installed):
   ```bash
   /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
   ```

5. **Install Cocoapods:**
   ```bash
   brew install cocoapods
   ```

### Project Setup for Mobile

#### Initialize Mobile Targets

After the desktop Tauri setup is complete, initialize mobile:

```bash
# Initialize Android
pnpm tauri android init

# Initialize iOS (macOS only)
pnpm tauri ios init
```

This creates:
- `src-tauri/gen/android/` - Android project files
- `src-tauri/gen/apple/` - iOS/macOS project files

#### Mobile-Specific Configuration

Update `src-tauri/tauri.conf.json` for mobile:

```json
{
  "bundle": {
    "iOS": {
      "developmentTeam": "YOUR_APPLE_TEAM_ID",
      "minimumSystemVersion": "13.0"
    },
    "android": {
      "minSdkVersion": 24
    }
  }
}
```

#### Mobile Capabilities

Create `src-tauri/capabilities/mobile.json`:

```json
{
  "$schema": "../gen/schemas/mobile-schema.json",
  "identifier": "mobile",
  "description": "Permissions for mobile platforms",
  "platforms": ["android", "iOS"],
  "windows": ["main"],
  "permissions": [
    "core:default",
    "sql:default",
    "sql:allow-execute",
    "dialog:default",
    "fs:default",
    "http:default",
    "store:default",
    "os:default",
    "process:default"
  ]
}
```

**Note:** Some desktop plugins may not be available on mobile:
- `tauri-plugin-shell` - Limited on mobile (no external process spawning)
- `tauri-plugin-updater` - Uses native app store updates on mobile
- External players (MPV/VLC) - Not applicable on mobile

### Development Commands

```bash
# Android development
pnpm tauri android dev

# iOS development (macOS only)
pnpm tauri ios dev

# Build for Android
pnpm tauri android build

# Build for iOS (macOS only)
pnpm tauri ios build
```

### Update package.json Scripts

Add mobile scripts to `package.json`:

```json
{
  "scripts": {
    "tauri:android:init": "tauri android init",
    "tauri:android:dev": "tauri android dev",
    "tauri:android:build": "tauri android build",
    "tauri:ios:init": "tauri ios init",
    "tauri:ios:dev": "tauri ios dev",
    "tauri:ios:build": "tauri ios build"
  }
}
```

### Mobile-Specific Considerations for IPTVnator

#### 1. External Players (MPV/VLC)
- **Desktop**: Uses `tauri-plugin-shell` to spawn external players
- **Mobile**: Must use native video player or embedded player (like HLS.js/Video.js)
- **Solution**: Already implemented - the app has an embedded HTML5 video player as fallback

#### 2. File System Access
- **Desktop**: Full filesystem access
- **Mobile**: Sandboxed filesystem, use app data directories
- **Solution**: Use `@tauri-apps/plugin-fs` with `BaseDirectory.AppData`

#### 3. Database Location
- **Desktop**: User home directory `~/.iptvnator/`
- **Mobile**: App-specific data directory (handled automatically by tauri-plugin-sql)

#### 4. HTTP Requests
- Work the same on mobile, but be mindful of:
  - Data usage warnings for large EPG files
  - Background restrictions on mobile platforms

#### 5. Auto-Updates
- **Desktop**: Uses `tauri-plugin-updater`
- **Mobile**: Updates are handled by App Store (iOS) / Play Store (Android)
- **Conditional Setup**: Already configured in `lib.rs` with `#[cfg(desktop)]`

### Mobile Build Workflow (GitHub Actions)

Add to `.github/workflows/tauri-build.yml`:

```yaml
  build-android:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Java
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'

      - name: Setup Android SDK
        uses: android-actions/setup-android@v3

      - name: Install NDK
        run: sdkmanager "ndk;27.0.11718014"

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 'lts/*'
          cache: 'pnpm'

      - name: Install pnpm
        uses: pnpm/action-setup@v2
        with:
          version: 8

      - name: Install Rust stable
        uses: dtolnay/rust-toolchain@stable
        with:
          targets: aarch64-linux-android,armv7-linux-androideabi,i686-linux-android,x86_64-linux-android

      - name: Install frontend dependencies
        run: pnpm install

      - name: Build Android
        run: pnpm tauri android build
        env:
          NDK_HOME: ${{ env.ANDROID_NDK_ROOT }}

  build-ios:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 'lts/*'
          cache: 'pnpm'

      - name: Install pnpm
        uses: pnpm/action-setup@v2
        with:
          version: 8

      - name: Install Rust stable
        uses: dtolnay/rust-toolchain@stable
        with:
          targets: aarch64-apple-ios,x86_64-apple-ios,aarch64-apple-ios-sim

      - name: Install frontend dependencies
        run: pnpm install

      - name: Install Cocoapods
        run: brew install cocoapods

      - name: Build iOS
        run: pnpm tauri ios build
```

### Platform Detection in Frontend

Update frontend code to detect mobile platforms:

```typescript
// Detect if running on mobile
async function isMobile(): Promise<boolean> {
    if (!window.__TAURI__) return false;
    try {
        const { type } = await import('@tauri-apps/plugin-os');
        const platform = await type();
        return platform === 'android' || platform === 'ios';
    } catch {
        return false;
    }
}

// Usage
const mobile = await isMobile();
if (mobile) {
    // Use embedded video player only
    // Hide external player options
} else {
    // Show all options including MPV/VLC
}
```

### Conditional Feature Loading

In Angular components, conditionally load features:

```typescript
@Component({...})
export class VideoPlayerComponent implements OnInit {
    isMobile = false;
    
    async ngOnInit() {
        this.isMobile = await this.detectMobile();
        if (this.isMobile) {
            // Hide external player buttons
            // Optimize for touch controls
        }
    }
    
    private async detectMobile(): Promise<boolean> {
        if (!window.__TAURI__) return false;
        try {
            const { type } = await import('@tauri-apps/plugin-os');
            const platform = await type();
            return platform === 'android' || platform === 'ios';
        } catch {
            return false;
        }
    }
}
```

### Status: PENDING

Mobile support requires additional setup and testing. The core Tauri migration is complete for desktop platforms.

**To implement mobile support:**
1. Install Android Studio and/or Xcode
2. Run `pnpm tauri android init` and/or `pnpm tauri ios init`
3. Add mobile-specific capabilities
4. Update frontend code for mobile platform detection
5. Test on physical devices or emulators
6. Update CI/CD workflow for mobile builds

---

## Summary of All Migration Phases

| Phase | Description | Status |
|-------|-------------|--------|
| 1 | Foundation Setup | COMPLETED |
| 2-7 | Core Implementation | COMPLETED |
| 8-9 | EPG & Remote Control | COMPLETED |
| 10-11 | Updater & Frontend | COMPLETED |
| 12 | CI/CD Pipeline | COMPLETED |
| 13-14 | Cleanup & Finalization | COMPLETED |
| 15 | Mobile Support (iOS/Android) | PENDING |
