//! Publication sur TikTok (API officielle « Content Posting »). Tout passe ici, côté Rust : le jeton ne va jamais dans la page web.
//! Règles : seul l'humain déclenche (commandes appelées par le bouton de l'interface, jamais par un outil MCP) ; rien n'est publié sans
//! les informations du créateur (privacy_level_options) et le consentement affichés à l'écran ; aucun service intermédiaire.
//! Les secrets (clé, secret de l'application TikTok de l'utilisateur, jetons) sont dans `.vaultimate/secrets/tiktok.json`, chiffrés par Windows pour cet utilisateur
//! (droits 0600 ailleurs) : le dossier de travail peut être synchronisé dans un nuage.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::PathBuf;

pub const API: &str = "https://open.tiktokapis.com";
const AUTH: &str = "https://www.tiktok.com/v2/auth/authorize/";
const SCOPES: &str = "user.info.basic,video.publish,video.list";
const MB: u64 = 1024 * 1024;

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Tokens { pub access: String, pub refresh: String, pub expires_at: u64, pub refresh_expires_at: u64, pub open_id: String, pub scope: String }
#[derive(Serialize, Deserialize, Clone, Default)]
pub struct Saved { #[serde(default)] pub client_key: String, #[serde(default)] pub client_secret: String, #[serde(default)] pub port: u16, #[serde(default)] pub tokens: Option<Tokens> }
#[derive(Serialize)]
pub struct Status { pub configured: bool, pub connected: bool, pub open_id: String, pub scope: String, pub expires_at: u64, pub redirect_uri: String }

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }
fn file(root: &str) -> PathBuf { std::path::Path::new(root).join(".vaultimate").join("secrets").join("tiktok.json") }
/// Ce qui est écrit : `sealed` contient le secret de l'application et les jetons. Un fichier d'avant (en clair) se lit encore.
#[derive(Serialize, Deserialize, Default)]
struct Disk { #[serde(default)] client_key: String, #[serde(default)] port: u16, #[serde(default)] sealed: String }
pub fn load(root: &str) -> Saved {
    let Ok(t) = std::fs::read_to_string(file(root)) else { return Saved::default() };
    let d: Disk = serde_json::from_str(&t).unwrap_or_default();
    if d.sealed.is_empty() {
        let old: Saved = serde_json::from_str(&t).unwrap_or_default();
        // Ancien fichier en clair : chiffré dès la première lecture.
        if !old.client_secret.is_empty() || old.tokens.is_some() { let _ = save(root, &old); }
        return old;
    }
    // Illisible ailleurs que sur l'ordinateur où le compte a été connecté : il faut alors le reconnecter.
    let (client_secret, tokens) = crate::models::open(&d.sealed).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
    Saved { client_key: d.client_key, client_secret, port: d.port, tokens }
}
pub fn save(root: &str, s: &Saved) -> Result<(), String> {
    let f = file(root); std::fs::create_dir_all(f.parent().unwrap()).map_err(|e| e.to_string())?;
    let secret = serde_json::to_string(&(&s.client_secret, &s.tokens)).map_err(|e| e.to_string())?;
    let d = Disk { client_key: s.client_key.clone(), port: s.port, sealed: crate::models::seal(&secret)? };
    let tmp = f.with_extension("tmp"); crate::write_private(&tmp, &serde_json::to_string_pretty(&d).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &f).map_err(|e| e.to_string())
}
pub fn redirect_uri(port: u16) -> String { format!("http://127.0.0.1:{port}/callback") }
pub fn status_of(s: &Saved) -> Status {
    let port = if s.port == 0 { 53682 } else { s.port };
    Status { configured: !s.client_key.is_empty() && !s.client_secret.is_empty(), connected: s.tokens.as_ref().map(|t| t.refresh_expires_at > now()).unwrap_or(false), open_id: s.tokens.as_ref().map(|t| t.open_id.clone()).unwrap_or_default(), scope: s.tokens.as_ref().map(|t| t.scope.clone()).unwrap_or_default(), expires_at: s.tokens.as_ref().map(|t| t.expires_at).unwrap_or(0), redirect_uri: redirect_uri(port) }
}

/* ---------- petits outils ---------- */
pub fn enc(s: &str) -> String { s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect() }
pub fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }
pub fn random_hex(n: usize) -> String { let mut b = vec![0u8; n]; getrandom::getrandom(&mut b).expect("générateur aléatoire du système indisponible"); hex(&b) }
/// TikTok attend le défi PKCE en hexadécimal du SHA-256 du vérificateur (et non en base64url).
pub fn challenge(verifier: &str) -> String { use sha2::{Digest, Sha256}; hex(&Sha256::digest(verifier.as_bytes())) }
pub fn auth_url(key: &str, redirect: &str, state: &str, ch: &str) -> String {
    format!("{AUTH}?client_key={}&scope={}&response_type=code&redirect_uri={}&state={}&code_challenge={}&code_challenge_method=S256", enc(key), enc(SCOPES), enc(redirect), enc(state), enc(ch))
}
pub fn query_param(q: &str, k: &str) -> Option<String> {
    for kv in q.split('&') { if let Some((a, b)) = kv.split_once('=') { if a == k { return Some(dec(b)); } } } None
}
fn dec(s: &str) -> String {
    let b = s.as_bytes(); let mut o = Vec::new(); let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() { if let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) { o.push(v); i += 3; continue; } }
        o.push(if b[i] == b'+' { b' ' } else { b[i] }); i += 1;
    }
    String::from_utf8_lossy(&o).to_string()
}
/// Découpage du fichier (règles de TikTok) : moins de 5 Mo en un morceau ; sinon morceaux de 10 Mo, le dernier prend le reste (jamais plus de 128 Mo).
pub fn plan_chunks(size: u64) -> Result<(u64, u64), String> {
    if size == 0 { return Err("Fichier vide.".into()); }
    if size < 5 * MB { return Ok((size, 1)); }
    let chunk = 10 * MB; let count = size / chunk;
    if count > 1000 || size - (count - 1) * chunk > 128 * MB { return Err("Vidéo trop lourde pour TikTok.".into()); }
    Ok((chunk, count))
}

