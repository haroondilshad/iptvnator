use reqwest::header::{HeaderMap, HeaderValue, AUTHORIZATION, COOKIE, REFERER, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StalkerPayload {
    pub url: String,
    pub mac: String,
    pub action: String,
    pub token: Option<String>,
    pub params: Option<HashMap<String, String>>,
    pub user_agent: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StalkerResponse {
    pub payload: serde_json::Value,
    pub token: Option<String>,
}

/// Proxy Stalker portal API requests
#[tauri::command]
pub async fn stalker_request(payload: StalkerPayload) -> Result<StalkerResponse, String> {
    let client = reqwest::Client::new();
    
    // Build headers
    let mut headers = HeaderMap::new();
    
    // Set user agent
    let user_agent = payload.user_agent.unwrap_or_else(|| {
        "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3".to_string()
    });
    
    if let Ok(value) = HeaderValue::from_str(&user_agent) {
        headers.insert(USER_AGENT, value);
    }
    
    // Set MAC address cookie
    let cookie = format!("mac={}", payload.mac);
    if let Ok(value) = HeaderValue::from_str(&cookie) {
        headers.insert(COOKIE, value);
    }
    
    // Set referer
    let referer = format!("{}/c/", payload.url);
    if let Ok(value) = HeaderValue::from_str(&referer) {
        headers.insert(REFERER, value);
    }
    
    // Set authorization token if available
    if let Some(ref token) = payload.token {
        if let Ok(value) = HeaderValue::from_str(&format!("Bearer {}", token)) {
            headers.insert(AUTHORIZATION, value);
        }
    }
    
    // Build URL
    let api_url = format!(
        "{}/portal.php?type={}&action={}",
        payload.url.trim_end_matches('/'),
        if payload.action == "handshake" || payload.action == "get_profile" {
            "stb"
        } else {
            "itv"
        },
        payload.action
    );
    
    let mut request = client.get(&api_url).headers(headers);
    
    // Add additional params if provided
    if let Some(params) = payload.params {
        request = request.query(&params);
    }
    
    let response = request
        .send()
        .await
        .map_err(|e| format!("Stalker request failed: {}", e))?;
    
    // Try to extract token from response
    let token = response
        .headers()
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.replace("Bearer ", ""));
    
    let data = response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Failed to parse Stalker response: {}", e))?;
    
    Ok(StalkerResponse {
        payload: data,
        token,
    })
}
