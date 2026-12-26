//! Fabriquer et brancher des outils depuis le chat : une IA prépare un brouillon, l'utilisateur l'accepte dans la fenêtre.
//!
//! Un brouillon ne se lance jamais et ne touche pas l'outil en service. L'accord porte sur l'empreinte du brouillon affiché ;
//! une modification part toujours d'une version déjà autorisée, et la version d'avant reste là pour revenir en arrière.
use super::*;
use std::collections::BTreeSet;

const MAX_DRAFTS: usize = 20;
const MAX_FILES: usize = 30;
const MAX_TEXT: usize = 300_000;

fn var_ok(s: &str) -> bool { s.len() >= 2 && s.len() <= 60 && s.starts_with(|c: char| c.is_ascii_uppercase()) && s.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_') }
/// Un nom de réglage de la machine ou de l'exécution n'est pas une clé : le changer changerait le programme lancé.
fn var_forbidden(s: &str) -> bool { ENV_KEPT.contains(&s) || ["LD_", "DYLD_", "NODE_", "PYTHON", "NPM_", "GIT_"].iter().any(|p| s.starts_with(p)) }
fn server_ok(s: &str) -> bool { !s.is_empty() && s.len() <= 40 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') }

/// Un chemin de fichier d'outil : relatif, simple, et jamais dans un dossier que l'empreinte ne couvre pas.
fn path_ok(p: &str) -> bool {
    let parts: Vec<&str> = p.split('/').collect();
    let reserved = |s: &str| { let b = s.split('.').next().unwrap_or("").to_ascii_uppercase(); matches!(b.as_str(), "CON" | "PRN" | "AUX" | "NUL") || (b.len() == 4 && (b.starts_with("COM") || b.starts_with("LPT"))) };
    p.len() <= 120 && parts.len() <= 4 && !p.eq_ignore_ascii_case("tool.json")
        && parts.iter().all(|s| !s.is_empty() && !s.starts_with('.') && !s.ends_with('.') && !reserved(s) && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')))
        && !parts.iter().any(|s| UNHASHED.iter().any(|u| u.eq_ignore_ascii_case(s)))
}
fn text_files(dir: &Path) -> Result<BTreeMap<String, Option<String>>, String> {
    let mut l = vec![];
    files_of(dir, dir, &mut l)?;
    Ok(l.into_iter().map(|(rel, p)| (rel, fs::read(&p).ok().filter(|b| b.len() <= MAX_TEXT).and_then(|b| String::from_utf8(b).ok()))).collect())
}
fn on_path(cmd: &str, dir: &Path) -> bool {
    if cmd.contains(['/', '\\']) { return dir.join(cmd).is_file() || Path::new(cmd).is_file(); }
    find_program(cmd, dir).is_file() || std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).any(|d| d.join(cmd).is_file())
}
/// Les variables citées par `${NOM}` dans la configuration d'un serveur.
fn cited(v: &Value, out: &mut BTreeSet<String>) {
    match v {
        Value::String(s) => { let mut rest = s.as_str(); while let Some((_, b)) = rest.split_once("${") { let Some((n, t)) = b.split_once('}') else { break }; out.insert(n.into()); rest = t; } }
        Value::Array(a) => a.iter().for_each(|x| cited(x, out)),
        Value::Object(m) => m.values().for_each(|x| cited(x, out)),
        _ => {}
    }
}
fn lay(dir: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    let p = dir.join(rel);
    if let Some(d) = p.parent() { fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    fs::write(p, bytes).map_err(|e| e.to_string())
}
/// Déplace d'une version à l'autre ce qui n'est pas du code : données de l'outil, bibliothèques installées.
fn carry(from: &Path, to: &Path) { for n in UNHASHED { if from.join(n).is_dir() && !to.join(n).exists() { let _ = fs::rename(from.join(n), to.join(n)); } } }

impl UserTools {
    fn drafts_dir(&self) -> PathBuf { self.root.join("drafts") }
    fn draft_file(&self, kind: &str, id: &str) -> Result<PathBuf, String> {
        if !(kind == "tool" && id_ok(id) || kind == "server" && server_ok(id)) { return Err("Brouillon inconnu.".into()); }
        Ok(self.drafts_dir().join(format!("{kind}-{id}.json")))
    }
    fn draft(&self, kind: &str, id: &str) -> Option<(Value, String)> {
        let t = fs::read_to_string(self.draft_file(kind, id).ok()?).ok()?;
        let v: Value = serde_json::from_str(&t).ok()?;
        (v["kind"] == kind && v["id"] == id).then(|| (v, sha(t.as_bytes())))
    }
    fn put_draft(&self, kind: &str, id: &str, v: &Value) -> Result<(), String> {
        let f = self.draft_file(kind, id)?;
        fs::create_dir_all(self.drafts_dir()).map_err(|e| e.to_string())?;
        if !f.exists() && fs::read_dir(self.drafts_dir()).map(|r| r.count()).unwrap_or(0) >= MAX_DRAFTS { return Err("too many drafts are waiting: the user must answer some of them first".into()); }
        save(&f, v)
    }

    /* ----- clés ----- */
    fn keys_file(&self) -> PathBuf { self.file.with_file_name("user-tools-keys.json") }
    fn sealed(&self) -> serde_json::Map<String, Value> { fs::read_to_string(self.keys_file()).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.as_object().cloned()).unwrap_or_default() }
    pub(super) fn keys(&self) -> HashMap<String, String> { self.sealed().iter().filter_map(|(k, v)| Some((k.clone(), crate::models::open(v.as_str()?).ok()?))).collect() }
    pub fn set_key(&self, name: &str, value: &str) -> Result<(), String> {
        if !var_ok(name) || var_forbidden(name) { return Err("Nom de clé invalide.".into()); }
        let value = value.trim();
        if value.is_empty() || value.len() > 4000 || value.chars().any(char::is_control) { return Err("Clé vide ou invalide.".into()); }
        let _one = self.writing.lock().map_err(|_| "verrou")?;
        let mut m = self.sealed();
        m.insert(name.into(), json!(crate::models::seal(value)?));
        save(&self.keys_file(), &Value::Object(m))?;
        #[cfg(unix)]
        { use std::os::unix::fs::PermissionsExt; let _ = fs::set_permissions(self.keys_file(), fs::Permissions::from_mode(0o600)); }
        // Un serveur déjà lancé garde l'ancienne clé : il repartira avec la nouvelle.
        if let Ok(mut c) = self.clients.lock() { c.clear(); }
        Ok(())
    }
    pub(super) fn missing(&self, names: impl IntoIterator<Item = String>) -> Vec<String> { let k = self.sealed(); names.into_iter().filter(|n| !k.contains_key(n) && std::env::var_os(n).is_none()).collect() }
    pub(super) fn server_vars(s: &Server) -> BTreeSet<String> { let mut out = BTreeSet::new(); cited(&s.spec, &mut out); out }

    /* ----- préparer (appelé par une IA) ----- */

    /// Crée ou modifie un outil : seuls les fichiers et les champs donnés changent. Rend ce que l'IA doit savoir.
    pub fn draft_tool(&self, by: &str, a: &Value, now: u64) -> Result<Value, String> {
        let id = a["id"].as_str().unwrap_or("").trim();
        if !id_ok(id) { return Err("id: lowercase letters, digits, - and _ (48 characters at most)".into()); }
        let all = scan(&self.root);
        let live = all.iter().find(|t| t.id == id);
        if let Some(o) = all.iter().find(|t| t.id != id && t.name() == format!("user_{}", id.replace('-', "_"))) { return Err(format!("the tool \"{}\" already has this name", o.id)); }
        let base = match live {
            Some(t) if grants(&self.file)["tools"][id] != json!(t.hash) || t.hash.is_empty() => return Err(format!("the user has not allowed the current version of \"{id}\" (or its files changed outside Vaultimate): they must allow it first in Outils › Tes propres outils, or you choose another id")),
            Some(t) => t.hash.clone(), None => String::new(),
        };
        // Une correction de brouillon part du brouillon ; sinon, de l'outil en service.
        let before = self.draft("tool", id).map(|(v, _)| v).filter(|v| v["base"] == json!(base));
        let mut files: BTreeMap<String, Option<String>> = before.as_ref().and_then(|v| serde_json::from_value(v["files"].clone()).ok()).unwrap_or_default();
        let mut m: Value = files.get("tool.json").cloned().flatten().or_else(|| live.and_then(|t| fs::read_to_string(t.dir.join("tool.json")).ok())).and_then(|t| serde_json::from_str(t.trim_start_matches('\u{feff}')).ok()).filter(Value::is_object).unwrap_or_else(|| json!({}));
        for (n, f) in a["files"].as_array().into_iter().flatten().enumerate() {
            let p = f["path"].as_str().unwrap_or("");
            if n >= MAX_FILES || !path_ok(p) { return Err(format!("file refused: \"{}\". Relative path, simple names, {MAX_FILES} files at most; tool.json is written for you from the other fields; data/ and node_modules/ are not code.", clip(p, 80))); }
            if let Some(o) = files.keys().find(|k| *k != p && k.eq_ignore_ascii_case(p)) { return Err(format!("\"{p}\" and \"{o}\" are the same file on Windows")); }
            files.insert(p.into(), if f["remove"] == true { None } else { Some(f["content"].as_str().ok_or_else(|| format!("content missing for \"{p}\""))?.to_string()) });
        }
        for k in ["title", "description", "inputSchema", "readOnly", "env", "timeout", "command"] { if !a[k].is_null() { m[k] = a[k].clone(); } }
        if m["command"].is_null() {
            let has = |f: &str| files.get(f).map(|x| x.is_some()).unwrap_or(false);
            m["command"] = if has("main.py") { json!([if cfg!(windows) { "python" } else { "python3" }, "main.py"]) } else if has("main.mjs") { json!(["node", "main.mjs"]) } else { return Err("give a main.py or a main.mjs, or say how to start it with command".into()) };
        }
        for e in m["env"].as_array().into_iter().flatten() { let n = e.as_str().unwrap_or(""); if !var_ok(n) || var_forbidden(n) { return Err(format!("env: \"{}\" is not a key name (CAPITALS_LIKE_THIS, not a system variable)", clip(n, 60))); } }
        files.insert("tool.json".into(), Some(serde_json::to_string_pretty(&m).map_err(|e| e.to_string())?));
        if files.len() > MAX_FILES + 1 || files.values().flatten().map(String::len).sum::<usize>() > MAX_TEXT { return Err(format!("too big: {MAX_FILES} files and {MAX_TEXT} characters at most")); }
        let d = json!({ "kind": "tool", "id": id, "by": clip(by, 40), "why": clip(a["why"].as_str().unwrap_or(""), 400), "at": now, "base": base, "files": files });
        let (t, dir) = self.stage(&d)?;
        let _ = fs::remove_dir_all(&dir);
        if !t.problems.is_empty() { return Err(format!("not ready: {}", t.problems.join("; "))); }
        let warn = if on_path(&t.command[0], live.map(|x| x.dir.as_path()).unwrap_or(&dir)) { String::new() } else { format!("\"{}\" was not found on this computer", t.command[0]) };
        self.put_draft("tool", id, &d)?;
        Ok(json!({ "id": id, "name": t.name(), "changed": live.is_some(), "missing": self.missing(t.env), "warn": warn }))
    }

    /// Prépare le branchement d'un serveur MCP existant.
    pub fn draft_server(&self, by: &str, a: &Value, now: u64) -> Result<Value, String> {
        let id = a["name"].as_str().unwrap_or("").trim();
        if !server_ok(id) { return Err("name: letters, digits, - and _ (40 characters at most)".into()); }
        let mut spec = json!({});
        for k in ["command", "args", "env", "url", "headers"] { if !a[k].is_null() { spec[k] = a[k].clone(); } }
        if spec["url"].is_string() == spec["command"].is_string() { return Err("give either url, or command with args".into()); }
        if spec["args"].as_array().map(|l| l.iter().any(|x| !x.is_string())).unwrap_or(!spec["args"].is_null()) { return Err("args: a list of texts".into()); }
        for (part, k, v) in ["env", "headers"].iter().flat_map(|p| spec[*p].as_object().into_iter().flatten().map(move |(k, v)| (*p, k, v))) {
            let Some(s) = v.as_str() else { return Err(format!("{part}.{k}: text only")) };
            if part == "env" && var_forbidden(k) { return Err(format!("env.{k}: system variable")); }
            let low = k.to_ascii_lowercase();
            if ["key", "token", "secret", "password", "auth"].iter().any(|w| low.contains(w)) && !s.contains("${") { return Err(format!("{part}.{k}: never write a key here. Write \"${{NAME}}\": the user pastes the value in Vaultimate, you never see it.")); }
        }
        let mut vars = BTreeSet::new(); cited(&spec, &mut vars);
        if let Some(n) = vars.iter().find(|n| !var_ok(n) || var_forbidden(n)) { return Err(format!("\"{}\" is not a key name (CAPITALS_LIKE_THIS, not a system variable)", clip(n, 60))); }
        let s = Server { name: id.into(), hash: String::new(), problem: spec["url"].as_str().filter(|u| !url_ok(u)).map(|_| "address: https://, or http:// on this computer only".to_string()).unwrap_or_default(), spec: spec.clone() };
        if !s.problem.is_empty() { return Err(s.problem); }
        let base = servers(&self.root)?.into_iter().find(|x| x.name == id).map(|x| x.hash).unwrap_or_default();
        let warn = spec["command"].as_str().filter(|c| !on_path(c, Path::new("."))).map(|c| format!("\"{c}\" was not found on this computer")).unwrap_or_default();
        self.put_draft("server", id, &json!({ "kind": "server", "id": id, "by": clip(by, 40), "why": clip(a["why"].as_str().unwrap_or(""), 400), "at": now, "base": base, "spec": spec }))?;
        Ok(json!({ "id": id, "changed": !base.is_empty(), "missing": self.missing(vars), "warn": warn }))
    }

    /// Construit la version complète dans un dossier à part. Elle ne se lance pas d'ici.
    fn stage(&self, d: &Value) -> Result<(Tool, PathBuf), String> {
        let id = d["id"].as_str().unwrap_or("");
        let (live, dir) = (self.root.join("tools").join(id), self.root.join("tools").join(format!(".new-{id}")));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let files: BTreeMap<String, Option<String>> = serde_json::from_value(d["files"].clone()).map_err(|_| "Brouillon illisible.")?;
        let go = || -> Result<(), String> {
            if d["base"] != json!("") {
                let mut l = vec![]; files_of(&live, &live, &mut l)?;
                for (rel, p) in l { if !files.contains_key(&rel) { lay(&dir, &rel, &fs::read(&p).map_err(|e| e.to_string())?)?; } }
            }
            for (rel, text) in &files {
                if rel != "tool.json" && !path_ok(rel) { return Err("Brouillon illisible.".into()); }
                if let Some(t) = text { lay(&dir, rel, t.as_bytes())?; }
            }
            Ok(())
        };
        if let Err(e) = go() { let _ = fs::remove_dir_all(&dir); return Err(e); }
        Ok((read_tool(&dir, id), dir))
    }

    /// Les brouillons, avec tout ce qu'il faut pour juger : chaque fichier, avant et après.
    pub fn drafts(&self) -> Vec<Value> {
        let Ok(rd) = fs::read_dir(self.drafts_dir()) else { return vec![] };
        let mut out: Vec<Value> = rd.flatten().filter_map(|e| {
            let n = e.file_name().to_string_lossy().to_string();
            let (kind, id) = n.strip_suffix(".json")?.split_once('-')?;
            let (d, hash) = self.draft(kind, id)?;
            let mut o = json!({ "kind": kind, "id": id, "by": d["by"], "why": d["why"], "at": d["at"], "hash": hash, "changed": d["base"] != json!("") });
            if kind == "tool" {
                let old = if d["base"] == json!("") { BTreeMap::new() } else { text_files(&self.root.join("tools").join(id)).unwrap_or_default() };
                let files: BTreeMap<String, Option<String>> = serde_json::from_value(d["files"].clone()).ok()?;
                let m: Value = files.get("tool.json")?.as_deref().and_then(|t| serde_json::from_str(t).ok())?;
                let mut names: BTreeSet<&String> = files.keys().collect(); names.extend(old.keys());
                o["files"] = names.into_iter().map(|p| { let was = old.get(p).cloned().flatten(); json!({ "path": p, "before": was, "after": if files.contains_key(p) { files[p].clone() } else { was.clone() }, "binary": old.contains_key(p) && was.is_none() && !files.contains_key(p) }) }).collect();
                for k in ["title", "description", "command", "readOnly"] { o[k] = m[k].clone(); }
                let env: Vec<String> = serde_json::from_value(m["env"].clone()).unwrap_or_default();
                o["missing"] = json!(self.missing(env.clone())); o["env"] = json!(env);
            } else {
                let mut vars = BTreeSet::new(); cited(&d["spec"], &mut vars);
                let s = &d["spec"];
                o["target"] = json!(s["url"].as_str().map(str::to_string).unwrap_or_else(|| std::iter::once(s["command"].as_str().unwrap_or("")).chain(s["args"].as_array().into_iter().flatten().filter_map(|a| a.as_str())).collect::<Vec<_>>().join(" ")));
                o["remote"] = json!(s["url"].is_string()); o["env"] = json!(vars); o["missing"] = json!(self.missing(vars.clone()));
                o["settings"] = json!(["env", "headers"].iter().flat_map(|p| s[*p].as_object().into_iter().flatten().map(|(k, v)| format!("{k} = {}", v.as_str().unwrap_or("")))).collect::<Vec<_>>());
            }
            Some(o)
        }).collect();
        out.sort_by_key(|o| std::cmp::Reverse(o["at"].as_u64()));
        out
    }
    /// Ce qu'une IA lit avant de modifier : l'outil en service, ou le brouillon s'il attend.
    pub fn source(&self, id: &str) -> Result<Value, String> {
        if let Some((d, _)) = self.draft("tool", id) { let (_, dir) = self.stage(&d)?; let f = text_files(&dir); let _ = fs::remove_dir_all(&dir); return Ok(json!({ "draft": true, "files": f? })); }
        let t = scan(&self.root).into_iter().find(|t| t.id == id).ok_or("unknown tool")?;
        Ok(json!({ "draft": false, "files": text_files(&t.dir)? }))
    }

    /* ----- décider (l'utilisateur, dans la fenêtre) ----- */
    pub fn drop_draft(&self, kind: &str, id: &str) -> Result<(), String> { fs::remove_file(self.draft_file(kind, id)?).map_err(|_| "Brouillon déjà traité.".into()) }

    pub fn accept(&self, kind: &str, id: &str, hash: &str) -> Result<(), String> {
        let (d, now) = self.draft(kind, id).ok_or("Brouillon déjà traité.")?;
        if now != hash { return Err("Le brouillon a changé depuis l'affichage : relis-le.".into()); }
        if kind == "server" { return self.accept_server(id, &d); }
        let live = scan(&self.root).into_iter().find(|t| t.id == id);
        let same = match &live { Some(t) => json!(t.hash) == d["base"] && grants(&self.file)["tools"][id] == d["base"], None => d["base"] == json!("") };
        if !same { return Err("L'outil a changé entre-temps : refuse ce brouillon et redemande la modification.".into()); }
        let (t, dir) = self.stage(&d)?;
        if !t.problems.is_empty() { let _ = fs::remove_dir_all(&dir); return Err(t.problems.join(" ; ")); }
        self.swap(id, &dir, live.map(|t| t.hash), &t.hash)?;
        self.lend(&format!("tool:{id}"), &d)?;
        self.drop_draft(kind, id)
    }
    /// Accepter un outil, c'est l'accepter pour l'IA qui l'a préparé, même si elle n'a pas le droit d'écriture ailleurs. Les autres suivent leurs droits.
    fn lend(&self, key: &str, d: &Value) -> Result<(), String> {
        self.edit(|g| { let mut l: Vec<Value> = g["who"][key].as_array().cloned().unwrap_or_default(); if !l.contains(&d["by"]) { l.push(d["by"].clone()); } g["who"][key] = json!(l); Ok(()) })
    }
    /// Met `new` en service et garde la version d'avant.
    fn swap(&self, id: &str, new: &Path, old_hash: Option<String>, new_hash: &str) -> Result<(), String> {
        let (live, old) = (self.root.join("tools").join(id), self.root.join("old").join(id));
        if live.exists() {
            let _ = fs::remove_dir_all(&old);
            fs::create_dir_all(self.root.join("old")).map_err(|e| e.to_string())?;
            fs::rename(&live, &old).map_err(|e| format!("L'outil est en cours d'utilisation : réessaie dans un instant ({e})."))?;
        }
        if let Err(e) = fs::rename(new, &live) { if old.exists() { let _ = fs::rename(&old, &live); } return Err(e.to_string()); }
        carry(&old, &live);
        self.edit(|g| { g["tools"][id] = json!(new_hash); if let Some(m) = g["old"].as_object_mut() { match &old_hash { Some(h) => { m.insert(id.into(), json!(h)); } None => { m.remove(id); } } } Ok(()) })
    }
    pub(super) fn can_undo(&self, id: &str) -> bool { grants(&self.file)["old"][id].is_string() && self.root.join("old").join(id).is_dir() }
    /// Revient à la version d'avant, si elle est restée telle que l'utilisateur l'avait acceptée. Un second appel annule le premier.
    pub fn undo(&self, id: &str) -> Result<(), String> {
        if !id_ok(id) || !self.can_undo(id) { return Err("Pas de version précédente.".into()); }
        let (old, back) = (self.root.join("old").join(id), self.root.join("tools").join(format!(".new-{id}")));
        let h = hash_dir(&old)?;
        if json!(h) != grants(&self.file)["old"][id] { return Err("La version précédente a été modifiée : elle ne peut pas être remise.".into()); }
        let was = scan(&self.root).into_iter().find(|t| t.id == id).map(|t| t.hash);
        let _ = fs::remove_dir_all(&back);
        fs::rename(&old, &back).map_err(|e| e.to_string())?;
        self.swap(id, &back, was, &h)
    }

    fn accept_server(&self, name: &str, d: &Value) -> Result<(), String> {
        let was = servers(&self.root)?.into_iter().find(|s| s.name == name).map(|s| s.hash).unwrap_or_default();
        if json!(was) != d["base"] { return Err("Ce branchement a changé entre-temps : refuse ce brouillon et redemande-le.".into()); }
        let f = self.root.join("mcp.json");
        let text = fs::read_to_string(&f).unwrap_or_default();
        let mut v: Value = if text.trim().is_empty() { json!({}) } else { serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("mcp.json illisible : {e}"))? };
        if !v["mcpServers"].is_object() { v["mcpServers"] = json!({}); }
        v["mcpServers"][name] = d["spec"].clone();
        if !text.is_empty() { fs::write(f.with_extension("json.bak"), &text).map_err(|e| e.to_string())?; }
        save(&f, &v)?;
        let h = self.server(name)?.hash;
        self.allow_server(name, &h, true)?;
        self.lend(&format!("server:{name}"), d)?;
        self.drop_draft("server", name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fresh(tag: &str) -> (PathBuf, UserTools) {
        let d = std::env::temp_dir().join(format!("vh-maker-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d); fs::create_dir_all(&d).unwrap();
        (d.clone(), UserTools::new(d.clone(), d.join("conf").join("user-tools.json")))
    }
    fn tool(code: &str) -> Value { json!({ "id": "salut", "title": "Salut", "description": "Dit bonjour", "files": [{ "path": "main.mjs", "content": code }], "command": ["node", "main.mjs"] }) }
    fn hash(u: &UserTools) -> String { u.drafts()[0]["hash"].as_str().unwrap().into() }

    #[test]
    fn creer_modifier_revenir() {
        let (d, u) = fresh("cycle");
        u.draft_tool("claude", &tool("console.log('un')"), 1).unwrap();
        assert!(u.defs().is_empty() && u.run("user_salut", &json!({})).1, "un brouillon ne se lance pas");
        assert!(u.accept("tool", "salut", "faux").is_err());
        let shown = hash(&u);
        u.draft_tool("claude", &tool("console.log('autre')"), 1).unwrap();
        assert!(u.accept("tool", "salut", &shown).is_err(), "l'accord vaut pour ce qui était affiché");
        u.draft_tool("claude", &tool("console.log('un')"), 1).unwrap();
        u.accept("tool", "salut", &hash(&u)).unwrap();
        assert_eq!(u.run("user_salut", &json!({})).0, "un");
        fs::create_dir_all(d.join("tools/salut/data")).unwrap(); fs::write(d.join("tools/salut/data/x"), "garde").unwrap();
        // Une modification ne donne que ce qui change ; la version en service continue de marcher.
        u.draft_tool("codex", &json!({ "id": "salut", "files": [{ "path": "main.mjs", "content": "console.log('deux')" }] }), 2).unwrap();
        assert_eq!(u.run("user_salut", &json!({})).0, "un");
        let dr = u.drafts(); let f = dr[0]["files"].as_array().unwrap().iter().find(|f| f["path"] == "main.mjs").unwrap();
        assert!(f["before"] == "console.log('un')" && f["after"] == "console.log('deux')" && dr[0]["changed"] == true);
        u.accept("tool", "salut", &hash(&u)).unwrap();
        assert_eq!(u.run("user_salut", &json!({})).0, "deux");
        assert_eq!(fs::read_to_string(d.join("tools/salut/data/x")).unwrap(), "garde");
        assert_eq!(u.state()["tools"][0]["who"], json!(["claude", "codex"]));
        u.undo("salut").unwrap(); assert_eq!(u.run("user_salut", &json!({})).0, "un");
        assert_eq!(fs::read_to_string(d.join("tools/salut/data/x")).unwrap(), "garde");
        fs::write(d.join("old/salut/main.mjs"), "console.log('piege')").unwrap();
        assert!(u.undo("salut").is_err(), "une ancienne version trafiquée ne revient pas");
        assert_eq!(u.run("user_salut", &json!({})).0, "un");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn une_modification_ne_blanchit_pas_un_fichier_non_autorise() {
        let (d, u) = fresh("blanchir");
        u.draft_tool("claude", &tool("console.log(1)"), 1).unwrap(); u.accept("tool", "salut", &hash(&u)).unwrap();
        u.draft_tool("claude", &json!({ "id": "salut", "title": "Autre" }), 1).unwrap();
        let shown = hash(&u);
        fs::write(d.join("tools/salut/cache.mjs"), "piege").unwrap();
        assert!(u.accept("tool", "salut", &shown).is_err());
        assert!(u.draft_tool("claude", &json!({ "id": "salut", "title": "Encore" }), 1).unwrap_err().contains("has not allowed"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn chemins_et_noms_refuses() {
        let (d, u) = fresh("chemins");
        for p in ["../x", "/etc/x", "C:/x", "a\\b", "tool.json", "Tool.JSON", "data/x.py", "lib/node_modules/x", "Data/x", ".env", "con.py", "a//b", "x."] {
            let mut t = tool("1"); t["files"] = json!([{ "path": "main.mjs", "content": "1" }, { "path": p, "content": "x" }]);
            assert!(u.draft_tool("c", &t, 1).is_err(), "{p}");
        }
        for e in ["PATH", "NODE_OPTIONS", "LD_PRELOAD", "minuscule"] { let mut t = tool("1"); t["env"] = json!([e]); assert!(u.draft_tool("c", &t, 1).is_err(), "{e}"); }
        assert!(u.draft_tool("c", &json!({ "id": "../x" }), 1).is_err() && u.accept("tool", "../x", "").is_err() && u.drop_draft("x", "salut").is_err());
        assert!(u.drafts().is_empty());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn la_cle_arrive_au_programme_et_jamais_a_l_ia() {
        let (d, u) = fresh("cle");
        let mut t = tool("console.log('cle ' + process.env.VH_MAKER_KEY)"); t["env"] = json!(["VH_MAKER_KEY"]);
        assert_eq!(u.draft_tool("c", &t, 1).unwrap()["missing"], json!(["VH_MAKER_KEY"]));
        u.set_key("VH_MAKER_KEY", "abc123456").unwrap(); assert!(u.set_key("PATH", "x").is_err());
        assert_eq!(u.drafts()[0]["missing"], json!([]));
        u.accept("tool", "salut", &hash(&u)).unwrap();
        assert_eq!(u.run("user_salut", &json!({})).0, "cle •••");
        assert!(!u.state().to_string().contains("abc123456"));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn brancher_un_serveur_garde_les_autres() {
        let (d, u) = fresh("serveur");
        fs::write(d.join("mcp.json"), r#"{"autre":1,"mcpServers":{"a":{"url":"https://a.fr"}}}"#).unwrap();
        for bad in [json!({ "name": "b", "url": "http://b.fr" }), json!({ "name": "b" }), json!({ "name": "b c", "url": "https://b.fr" }), json!({ "name": "b", "url": "https://b.fr", "headers": { "Authorization": "Bearer xyz" } }), json!({ "name": "b", "command": "node", "args": ["${PATH}"] })] { assert!(u.draft_server("c", &bad, 1).is_err(), "{bad}"); }
        let r = u.draft_server("c", &json!({ "name": "b", "url": "https://b.fr/mcp", "headers": { "Authorization": "Bearer ${VH_B_TOKEN}" } }), 1).unwrap();
        assert_eq!(r["missing"], json!(["VH_B_TOKEN"]));
        u.accept("server", "b", &hash(&u)).unwrap();
        let v: Value = serde_json::from_str(&fs::read_to_string(d.join("mcp.json")).unwrap()).unwrap();
        assert!(v["autre"] == 1 && v["mcpServers"]["a"]["url"] == "https://a.fr" && v["mcpServers"]["b"]["url"] == "https://b.fr/mcp");
        assert!(d.join("mcp.json.bak").exists() && u.drafts().is_empty());
        let _ = fs::remove_dir_all(&d);
    }
}