/* ---------- HTTP ---------- */
fn agent() -> ureq::Agent { ureq::AgentBuilder::new().timeout_connect(std::time::Duration::from_secs(15)).timeout(std::time::Duration::from_secs(300)).build() }
/// Réponse JSON ; une erreur d'API (`error.code` ≠ « ok ») devient une erreur lisible, sans jamais afficher de jeton.
fn read(r: Result<ureq::Response, ureq::Error>) -> Result<Value, String> {
    let (status, text) = match r { Ok(r) => (r.status(), r.into_string().map_err(|e| e.to_string())?), Err(ureq::Error::Status(c, r)) => (c, r.into_string().unwrap_or_default()), Err(e) => return Err(format!("Réseau : {}", e.to_string().chars().take(200).collect::<String>())) };
    let v: Value = serde_json::from_str(&text).map_err(|_| format!("Réponse TikTok illisible (HTTP {status})."))?;
    let code = v["error"]["code"].as_str().unwrap_or("");
    if (!code.is_empty() && code != "ok") || status >= 400 {
        let msg = v["error"]["message"].as_str().or(v["error_description"].as_str()).unwrap_or("");
        let c = if code.is_empty() { v["error"].as_str().unwrap_or("erreur") } else { code };
        return Err(format!("TikTok : {c}{}{}", if msg.is_empty() { String::new() } else { format!(" — {msg}") }, hint(c)));
    }
    Ok(v)
}
fn hint(code: &str) -> &'static str {
    match code {
        "unaudited_client_can_only_post_to_private_accounts" => " (l'application TikTok n'est pas encore validée : seules des publications privées sont permises)",
        "privacy_level_option_mismatch" => " (ce choix de confidentialité n'est pas permis pour ce compte)",
        "access_token_invalid" | "invalid_grant" => " (reconnecte-toi à TikTok)",
        "spam_risk_too_many_posts" | "reached_active_user_cap" => " (limite atteinte : réessaie plus tard)",
        _ => "",
    }
}
fn post_json(base: &str, path: &str, token: &str, body: Option<Value>) -> Result<Value, String> {
    let r = agent().post(&format!("{base}{path}")).set("Authorization", &format!("Bearer {token}")).set("Content-Type", "application/json; charset=UTF-8");
    read(match body { Some(b) => r.send_string(&b.to_string()), None => r.call() })
}
fn token_call(base: &str, form: &[(&str, &str)]) -> Result<Tokens, String> {
    let body: String = form.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&");
    let v = read(agent().post(&format!("{base}/v2/oauth/token/")).set("Content-Type", "application/x-www-form-urlencoded").send_string(&body))?;
    let a = v["access_token"].as_str().ok_or("TikTok n'a pas renvoyé de jeton.")?;
    let t = now();
    Ok(Tokens { access: a.into(), refresh: v["refresh_token"].as_str().unwrap_or("").into(), expires_at: t + v["expires_in"].as_u64().unwrap_or(0), refresh_expires_at: t + v["refresh_expires_in"].as_u64().unwrap_or(0), open_id: v["open_id"].as_str().unwrap_or("").into(), scope: v["scope"].as_str().unwrap_or("").into() })
}
pub fn exchange_code(base: &str, s: &Saved, code: &str, verifier: &str, redirect: &str) -> Result<Tokens, String> {
    token_call(base, &[("client_key", &s.client_key), ("client_secret", &s.client_secret), ("code", code), ("grant_type", "authorization_code"), ("redirect_uri", redirect), ("code_verifier", verifier)])
}
/// Jeton d'accès valable : renouvelé s'il expire dans moins de 2 minutes.
pub fn valid_token(root: &str, base: &str) -> Result<String, String> {
    let mut s = load(root); let t = s.tokens.clone().ok_or("Pas connecté à TikTok : connecte le compte dans les réglages.")?;
    if t.expires_at > now() + 120 { return Ok(t.access); }
    if t.refresh_expires_at <= now() { return Err("La connexion à TikTok a expiré : reconnecte le compte.".into()); }
    let n = token_call(base, &[("client_key", &s.client_key), ("client_secret", &s.client_secret), ("grant_type", "refresh_token"), ("refresh_token", &t.refresh)])?;
    let a = n.access.clone(); s.tokens = Some(n); save(root, &s)?; Ok(a)
}
pub fn creator_info(base: &str, token: &str) -> Result<Value, String> { Ok(post_json(base, "/v2/post/publish/creator_info/query/", token, None)?["data"].clone()) }

