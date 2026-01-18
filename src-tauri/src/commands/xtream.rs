use reqwest::header::{HeaderMap, HeaderValue, REFERER, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct XtreamPayload {
    pub url: String,
    pub params: HashMap<String, String>,
    pub user_agent: Option<String>,
    pub referer: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XtreamResponse {
    pub payload: serde_json::Value,
    pub action: String,
}

/// Proxy Xtream Codes API requests
#[tauri::command]
pub async fn xtream_request(payload: XtreamPayload) -> Result<XtreamResponse, String> {
    let client = reqwest::Client::new();
    
    // Build headers
    let mut headers = HeaderMap::new();
    
    if let Some(ref user_agent) = payload.user_agent {
        if let Ok(value) = HeaderValue::from_str(user_agent) {
            headers.insert(USER_AGENT, value);
        }
    } else {
        headers.insert(
            USER_AGENT,
            HeaderValue::from_static("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"),
        );
    }
    
    if let Some(ref referer) = payload.referer {
        if let Ok(value) = HeaderValue::from_str(referer) {
            headers.insert(REFERER, value);
        }
    }
    
    // Build URL with query params
    let url = format!("{}/player_api.php", payload.url.trim_end_matches('/'));
    
    let response = client
        .get(&url)
        .headers(headers)
        .query(&payload.params)
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;
    
    let action = payload.params.get("action").cloned().unwrap_or_default();
    
    // Try to parse as JSON, fallback to raw text
    let data = if let Ok(json) = response.json::<serde_json::Value>().await {
        json
    } else {
        serde_json::Value::Null
    };
    
    Ok(XtreamResponse {
        payload: data,
        action,
    })
}

/// Fetch playlist content via Xtream API
#[tauri::command]
pub async fn fetch_xtream_content(
    url: String,
    username: String,
    password: String,
    action: String,
    user_agent: Option<String>,
) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::new();
    
    let mut headers = HeaderMap::new();
    if let Some(ref ua) = user_agent {
        if let Ok(value) = HeaderValue::from_str(ua) {
            headers.insert(USER_AGENT, value);
        }
    }
    
    let api_url = format!(
        "{}/player_api.php?username={}&password={}&action={}",
        url.trim_end_matches('/'),
        username,
        password,
        action
    );
    
    let response = client
        .get(&api_url)
        .headers(headers)
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;
    
    let data = response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Failed to parse response: {}", e))?;
    
    Ok(data)
}
