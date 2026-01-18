use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use tauri::{AppHandle, Emitter};
use tokio::net::TcpListener;

static SERVER_RUNNING: AtomicBool = AtomicBool::new(false);
static SERVER_PORT: AtomicU16 = AtomicU16::new(8765);

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChannelChangeEvent {
    pub direction: String, // "up" or "down"
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RemoteControlStatus {
    pub running: bool,
    pub port: u16,
}

/// Get remote control server status
#[tauri::command]
pub fn get_remote_control_status() -> RemoteControlStatus {
    RemoteControlStatus {
        running: SERVER_RUNNING.load(Ordering::SeqCst),
        port: SERVER_PORT.load(Ordering::SeqCst),
    }
}

/// Start the remote control HTTP server
#[tauri::command]
pub async fn start_remote_control_server(app: AppHandle, port: u16) -> Result<(), String> {
    if SERVER_RUNNING.load(Ordering::SeqCst) {
        return Err("Remote control server is already running".to_string());
    }

    SERVER_PORT.store(port, Ordering::SeqCst);
    SERVER_RUNNING.store(true, Ordering::SeqCst);

    let app_clone = app.clone();

    // Spawn the server in the background
    tauri::async_runtime::spawn(async move {
        if let Err(e) = run_http_server(app_clone, port).await {
            log::error!("Remote control server error: {}", e);
            SERVER_RUNNING.store(false, Ordering::SeqCst);
        }
    });

    Ok(())
}

/// Stop the remote control HTTP server
#[tauri::command]
pub async fn stop_remote_control_server() -> Result<(), String> {
    SERVER_RUNNING.store(false, Ordering::SeqCst);
    // The server will check this flag and exit gracefully
    Ok(())
}

/// Run a simple HTTP server for remote control
async fn run_http_server(app: AppHandle, port: u16) -> Result<(), String> {
    let listener = TcpListener::bind(format!("0.0.0.0:{}", port))
        .await
        .map_err(|e| format!("Failed to bind to port {}: {}", port, e))?;

    log::info!("Remote control server started on port {}", port);

    while SERVER_RUNNING.load(Ordering::SeqCst) {
        // Accept connection with timeout
        let accept_result = tokio::time::timeout(
            std::time::Duration::from_millis(500),
            listener.accept()
        ).await;

        match accept_result {
            Ok(Ok((mut stream, _addr))) => {
                let app_clone = app.clone();
                tokio::spawn(async move {
                    if let Err(e) = handle_request(&mut stream, app_clone).await {
                        log::error!("Request handling error: {}", e);
                    }
                });
            }
            Ok(Err(e)) => {
                log::error!("Accept error: {}", e);
            }
            Err(_) => {
                // Timeout - check if we should continue
                continue;
            }
        }
    }

    log::info!("Remote control server stopped");
    Ok(())
}

/// Handle a single HTTP request
async fn handle_request(
    stream: &mut tokio::net::TcpStream,
    app: AppHandle,
) -> Result<(), Box<dyn std::error::Error>> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let mut reader = BufReader::new(&mut *stream);
    let mut request_line = String::new();
    reader.read_line(&mut request_line).await?;

    // Parse the request
    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 2 {
        return Ok(());
    }

    let method = parts[0];
    let path = parts[1];

    // Simple routing
    let response = match (method, path) {
        ("GET", "/") | ("GET", "/index.html") => {
            // Serve a simple remote control page
            let html = r#"<!DOCTYPE html>
<html>
<head>
    <title>IPTVnator Remote Control</title>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; 
               display: flex; flex-direction: column; align-items: center; 
               justify-content: center; min-height: 100vh; margin: 0; 
               background: #1a1a2e; color: white; }
        h1 { margin-bottom: 2rem; }
        .buttons { display: flex; flex-direction: column; gap: 1rem; }
        button { padding: 2rem 4rem; font-size: 1.5rem; border: none; 
                 border-radius: 8px; cursor: pointer; background: #4a4a8a; 
                 color: white; transition: transform 0.1s; }
        button:active { transform: scale(0.95); }
        button:hover { background: #5a5a9a; }
    </style>
</head>
<body>
    <h1>IPTVnator Remote</h1>
    <div class="buttons">
        <button onclick="channelUp()">Channel Up</button>
        <button onclick="channelDown()">Channel Down</button>
    </div>
    <script>
        async function channelUp() {
            await fetch('/api/remote-control/channel/up', { method: 'POST' });
        }
        async function channelDown() {
            await fetch('/api/remote-control/channel/down', { method: 'POST' });
        }
    </script>
</body>
</html>"#;
            format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\n\r\n{}",
                html.len(),
                html
            )
        }
        ("POST", "/api/remote-control/channel/up") => {
            app.emit("channel-change", ChannelChangeEvent { direction: "up".to_string() })
                .ok();
            r#"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"success":true}"#.to_string()
        }
        ("POST", "/api/remote-control/channel/down") => {
            app.emit("channel-change", ChannelChangeEvent { direction: "down".to_string() })
                .ok();
            r#"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"success":true}"#.to_string()
        }
        _ => {
            "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".to_string()
        }
    };

    // Write response
    let stream = reader.into_inner();
    stream.write_all(response.as_bytes()).await?;
    stream.flush().await?;

    Ok(())
}