#[derive(Deserialize, Clone)]
pub struct Post { pub path: String, pub title: String, pub privacy: String, #[serde(default)] pub disable_duet: bool, #[serde(default)] pub disable_comment: bool, #[serde(default)] pub disable_stitch: bool, #[serde(default)] pub cover_ms: u64, #[serde(default)] pub is_aigc: bool, #[serde(default)] pub brand_organic: bool, #[serde(default)] pub brand_content: bool }
/// Publication directe : annonce, puis envoi du fichier par morceaux. Rend l'identifiant de publication (à suivre avec `status`).
pub fn publish(base: &str, token: &str, file: &std::path::Path, p: &Post) -> Result<String, String> {
    let size = std::fs::metadata(file).map_err(|e| e.to_string())?.len();
    let (chunk, count) = plan_chunks(size)?;
    let mut info = json!({ "title": p.title, "privacy_level": p.privacy, "disable_duet": p.disable_duet, "disable_comment": p.disable_comment, "disable_stitch": p.disable_stitch, "video_cover_timestamp_ms": p.cover_ms, "is_aigc": p.is_aigc });
    if p.brand_organic { info["brand_organic_toggle"] = json!(true); } if p.brand_content { info["brand_content_toggle"] = json!(true); }
    let v = post_json(base, "/v2/post/publish/video/init/", token, Some(json!({ "post_info": info, "source_info": { "source": "FILE_UPLOAD", "video_size": size, "chunk_size": chunk, "total_chunk_count": count } })))?;
    let id = v["data"]["publish_id"].as_str().ok_or("TikTok n'a pas renvoyé d'identifiant de publication.")?.to_string();
    let url = v["data"]["upload_url"].as_str().ok_or("TikTok n'a pas renvoyé d'adresse d'envoi.")?.to_string();
    let mut f = std::fs::File::open(file).map_err(|e| e.to_string())?; let mut sent = 0u64;
    for i in 0..count {
        let len = if i + 1 == count { size - sent } else { chunk };
        let mut buf = vec![0u8; len as usize]; f.read_exact(&mut buf).map_err(|e| e.to_string())?;
        let r = agent().put(&url).set("Content-Type", "video/mp4").set("Content-Range", &format!("bytes {}-{}/{}", sent, sent + len - 1, size)).send_bytes(&buf);
        match r { Ok(r) if r.status() == 206 || r.status() == 201 || r.status() == 200 => {}, Ok(r) => return Err(format!("Envoi refusé (HTTP {}).", r.status())), Err(ureq::Error::Status(c, _)) => return Err(format!("Envoi refusé (HTTP {c}).")), Err(e) => return Err(format!("Réseau : {}", e.to_string().chars().take(200).collect::<String>())) }
        sent += len;
    }
    Ok(id)
}
pub fn status(base: &str, token: &str, publish_id: &str) -> Result<Value, String> { Ok(post_json(base, "/v2/post/publish/status/fetch/", token, Some(json!({ "publish_id": publish_id })))?["data"].clone()) }
/// Chiffres des vidéos publiées (vues, j'aime, commentaires, partages) : lecture seule.
pub fn metrics(base: &str, token: &str, ids: &[String]) -> Result<Value, String> {
    if ids.is_empty() || ids.len() > 20 { return Err("Entre 1 et 20 vidéos à la fois.".into()); }
    Ok(post_json(base, "/v2/video/query/?fields=id,view_count,like_count,comment_count,share_count", token, Some(json!({ "filters": { "video_ids": ids } })))?["data"].clone())
}

/// Connexion : navigateur, retour sur 127.0.0.1, échange du code. Rend après au plus 3 minutes.
pub fn login(root: &str, base: &str) -> Result<Status, String> {
    let mut s = load(root); if s.client_key.is_empty() || s.client_secret.is_empty() { return Err("Renseigne d'abord la clé et le secret de ton application TikTok.".into()); }
    let port = if s.port == 0 { 53682 } else { s.port }; let redirect = redirect_uri(port);
    let server = tiny_http::Server::http(format!("127.0.0.1:{port}")).map_err(|e| format!("Port {port} occupé : {e}"))?;
    let (state, verifier) = (random_hex(16), random_hex(32));
    open_browser(&auth_url(&s.client_key, &redirect, &state, &challenge(&verifier)))?;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(180);
    loop {
        let left = deadline.saturating_duration_since(std::time::Instant::now()); if left.is_zero() { return Err("Connexion non terminée dans les 3 minutes.".into()); }
        let Some(req) = server.recv_timeout(left.min(std::time::Duration::from_secs(5))).map_err(|e| e.to_string())? else { continue };
        let url = req.url().to_string(); let q = url.split_once('?').map(|x| x.1).unwrap_or("");
        if !url.starts_with("/callback") { let _ = req.respond(tiny_http::Response::from_string("").with_status_code(404)); continue; }
        let page = |t: &str| tiny_http::Response::from_string(format!("<!doctype html><meta charset=utf-8><title>Vaultimate</title><p style='font:16px sans-serif;margin:3em'>{t}</p>")).with_header("Content-Type: text/html; charset=utf-8".parse::<tiny_http::Header>().unwrap());
        if query_param(q, "state").as_deref() != Some(&state) { let _ = req.respond(page("Réponse inattendue : ignorée.")); continue; }
        if let Some(e) = query_param(q, "error") { let _ = req.respond(page("Connexion refusée. Tu peux fermer cette page.")); return Err(format!("TikTok a refusé la connexion : {e}")); }
        let Some(code) = query_param(q, "code") else { let _ = req.respond(page("Code manquant.")); continue };
        let t = exchange_code(base, &s, &code, &verifier, &redirect);
        let _ = req.respond(page(if t.is_ok() { "Compte TikTok connecté. Tu peux fermer cette page." } else { "Échec de la connexion. Voir Vaultimate." }));
        s.tokens = Some(t?); save(root, &s)?; return Ok(status_of(&s));
    }
}
fn open_browser(url: &str) -> Result<(), String> {
    let (bin, args): (&str, Vec<&str>) = if cfg!(target_os = "macos") { ("open", vec![url]) } else if cfg!(target_os = "windows") { ("rundll32", vec!["url.dll,FileProtocolHandler", url]) } else { ("xdg-open", vec![url]) };
    std::process::Command::new(bin).args(args).spawn().map(|_| ()).map_err(|_| format!("Impossible d'ouvrir le navigateur : ouvre ce lien toi-même : {url}"))
}

/* ---------- commandes Tauri (appelées par l'interface seulement) ---------- */
#[tauri::command(async)]
pub fn tiktok_status(root: String) -> Status { status_of(&load(&root)) }
#[tauri::command]
pub fn tiktok_configure(root: String, client_key: String, client_secret: String, port: u16) -> Result<Status, String> {
    let mut s = load(&root);
    let (k, sec) = (client_key.trim().to_string(), client_secret.trim().to_string());
    if k.len() > 200 || sec.len() > 200 || k.chars().chain(sec.chars()).any(|c| c.is_control()) { return Err("Clé ou secret invalide.".into()); }
    if !k.is_empty() { if k != s.client_key { s.tokens = None; } s.client_key = k; } if !sec.is_empty() { s.client_secret = sec; }
    if port != 0 { if port < 1024 { return Err("Port invalide (1024 à 65535).".into()); } s.port = port; }
    save(&root, &s)?; Ok(status_of(&s))
}
#[tauri::command(async)]
pub fn tiktok_login(root: String) -> Result<Status, String> { login(&root, API) }
#[tauri::command]
pub fn tiktok_logout(root: String) -> Result<Status, String> { let mut s = load(&root); s.tokens = None; save(&root, &s)?; Ok(status_of(&s)) }
#[tauri::command(async)]
pub fn tiktok_creator(root: String) -> Result<Value, String> { creator_info(API, &valid_token(&root, API)?) }
#[tauri::command(async)]
pub fn tiktok_publish(root: String, post: Post, media_root: Option<String>) -> Result<String, String> {
    // Le compte TikTok reste rangé avec l'espace (`root`) ; la vidéo, elle, est dans le dossier unique du Studio (`media_root`).
    let f = crate::studio::safe_join(media_root.as_deref().filter(|m| !m.is_empty()).unwrap_or(&root), &post.path)?;
    if !matches!(f.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).as_deref(), Some("mp4") | Some("mov") | Some("webm")) { return Err("Seules des vidéos mp4, mov ou webm sont publiées.".into()); }
    if post.title.chars().count() > 2200 { return Err("Légende trop longue (2200 caractères au plus).".into()); }
    publish(API, &valid_token(&root, API)?, &f, &post)
}
#[tauri::command(async)]
pub fn tiktok_publish_status(root: String, publish_id: String) -> Result<Value, String> { status(API, &valid_token(&root, API)?, &publish_id) }
#[tauri::command(async)]
pub fn tiktok_metrics(root: String, ids: Vec<String>) -> Result<Value, String> { metrics(API, &valid_token(&root, API)?, &ids) }

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    type Log = Arc<Mutex<Vec<(String, String, Vec<(String, String)>, Vec<u8>)>>>;
    /// Faux serveur TikTok : `routes` = (méthode, début de chemin, code HTTP, corps JSON). Garde chaque requête reçue.
    fn mock(routes: Vec<(&'static str, &'static str, u16, String)>) -> (String, Log) {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap(); let base = format!("http://{}", server.server_addr().to_ip().unwrap());
        let log: Log = Arc::new(Mutex::new(vec![])); let l2 = log.clone();
        std::thread::spawn(move || { for mut r in server.incoming_requests() {
            let mut body = vec![]; let _ = r.as_reader().read_to_end(&mut body);
            let heads = r.headers().iter().map(|h| (h.field.to_string().to_lowercase(), h.value.to_string())).collect();
            let (m, u) = (r.method().to_string(), r.url().to_string()); l2.lock().unwrap().push((m.clone(), u.clone(), heads, body));
            let hit = routes.iter().find(|(rm, rp, _, _)| *rm == m && u.starts_with(rp));
            let (code, text) = hit.map(|(_, _, c, t)| (*c, t.clone())).unwrap_or((404, "{}".into()));
            let _ = r.respond(tiny_http::Response::from_string(text).with_status_code(code));
        } });
        (base, log)
    }
    fn tmp(n: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("vh-tt-{n}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
    fn head(h: &[(String, String)], k: &str) -> String { h.iter().find(|x| x.0 == k).map(|x| x.1.clone()).unwrap_or_default() }

    #[test]
    fn decoupage_et_outils() {
        assert_eq!(plan_chunks(4 * MB).unwrap(), (4 * MB, 1)); assert_eq!(plan_chunks(12 * MB).unwrap(), (10 * MB, 1)); assert_eq!(plan_chunks(25 * MB).unwrap(), (10 * MB, 2));
        assert!(plan_chunks(0).is_err()); assert!(plan_chunks(20_000 * MB).is_err());
        assert_eq!(challenge("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(enc("a b&c/é"), "a%20b%26c%2F%C3%A9"); assert_eq!(query_param("code=a%2Fb+c&state=x", "code").unwrap(), "a/b c"); assert!(query_param("a=1", "b").is_none()); assert_eq!(dec("%"), "%"); assert_eq!(dec("%4"), "%4");
        let u = auth_url("k", "http://127.0.0.1:53682/callback", "st", "ch"); assert!(u.contains("client_key=k") && u.contains("code_challenge=ch") && u.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A53682%2Fcallback") && u.contains("video.publish"));
    }
    #[test]
    fn secrets_en_local_et_jamais_dans_l_etat() {
        let d = tmp("sec"); let root = d.to_str().unwrap();
        let mut s = Saved { client_key: "KEY".into(), client_secret: "SECRET".into(), port: 0, tokens: None }; save(root, &s).unwrap();
        #[cfg(unix)] { use std::os::unix::fs::PermissionsExt; assert_eq!(std::fs::metadata(file(root)).unwrap().permissions().mode() & 0o777, 0o600); }
        let st = status_of(&load(root)); assert!(st.configured && !st.connected && st.redirect_uri == "http://127.0.0.1:53682/callback");
        assert!(!serde_json::to_string(&st).unwrap().contains("SECRET"));
        #[cfg(windows)] assert!(!std::fs::read_to_string(file(root)).unwrap().contains("SECRET"), "rien en clair sur le disque");
        // Un fichier d'une version précédente, en clair, se lit et se chiffre tout seul.
        std::fs::write(file(root), r#"{"client_key":"KEY","client_secret":"SECRET","port":0,"tokens":null}"#).unwrap();
        assert_eq!(load(root).client_secret, "SECRET");
        #[cfg(windows)] assert!(!std::fs::read_to_string(file(root)).unwrap().contains("SECRET"));
        assert_eq!(load(root).client_secret, "SECRET");
        s.tokens = Some(Tokens { access: "A".into(), refresh: "R".into(), expires_at: now() + 1000, refresh_expires_at: now() + 5000, open_id: "oid".into(), scope: "video.publish".into() }); save(root, &s).unwrap();
        let st = status_of(&load(root)); assert!(st.connected && st.open_id == "oid"); assert!(!serde_json::to_string(&st).unwrap().contains("\"A\""));
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn echange_et_renouvellement_du_jeton() {
        let tok = r#"{"access_token":"NEW","expires_in":86400,"open_id":"oid","refresh_expires_in":31536000,"refresh_token":"NEWR","scope":"video.publish","token_type":"Bearer"}"#.to_string();
        let (base, log) = mock(vec![("POST", "/v2/oauth/token/", 200, tok)]);
        let s = Saved { client_key: "K".into(), client_secret: "S".into(), port: 0, tokens: None };
        let t = exchange_code(&base, &s, "co de", "VER", "http://127.0.0.1:53682/callback").unwrap(); assert_eq!(t.access, "NEW");
        let body = String::from_utf8(log.lock().unwrap()[0].3.clone()).unwrap();
        for p in ["client_key=K", "client_secret=S", "code=co%20de", "grant_type=authorization_code", "code_verifier=VER", "redirect_uri=http%3A%2F%2F127.0.0.1%3A53682%2Fcallback"] { assert!(body.contains(p), "{p} dans {body}"); }
        // jeton expiré : renouvelé et réécrit ; jeton valable : aucun appel
        let d = tmp("ren"); let root = d.to_str().unwrap();
        let mut s2 = s.clone(); s2.tokens = Some(Tokens { access: "OLD".into(), refresh: "R0".into(), expires_at: now() + 10, refresh_expires_at: now() + 9999, open_id: "oid".into(), scope: String::new() }); save(root, &s2).unwrap();
        assert_eq!(valid_token(root, &base).unwrap(), "NEW"); assert!(String::from_utf8(log.lock().unwrap()[1].3.clone()).unwrap().contains("grant_type=refresh_token&refresh_token=R0"));
        assert_eq!(load(root).tokens.unwrap().refresh, "NEWR"); let n = log.lock().unwrap().len(); assert_eq!(valid_token(root, &base).unwrap(), "NEW"); assert_eq!(log.lock().unwrap().len(), n, "pas de rappel inutile");
        let mut s3 = s.clone(); s3.tokens = Some(Tokens { refresh_expires_at: 1, ..Default::default() }); save(root, &s3).unwrap(); assert!(valid_token(root, &base).unwrap_err().contains("expiré"));
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn publication_en_un_morceau_et_suivi() {
        let d = tmp("pub"); let f = d.join("v.mp4"); std::fs::write(&f, vec![7u8; 100]).unwrap();
        let (base, log) = mock(vec![]); // les routes ont besoin de l'adresse : second serveur, voir ci-dessous
        drop(log);
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap(); let b = format!("http://{}", server.server_addr().to_ip().unwrap()); let _ = base;
        let seen: Log = Arc::new(Mutex::new(vec![])); let s2 = seen.clone(); let b2 = b.clone();
        std::thread::spawn(move || { for mut r in server.incoming_requests() {
            let mut body = vec![]; let _ = r.as_reader().read_to_end(&mut body);
            let heads = r.headers().iter().map(|h| (h.field.to_string().to_lowercase(), h.value.to_string())).collect(); let (m, u) = (r.method().to_string(), r.url().to_string()); s2.lock().unwrap().push((m.clone(), u.clone(), heads, body));
            let (code, text) = if u.starts_with("/v2/post/publish/video/init/") { (200, format!(r#"{{"data":{{"publish_id":"v_pub_1","upload_url":"{b2}/upload/abc?x=1"}},"error":{{"code":"ok","message":"","log_id":"l"}}}}"#)) }
                else if u.starts_with("/upload/abc?x=1") { (201, "{}".into()) } else if u.starts_with("/v2/post/publish/status/fetch/") { (200, r#"{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[123]},"error":{"code":"ok"}}"#.into()) }
                else if u.starts_with("/v2/post/publish/creator_info/query/") { (200, r#"{"data":{"privacy_level_options":["SELF_ONLY"],"max_video_post_duration_sec":300},"error":{"code":"ok"}}"#.into()) }
                else if u.starts_with("/v2/video/query/") { (200, r#"{"data":{"videos":[{"id":"123","view_count":10}]},"error":{"code":"ok"}}"#.into()) } else { (404, "{}".into()) };
            let _ = r.respond(tiny_http::Response::from_string(text).with_status_code(code));
        } });
        let p = Post { path: "v.mp4".into(), title: "Salut #fyp".into(), privacy: "SELF_ONLY".into(), disable_duet: false, disable_comment: true, disable_stitch: false, cover_ms: 1000, is_aigc: true, brand_organic: false, brand_content: false };
        assert_eq!(creator_info(&b, "TOK").unwrap()["privacy_level_options"][0], "SELF_ONLY");
        assert_eq!(publish(&b, "TOK", &f, &p).unwrap(), "v_pub_1");
        assert_eq!(status(&b, "TOK", "v_pub_1").unwrap()["status"], "PUBLISH_COMPLETE");
        assert_eq!(metrics(&b, "TOK", &["123".into()]).unwrap()["videos"][0]["view_count"], 10); assert!(metrics(&b, "TOK", &[]).is_err());
        let l = seen.lock().unwrap();
        let init = l.iter().find(|x| x.1.starts_with("/v2/post/publish/video/init/")).unwrap(); assert_eq!(head(&init.2, "authorization"), "Bearer TOK");
        let body: Value = serde_json::from_slice(&init.3).unwrap(); assert_eq!(body["source_info"]["video_size"], 100); assert_eq!(body["source_info"]["total_chunk_count"], 1); assert_eq!(body["post_info"]["privacy_level"], "SELF_ONLY"); assert_eq!(body["post_info"]["is_aigc"], true); assert_eq!(body["post_info"]["disable_comment"], true);
        let up = l.iter().find(|x| x.0 == "PUT").unwrap(); assert_eq!(head(&up.2, "content-range"), "bytes 0-99/100"); assert_eq!(up.3.len(), 100);
        std::fs::remove_dir_all(d).ok();
    }
    #[test]
    fn erreurs_lisibles_sans_jeton() {
        let (base, _l) = mock(vec![("POST", "/v2/post/publish/video/init/", 403, r#"{"error":{"code":"unaudited_client_can_only_post_to_private_accounts","message":"x","log_id":"l"}}"#.into())]);
        let d = tmp("err"); let f = d.join("v.mp4"); std::fs::write(&f, [1u8; 10]).unwrap();
        let p = Post { path: "v.mp4".into(), title: "t".into(), privacy: "PUBLIC_TO_EVERYONE".into(), disable_duet: false, disable_comment: false, disable_stitch: false, cover_ms: 0, is_aigc: false, brand_organic: false, brand_content: false };
        let e = publish(&base, "SECRETTOKEN", &f, &p).unwrap_err(); assert!(e.contains("pas encore validée") && !e.contains("SECRETTOKEN"), "{e}");
        let e2 = creator_info(&base, "T").unwrap_err(); assert!(e2.contains("TikTok") || e2.contains("illisible"), "{e2}");
        std::fs::remove_dir_all(d).ok();
    }
}
