//! Le CLI `vaultimate` se branche sur l'application lancée. Ce fichier lui dit où elle écoute et avec quel jeton :
//! `~/.vaultimate/cli.json`. Le jeton est celui de l'agent « cli » (jamais le jeton général) ; il se révoque
//! avec « NOUVEAU JETON » et se renouvelle ici à chaque démarrage.

use serde_json::{json, Value};
use std::fs;

pub const AGENT: &str = "cli";

/// Contenu du fichier de découverte.
pub fn descriptor(port: u16, token: &str, pid: u32, version: &str) -> Value {
    json!({ "port": port, "token": token, "agent": AGENT, "pid": pid, "version": version })
}

/// Écrit le fichier de découverte (créé pour l'utilisateur seul sur un compte Windows standard : il vit dans son dossier personnel).
pub fn publish(port: u16, token: &str) -> Result<(), String> {
    let dir = crate::direct::home()?.join(".vaultimate");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join("cli.json");
    let tmp = dir.join("cli.json.tmp");
    let text = descriptor(port, token, std::process::id(), env!("CARGO_PKG_VERSION")).to_string();
    crate::write_private(&tmp, &text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &file).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_fichier_porte_le_port_le_jeton_de_l_agent_cli_et_rien_d_autre() {
        let v = descriptor(47821, "abc", 12, "0.1.0");
        assert_eq!(v["port"], 47821);
        assert_eq!(v["token"], "abc");
        assert_eq!(v["agent"], "cli");
        assert_eq!(v.as_object().unwrap().len(), 5);
    }
}
