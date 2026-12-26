//! « En direct » partout : pose ou retire, à la demande de l'utilisateur, nos hooks dans les réglages de
//! Claude Code, pour que chaque session de cet ordinateur écrive ce qu'elle fait dans `~/.vaultimate/sessions`.
//! Le script est celui de l'application (jamais un texte venu de la fenêtre) et les autres réglages ne bougent pas.

use serde::Serialize;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

const CONNECTOR: &str = include_str!("../../dist/connector.mjs");
const MARK: &str = "--vaultimate-direct";
const EVENTS: [&str; 14] = [
    "SessionStart", "SessionEnd", "PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "PermissionDenied",
    "SubagentStart", "SubagentStop", "TaskCreated", "TaskCompleted", "PreCompact", "Stop", "MessageDisplay",
];
/// Écrit le script de suivi et dit où il est (aussi utilisé pour Codex).
pub fn write_script() -> Result<String, String> {
    let script = script_of(&home()?);
    write(&script, CONNECTOR)?;
    Ok(script.to_string_lossy().to_string())
}
/// Le rappel glissé avant chaque question : la sortie de ce script est ajoutée au contexte de l'IA.
const MEMOIRE: &str = include_str!("memoire.mjs");
/// La même règle pour Codex, qui lit ses consignes dans ~/.codex/AGENTS.md.
const REGLE: &str = "## Vaultimate (règle posée par l'utilisateur)

- At the start of a task, call memory_search: it is the memory shared by all the user's AIs. Keep what will matter later with memory_save, without being asked: preferences, decisions, project state, lessons.
- Small task: do it, check it, say so in a few lines. Big task: show a short plan in the chat, wait for their ok, then go to the end on your own, testing as you go. If other AIs would help, use team_plan, then team_start once they said yes.
- Always stop before merging, publishing, deleting or paying.
- Look in the vault (search_notes) before asking the user something. Change vault notes only with propose_edit, never by writing the file yourself. For video, sound, captions or posters, use the Vaultimate Studio tools, look at the result (video_view, video_sheet) before saying it is done, and never export: the user does.
";
const DEBUT: &str = "<!-- vaultimate:debut -->";
const FIN: &str = "<!-- vaultimate:fin -->";

/// Pose ou retire la règle dans les consignes de Codex, sans toucher au reste du fichier.
fn set_codex_rule(home: &Path, on: bool) -> Result<(), String> {
    let dir = home.join(".codex");
    if !dir.is_dir() {
        return Ok(());
    }
    let path = dir.join("AGENTS.md");
    // Un fichier présent mais illisible (autre encodage, verrou) n'est jamais traité comme vide : il serait écrasé.
    let before = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("Consignes de Codex illisibles ({}) : rien n'a été modifié. {e}", path.display())),
    };
    let mut rest = before.clone();
    if let (Some(a), Some(z)) = (rest.find(DEBUT), rest.find(FIN)) {
        if z > a {
            rest.replace_range(a..z + FIN.len(), "");
        }
    }
    let mut text = rest.trim_end().to_string();
    if on {
        if !text.is_empty() {
            text.push_str("\n\n");
        }
        text.push_str(&format!("{DEBUT}\n{REGLE}{FIN}"));
    }
    if !text.is_empty() {
        text.push('\n');
    }
    if text == before {
        return Ok(());
    }
    if !before.is_empty() {
        write(&dir.join("AGENTS.md.vaultimate-avant"), &before)?;
    }
    write(&path, &text)
}

/// Au moment de brancher une IA : la règle « passer par Vaultimate » est posée avec la connexion.
pub fn guard(codex: bool) -> Result<(), String> {
    guard_in(&home()?, codex, has_node())
}

fn guard_in(home: &Path, codex: bool, node: bool) -> Result<(), String> {
    if codex {
        set_codex_rule(home, true)
    } else if node {
        set_memory(home, true)
    } else {
        // Le rappel de Claude Code tourne avec Node : sans lui, il échouerait à chaque question.
        Ok(())
    }
}
const UNREADABLE: &str = "Le fichier de réglages de Claude Code a une forme inattendue : rien n'a été modifié.";

