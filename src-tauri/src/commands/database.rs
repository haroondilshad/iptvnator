// Database commands - Most database operations will be done via tauri-plugin-sql
// from the frontend. This file contains any complex database operations that
// need to be done in Rust for performance reasons.

use serde::{Deserialize, Serialize};

/// Playlist type enum matching the database schema
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "kebab-case")]
pub enum PlaylistType {
    Xtream,
    Stalker,
    M3uFile,
    M3uText,
    M3uUrl,
}

/// Content type enum
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum ContentType {
    Live,
    Movie,
    Series,
}

/// Category type enum
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum CategoryType {
    Live,
    Movies,
    Series,
}

/// Playlist structure
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub server_url: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub date_created: Option<String>,
    pub last_updated: Option<String>,
    #[serde(rename = "type")]
    pub playlist_type: String,
    pub user_agent: Option<String>,
    pub origin: Option<String>,
    pub referrer: Option<String>,
    pub file_path: Option<String>,
    pub auto_refresh: Option<bool>,
    pub mac_address: Option<String>,
    pub url: Option<String>,
    pub last_usage: Option<String>,
}

/// Category structure
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Category {
    pub id: Option<i64>,
    pub playlist_id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub category_type: String,
    pub xtream_id: i64,
    pub hidden: Option<bool>,
}

/// Content structure
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Content {
    pub id: Option<i64>,
    pub category_id: i64,
    pub title: String,
    pub rating: Option<String>,
    pub added: Option<String>,
    pub poster_url: Option<String>,
    pub xtream_id: i64,
    #[serde(rename = "type")]
    pub content_type: String,
}

/// Progress event for content saving
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SaveProgress {
    pub current: i64,
    pub total: i64,
    pub percentage: f64,
}
