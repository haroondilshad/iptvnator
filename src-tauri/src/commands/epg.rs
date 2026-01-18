use flate2::read::GzDecoder;
use quick_xml::events::Event;
use quick_xml::Reader;
use reqwest;
use serde::{Deserialize, Serialize};
use std::io::{BufReader, Read};
use tauri::ipc::Channel;

/// EPG channel from XMLTV
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EpgChannel {
    pub id: String,
    pub display_name: String,
    pub icon_url: Option<String>,
    pub url: Option<String>,
}

/// EPG program from XMLTV
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EpgProgram {
    pub channel_id: String,
    pub start: String,
    pub stop: String,
    pub title: String,
    pub description: Option<String>,
    pub category: Option<String>,
    pub icon_url: Option<String>,
    pub rating: Option<String>,
    pub episode_num: Option<String>,
}

/// EPG parsing result
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EpgData {
    pub channels: Vec<EpgChannel>,
    pub programs: Vec<EpgProgram>,
    pub source_url: String,
}

/// Progress event for EPG fetching
#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub enum EpgProgressEvent {
    Started { url: String, total_urls: usize },
    Downloading { url: String, current: usize, total: usize },
    Parsing { url: String, current: usize, total: usize },
    ChannelsParsed { count: usize, url: String },
    ProgramsParsed { count: usize, url: String },
    Completed { url: String, channels: usize, programs: usize },
    Error { url: String, message: String },
}

/// Fetch and parse EPG from URLs
#[tauri::command]
pub async fn fetch_epg(
    urls: Vec<String>,
    on_progress: Channel<EpgProgressEvent>,
) -> Result<Vec<EpgData>, String> {
    let mut all_data = Vec::new();
    let total_urls = urls.len();
    
    on_progress
        .send(EpgProgressEvent::Started {
            url: urls.first().cloned().unwrap_or_default(),
            total_urls,
        })
        .map_err(|e| e.to_string())?;
    
    for (index, url) in urls.iter().enumerate() {
        on_progress
            .send(EpgProgressEvent::Downloading {
                url: url.clone(),
                current: index + 1,
                total: total_urls,
            })
            .map_err(|e| e.to_string())?;
        
        match fetch_and_parse_epg(url).await {
            Ok(data) => {
                let channels_count = data.channels.len();
                let programs_count = data.programs.len();
                
                on_progress
                    .send(EpgProgressEvent::Completed {
                        url: url.clone(),
                        channels: channels_count,
                        programs: programs_count,
                    })
                    .map_err(|e| e.to_string())?;
                
                all_data.push(data);
            }
            Err(e) => {
                on_progress
                    .send(EpgProgressEvent::Error {
                        url: url.clone(),
                        message: e.clone(),
                    })
                    .map_err(|e| e.to_string())?;
                // Continue with other URLs
            }
        }
    }
    
    Ok(all_data)
}

/// Fetch and parse a single EPG URL
async fn fetch_and_parse_epg(url: &str) -> Result<EpgData, String> {
    let client = reqwest::Client::new();
    
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("Failed to fetch EPG: {}", e))?;
    
    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("Failed to read EPG response: {}", e))?;
    
    // Check if content is gzipped
    let content: Vec<u8> = if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        // Gzipped content
        let mut decoder = GzDecoder::new(&bytes[..]);
        let mut decompressed = Vec::new();
        decoder
            .read_to_end(&mut decompressed)
            .map_err(|e| format!("Failed to decompress EPG: {}", e))?;
        decompressed
    } else {
        bytes.to_vec()
    };
    
    parse_xmltv(&content, url)
}