#[derive(Serialize)]
pub struct Status {
    on: bool,
    node: bool,
    disabled: bool,
    home: String,
}

pub fn home() -> Result<PathBuf, String> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .ok_or_else(|| "Dossier personnel introuvable.".to_string())
}

fn script_of(home: &Path) -> PathBuf {
    home.join(".vaultimate").join("connector.mjs")
}

fn settings_of(home: &Path) -> PathBuf {
    home.join(".claude").join("settings.json")
}

fn read_settings(home: &Path) -> Result<(Option<String>, Map<String, Value>), String> {
    let path = settings_of(home);
    if !path.exists() {
        return Ok((None, Map::new()));
    }
    let raw = fs::read_to_string(&path).map_err(|_| UNREADABLE.to_string())?;
    match serde_json::from_str::<Value>(raw.trim_start_matches('\u{feff}')) {
        Ok(Value::Object(map)) => Ok((Some(raw), map)),
        _ => Err(UNREADABLE.to_string()),
    }
}

fn ours(handler: &Value, script: &str) -> bool {
    handler["command"] == "node" && handler["args"] == json!([script, MARK])
}

fn has(group: &Value, script: &str) -> bool {
    group["hooks"].as_array().is_some_and(|list| list.iter().any(|h| ours(h, script)))
}

/// Ajoute ce qui manque ; les hooks déjà présents (les tiens) restent tels quels.
fn add(settings: &mut Map<String, Value>, script: &str) -> Result<(), String> {
    let hooks = settings.entry("hooks").or_insert_with(|| json!({})).as_object_mut().ok_or(UNREADABLE)?;
    for event in EVENTS {
        let list = hooks.entry(event).or_insert_with(|| json!([])).as_array_mut().ok_or(UNREADABLE)?;
        if !list.iter().any(|g| has(g, script)) {
            list.push(json!({ "hooks": [{ "type": "command", "command": "node", "args": [script, MARK], "async": true, "timeout": 5 }] }));
        }
    }
    Ok(())
}

/// Retire nos entrées et elles seules : un groupe ou un événement ne disparaît que si nous l'avons vidé.
fn remove(settings: &mut Map<String, Value>, script: &str) {
    let Some(hooks) = settings.get_mut("hooks").and_then(Value::as_object_mut) else { return };
    let mut emptied: Vec<String> = Vec::new();
    for (event, list) in hooks.iter_mut() {
        let Some(list) = list.as_array_mut() else { continue };
        if !list.iter().any(|g| has(g, script)) {
            continue;
        }
        list.retain_mut(|group| {
            if !has(group, script) {
                return true;
            }
            let Some(handlers) = group["hooks"].as_array_mut() else { return true };
            handlers.retain(|h| !ours(h, script));
            !handlers.is_empty()
        });
        if list.is_empty() {
            emptied.push(event.clone());
        }
    }
    for event in emptied {
        hooks.remove(&event);
    }
    if hooks.is_empty() {
        settings.remove("hooks");
    }
}

fn write(path: &Path, text: &str) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("Écriture impossible : {e}");
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(fail)?;
    }
    let temp = path.with_extension("vaultimate-tmp");
    fs::write(&temp, text).map_err(fail)?;
    fs::rename(&temp, path).map_err(fail)
}

fn set(home: &Path, on: bool) -> Result<(), String> {
    let script = script_of(home);
    let name = script.to_string_lossy().to_string();
    let (raw, mut settings) = read_settings(home)?;
    let before = settings.clone();
    if on {
        add(&mut settings, &name)?;
        write(&script, CONNECTOR)?;
    } else {
        remove(&mut settings, &name);
    }
    save(home, raw, &before, settings)
}

