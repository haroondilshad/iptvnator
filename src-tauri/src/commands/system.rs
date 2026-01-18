use local_ip_address::local_ip;
use serde::Serialize;

#[derive(Serialize)]
pub struct IpAddresses {
    pub ipv4: Option<String>,
    pub ipv6: Option<String>,
}

/// Get local IP addresses
#[tauri::command]
pub fn get_local_ip_addresses() -> Result<IpAddresses, String> {
    let ipv4 = local_ip().ok().map(|ip| ip.to_string());
    
    Ok(IpAddresses {
        ipv4,
        ipv6: None, // IPv6 not commonly needed
    })
}