/// Parse XMLTV content
fn parse_xmltv(content: &[u8], source_url: &str) -> Result<EpgData, String> {
    let mut reader = Reader::from_reader(BufReader::new(content));
    reader.config_mut().trim_text(true);
    
    let mut channels = Vec::new();
    let mut programs = Vec::new();
    let mut buf = Vec::new();
    
    // Current parsing state
    let mut current_channel: Option<EpgChannel> = None;
    let mut current_program: Option<EpgProgram> = None;
    let mut current_element = String::new();
    
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                current_element = name.clone();
                
                match name.as_str() {
                    "channel" => {
                        let id = e
                            .attributes()
                            .filter_map(|a| a.ok())
                            .find(|a| a.key.as_ref() == b"id")
                            .map(|a| String::from_utf8_lossy(&a.value).to_string())
                            .unwrap_or_default();
                        
                        current_channel = Some(EpgChannel {
                            id,
                            display_name: String::new(),
                            icon_url: None,
                            url: None,
                        });
                    }
                    "programme" => {
                        let mut channel_id = String::new();
                        let mut start = String::new();
                        let mut stop = String::new();
                        
                        for attr in e.attributes().filter_map(|a| a.ok()) {
                            match attr.key.as_ref() {
                                b"channel" => {
                                    channel_id = String::from_utf8_lossy(&attr.value).to_string()
                                }
                                b"start" => {
                                    start = parse_xmltv_time(&String::from_utf8_lossy(&attr.value))
                                }
                                b"stop" => {
                                    stop = parse_xmltv_time(&String::from_utf8_lossy(&attr.value))
                                }
                                _ => {}
                            }
                        }
                        
                        current_program = Some(EpgProgram {
                            channel_id,
                            start,
                            stop,
                            title: String::new(),
                            description: None,
                            category: None,
                            icon_url: None,
                            rating: None,
                            episode_num: None,
                        });
                    }
                    "icon" => {
                        if let Some(ref mut channel) = current_channel {
                            channel.icon_url = e
                                .attributes()
                                .filter_map(|a| a.ok())
                                .find(|a| a.key.as_ref() == b"src")
                                .map(|a| String::from_utf8_lossy(&a.value).to_string());
                        }
                        if let Some(ref mut program) = current_program {
                            program.icon_url = e
                                .attributes()
                                .filter_map(|a| a.ok())
                                .find(|a| a.key.as_ref() == b"src")
                                .map(|a| String::from_utf8_lossy(&a.value).to_string());
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(ref e)) => {
                let text = e.unescape().map(|s| s.to_string()).unwrap_or_default();
                
                if let Some(ref mut channel) = current_channel {
                    match current_element.as_str() {
                        "display-name" => channel.display_name = text.clone(),
                        "url" => channel.url = Some(text.clone()),
                        _ => {}
                    }
                }
                
                if let Some(ref mut program) = current_program {
                    match current_element.as_str() {
                        "title" => program.title = text.clone(),
                        "desc" => program.description = Some(text.clone()),
                        "category" => program.category = Some(text.clone()),
                        "rating" => program.rating = Some(text.clone()),
                        "episode-num" => program.episode_num = Some(text.clone()),
                        _ => {}
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                
                match name.as_str() {
                    "channel" => {
                        if let Some(channel) = current_channel.take() {
                            if !channel.display_name.is_empty() {
                                channels.push(channel);
                            }
                        }
                    }
                    "programme" => {
                        if let Some(program) = current_program.take() {
                            if !program.title.is_empty() {
                                programs.push(program);
                            }
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("XML parsing error: {}", e)),
            _ => {}
        }
        buf.clear();
    }
    
    Ok(EpgData {
        channels,
        programs,
        source_url: source_url.to_string(),
    })
}

/// Parse XMLTV time format to ISO 8601
fn parse_xmltv_time(time_str: &str) -> String {
    // XMLTV format: 20240118120000 +0000
    // Convert to ISO 8601: 2024-01-18T12:00:00Z
    let time_str = time_str.trim();
    
    if time_str.len() >= 14 {
        let date_part = &time_str[..14];
        if let (Ok(year), Ok(month), Ok(day), Ok(hour), Ok(min), Ok(sec)) = (
            date_part[0..4].parse::<u32>(),
            date_part[4..6].parse::<u32>(),
            date_part[6..8].parse::<u32>(),
            date_part[8..10].parse::<u32>(),
            date_part[10..12].parse::<u32>(),
            date_part[12..14].parse::<u32>(),
        ) {
            return format!(
                "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
                year, month, day, hour, min, sec
            );
        }
    }
    
    time_str.to_string()
}

/// Get programs for a specific channel
#[tauri::command]
pub async fn get_channel_programs(_channel_id: String) -> Result<Vec<EpgProgram>, String> {
    // This will be implemented to query the database
    // For now, return empty - the frontend will use SQL plugin directly
    Ok(Vec::new())
}

/// Search EPG programs by title
#[tauri::command]
pub async fn search_epg_programs(
    _search_term: String,
    _limit: Option<u32>,
) -> Result<Vec<EpgProgram>, String> {
    // This will be implemented to query the database
    // For now, return empty - the frontend will use SQL plugin directly
    Ok(Vec::new())
}

/// Clear all EPG data
#[tauri::command]
pub async fn clear_all_epg() -> Result<(), String> {
    // This will be implemented with database access
    // For now, return Ok - the frontend will use SQL plugin directly
    Ok(())
}