fn save(home: &Path, raw: Option<String>, before: &Map<String, Value>, settings: Map<String, Value>) -> Result<(), String> {
    if &settings == before {
        return Ok(());
    }
    if let Some(raw) = raw {
        // Une copie de la version d'avant, au cas où.
        write(&settings_of(home).with_file_name("settings.json.vaultimate-avant"), &raw)?;
    }
    let text = serde_json::to_string_pretty(&Value::Object(settings)).map_err(|_| UNREADABLE.to_string())?;
    write(&settings_of(home), &format!("{text}\n"))
}

fn state(home: &Path) -> (bool, bool) {
    let script = script_of(home).to_string_lossy().to_string();
    let Ok((_, settings)) = read_settings(home) else { return (false, false) };
    let on = EVENTS.iter().all(|event| {
        settings.get("hooks").and_then(|h| h[*event].as_array()).is_some_and(|list| list.iter().any(|g| has(g, &script)))
    });
    (on, settings.get("disableAllHooks") == Some(&Value::Bool(true)))
}

fn memory_script(home: &Path) -> PathBuf {
    home.join(".vaultimate").join("memoire.mjs")
}

fn memory_on(home: &Path) -> bool {
    let script = memory_script(home).to_string_lossy().to_string();
    let Ok((_, settings)) = read_settings(home) else { return false };
    settings.get("hooks").and_then(|h| h["UserPromptSubmit"].as_array()).is_some_and(|list| list.iter().any(|g| has(g, &script)))
}

fn set_memory(home: &Path, on: bool) -> Result<(), String> {
    let script = memory_script(home);
    let name = script.to_string_lossy().to_string();
    let (raw, mut settings) = read_settings(home)?;
    let before = settings.clone();
    if on {
        let hooks = settings.entry("hooks").or_insert_with(|| json!({})).as_object_mut().ok_or(UNREADABLE)?;
        let list = hooks.entry("UserPromptSubmit").or_insert_with(|| json!([])).as_array_mut().ok_or(UNREADABLE)?;
        if !list.iter().any(|g| has(g, &name)) {
            list.push(json!({ "hooks": [{ "type": "command", "command": "node", "args": [name, MARK], "timeout": 5 }] }));
        }
        write(&script, MEMOIRE)?;
    } else {
        remove(&mut settings, &name);
    }
    save(home, raw, &before, settings)
}

#[tauri::command(async)]
pub fn memory_status() -> Result<bool, String> {
    Ok(memory_on(&home()?))
}

#[tauri::command(async)]
pub fn memory_set(on: bool) -> Result<bool, String> {
    let home = home()?;
    set_memory(&home, on)?;
    // La règle de Codex suit : retirée partout quand tu la retires.
    set_codex_rule(&home, on)?;
    Ok(memory_on(&home))
}

fn has_node() -> bool {
    let mut command = std::process::Command::new("node");
    command.arg("--version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // sans fenêtre
    }
    command.output().is_ok_and(|o| o.status.success())
}

fn status_of(home: &Path) -> Status {
    // Après une mise à jour, le rappel suit aussi (une version précédente ne démarrait pas).
    if memory_on(home) && fs::read_to_string(memory_script(home)).ok().as_deref() != Some(MEMOIRE) {
        let _ = write(&memory_script(home), MEMOIRE);
    }
    let (on, disabled) = state(home);
    let script = script_of(home);
    // Après une mise à jour de l'application, le script suit.
    if on && fs::read_to_string(&script).ok().as_deref() != Some(CONNECTOR) {
        let _ = write(&script, CONNECTOR);
    }
    Status { on, node: has_node(), disabled, home: home.to_string_lossy().to_string() }
}

#[tauri::command(async)]
pub fn direct_status() -> Result<Status, String> {
    Ok(status_of(&home()?))
}

#[tauri::command(async)]
pub fn direct_set(on: bool) -> Result<Status, String> {
    let home = home()?;
    set(&home, on)?;
    Ok(status_of(&home))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn regle_codex_posee_et_retiree_sans_toucher_au_reste() {
        let home = temp("codex-regle");
        fs::create_dir_all(home.join(".codex")).unwrap();
        let path = home.join(".codex").join("AGENTS.md");
        fs::write(&path, "Mes consignes.\n").unwrap();
        set_codex_rule(&home, true).unwrap();
        set_codex_rule(&home, true).unwrap();
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.starts_with("Mes consignes.") && text.matches(DEBUT).count() == 1 && text.contains("propose_edit"));
        set_codex_rule(&home, false).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "Mes consignes.\n");
    }

    #[test]
    fn regle_codex_illisible_laissee_intacte() {
        let home = temp("codex-illisible");
        fs::create_dir_all(home.join(".codex")).unwrap();
        let path = home.join(".codex").join("AGENTS.md");
        // « é » en Windows-1252 : pas de l'UTF-8.
        let ansi = b"Mes consignes d\xe9j\xe0 \xe9crites.\n";
        fs::write(&path, ansi).unwrap();
        assert!(set_codex_rule(&home, true).is_err());
        assert!(set_codex_rule(&home, false).is_err());
        assert_eq!(fs::read(&path).unwrap(), ansi);
    }

    #[test]
    fn rappel_claude_pas_pose_sans_node() {
        let home = temp("sans-node");
        guard_in(&home, false, false).unwrap();
        assert!(!memory_on(&home));
        assert!(!memory_script(&home).exists());
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("va-direct-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".claude")).unwrap();
        dir
    }

    #[test]
    fn activer_puis_retirer_laisse_les_reglages_comme_avant() {
        let home = temp("aller-retour");
        let before = "{\n  \"theme\": \"dark\",\n  \"hooks\": {\n    \"PreToolUse\": [\n      {\n        \"matcher\": \"Bash\",\n        \"hooks\": [\n          {\n            \"type\": \"command\",\n            \"command\": \"garde\"\n          }\n        ]\n      }\n    ]\n  },\n  \"model\": \"x\"\n}\n";
        fs::write(settings_of(&home), before).unwrap();
        set(&home, true).unwrap();
        assert!(state(&home).0);
        assert!(script_of(&home).exists());
        let on = fs::read_to_string(settings_of(&home)).unwrap();
        assert!(on.contains("garde"), "le hook existant reste");
        set(&home, true).unwrap();
        assert_eq!(on, fs::read_to_string(settings_of(&home)).unwrap(), "activer deux fois n'ajoute rien");
        set(&home, false).unwrap();
        assert!(!state(&home).0);
        assert_eq!(before, fs::read_to_string(settings_of(&home)).unwrap());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn le_rappel_memoire_se_pose_et_se_retire_sans_toucher_au_suivi() {
        let home = temp("memoire");
        fs::write(settings_of(&home), "{}\n").unwrap();
        set(&home, true).unwrap();
        let suivi = fs::read_to_string(settings_of(&home)).unwrap();
        set_memory(&home, true).unwrap();
        assert!(memory_on(&home) && state(&home).0);
        set_memory(&home, false).unwrap();
        assert!(!memory_on(&home) && state(&home).0);
        assert_eq!(suivi, fs::read_to_string(settings_of(&home)).unwrap());
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn le_rappel_memoire_s_execute_vraiment() {
        if !has_node() {
            return;
        }
        let home = temp("memoire-node");
        set_memory(&home, true).unwrap();
        let out = std::process::Command::new("node").arg(memory_script(&home)).env("HOME", &home).env("USERPROFILE", &home).stdin(std::process::Stdio::null()).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert!(String::from_utf8_lossy(&out.stdout).contains("wait for their ok"));
        let _ = fs::remove_dir_all(home);
    }

    #[test]
    fn un_fichier_illisible_n_est_jamais_reecrit() {
        let home = temp("illisible");
        fs::write(settings_of(&home), "{ pas du json").unwrap();
        assert!(set(&home, true).is_err());
        assert_eq!("{ pas du json", fs::read_to_string(settings_of(&home)).unwrap());
        assert!(!script_of(&home).exists());
        let _ = fs::remove_dir_all(home);
    }
}
