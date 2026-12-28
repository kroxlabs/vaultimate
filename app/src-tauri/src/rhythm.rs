//! Rythme d'un son : tempo, temps réellement suivis, attaques fortes et parties. Pur : des échantillons, pas de fichier ni de programme.
//! Méthodes reprises de la littérature et de librosa (licence ISC), réécrites ici sans dépendance :
//! flux spectral sur des bandes mel, tempo par autocorrélation avec une préférence douce, suivi des temps par programmation dynamique (Ellis, 2007),
//! parties par nouveauté sur la diagonale d'une matrice de ressemblance (Foote, 2000).
use serde::Serialize;

pub const SR: usize = 22_050;
const WIN: usize = 1024;
const HOP: usize = 256; // ≈ 11,6 ms
const BANDS: usize = 40;
const STEP: f64 = HOP as f64 / SR as f64;
/// La courbe monte quand le coup entre dans la fenêtre : décalage mesuré entre ce pas et le vrai début du son.
const LEAD: f64 = 0.75 * WIN as f64 / SR as f64;

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Hit { pub t: f64, /** 0 à 1, par rapport au coup le plus fort */ pub force: f64 }
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Part { pub from: f64, pub to: f64, /** 0 à 1 : force sonore, par rapport à la partie la plus forte */ pub energy: f64 }

#[derive(Serialize, Debug, PartialEq)]
pub struct Rhythm {
    pub bpm: f64,
    /// 0 à 1 : netteté de la pulsation (en dessous de 0,3 le rythme est flou ou absent)
    pub confidence: f64,
    pub first_beat: f64,
    pub beats: Vec<f64>,
    pub duration: f64,
    pub hits: Vec<Hit>,
    pub parts: Vec<Part>,
}

/// Transformée de Fourier rapide, sur place (taille : puissance de deux).
fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len(); let mut j = 0;
    for i in 1..n { let mut bit = n >> 1; while j & bit != 0 { j ^= bit; bit >>= 1; } j |= bit; if i < j { re.swap(i, j); im.swap(i, j); } }
    let mut len = 2;
    while len <= n {
        let ang = -2.0 * std::f64::consts::PI / len as f64; let (wr, wi) = (ang.cos(), ang.sin());
        for s in (0..n).step_by(len) {
            let (mut cr, mut ci) = (1.0, 0.0);
            for k in 0..len / 2 {
                let (a, b) = (s + k, s + k + len / 2);
                let (tr, ti) = (re[b] * cr - im[b] * ci, re[b] * ci + im[b] * cr);
                re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
                let next = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = next;
            }
        }
        len <<= 1;
    }
}

/// Énergie par bande mel (décibels, 80 dB sous le maximum au plus) à chaque pas.
fn mel_db(x: &[f32]) -> Vec<[f64; BANDS]> {
    if x.len() < WIN { return Vec::new(); }
    let mel = |f: f64| 2595.0 * (1.0 + f / 700.0).log10(); let hz = |m: f64| 700.0 * (10f64.powf(m / 2595.0) - 1.0);
    let (lo, hi) = (mel(30.0), mel(10_000.0));
    let edge: Vec<f64> = (0..BANDS + 2).map(|i| hz(lo + (hi - lo) * i as f64 / (BANDS + 1) as f64) * WIN as f64 / SR as f64).collect();
    // Poids triangulaires ; une bande plus étroite qu'une raie prend la raie la plus proche.
    let filters: Vec<Vec<(usize, f64)>> = (0..BANDS).map(|b| {
        let (l, c, r) = (edge[b], edge[b + 1], edge[b + 2]);
        let w: Vec<(usize, f64)> = (l.floor() as usize..=(r.ceil() as usize).min(WIN / 2)).filter_map(|k| { let f = k as f64; let v = if f <= c { (f - l) / (c - l) } else { (r - f) / (r - c) }; (v > 0.0).then_some((k, v)) }).collect();
        if w.is_empty() { vec![(c.round() as usize, 1.0)] } else { w }
    }).collect();
    let hann: Vec<f64> = (0..WIN).map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / WIN as f64).cos()).collect();
    let n = (x.len() - WIN) / HOP + 1;
    let mut out: Vec<[f64; BANDS]> = Vec::with_capacity(n); let mut top = 1e-10f64;
    let (mut re, mut im) = (vec![0.0; WIN], vec![0.0; WIN]);
    for i in 0..n {
        for k in 0..WIN { re[k] = x[i * HOP + k] as f64 * hann[k]; im[k] = 0.0; }
        fft(&mut re, &mut im);
        let mut row = [0.0; BANDS];
        for (b, f) in filters.iter().enumerate() { row[b] = f.iter().map(|&(k, w)| w * (re[k] * re[k] + im[k] * im[k])).sum::<f64>(); top = top.max(row[b]); }
        out.push(row);
    }
    let floor = 10.0 * top.log10() - 80.0;
    for row in out.iter_mut() { for v in row.iter_mut() { *v = (10.0 * v.max(1e-10).log10()).max(floor); } }
    out
}

/// Force d'attaque à chaque pas : hausse moyenne des bandes.
fn onset(m: &[[f64; BANDS]]) -> Vec<f64> {
    let mut o = vec![0.0; m.len()];
    for i in 1..m.len() { o[i] = (0..BANDS).map(|b| (m[i][b] - m[i - 1][b]).max(0.0)).sum::<f64>() / BANDS as f64; }
    o
}
fn mean(v: &[f64]) -> f64 { v.iter().sum::<f64>() / v.len().max(1) as f64 }
fn r3(x: f64) -> f64 { (x * 1000.0).round() / 1000.0 }
fn r2(x: f64) -> f64 { (x * 100.0).round() / 100.0 }

/// Période d'un temps (en pas) et netteté.
fn period(o: &[f64]) -> Option<(f64, f64)> {
    // moyenne glissante retirée : seules les attaques qui dépassent le niveau local comptent
    let k = 43; let c: Vec<f64> = (0..o.len()).map(|i| { let (a, b) = (i.saturating_sub(k), (i + k).min(o.len() - 1)); (o[i] - mean(&o[a..=b])).max(0.0) }).collect();
    let lag = |bpm: f64| 60.0 / bpm / STEP; let (lo, hi) = (lag(200.0).floor() as usize, lag(50.0).ceil() as usize);
    if c.len() < hi * 3 { return None; }
    let ac = |l: usize| (0..c.len() - l).map(|i| c[i] * c[i + l]).sum::<f64>() / (c.len() - l) as f64;
    let raw: Vec<f64> = (lo - 1..=2 * hi + 1).map(|l| if l < c.len() / 2 { ac(l) } else { 0.0 }).collect(); let at = |l: usize| raw.get(l + 1 - lo).copied().unwrap_or(0.0);
    let score = |l: usize| { let bpm = 60.0 / (l as f64 * STEP); let prior = (-0.5 * (bpm / 120.0).log2().powi(2) / 0.7f64.powi(2)).exp(); (at(l) + 0.5 * at(2 * l).max(at(2 * l + 1)).max(at(2 * l - 1))) * prior };
    let best = (lo..=hi).max_by(|a, b| score(*a).total_cmp(&score(*b)))?;
    let avg = mean(&raw[1..=hi - lo + 1]); if at(best) <= 0.0 || avg <= 0.0 { return None; }
    let (am, a0, ap) = (at(best - 1), at(best), at(best + 1)); let d = am - 2.0 * a0 + ap;
    let frac = if d.abs() > 1e-12 { (0.5 * (am - ap) / d).clamp(-1.0, 1.0) } else { 0.0 };
    Some((best as f64 + frac, (1.0 - avg / at(best)).clamp(0.0, 1.0)))
}

/// Suivi des temps : le chemin qui passe par les attaques en gardant un pas régulier. Il suit donc un tempo qui bouge un peu.
fn track(o: &[f64], p: f64) -> Vec<usize> {
    const TIGHT: f64 = 100.0;
    let sd = { let m = mean(o); (o.iter().map(|v| (v - m).powi(2)).sum::<f64>() / o.len() as f64).sqrt() }; if sd <= 0.0 { return Vec::new(); }
    let half = p.round() as isize; let g: Vec<f64> = (-half..=half).map(|i| (-0.5 * (i as f64 * 32.0 / p).powi(2)).exp()).collect();
    let local: Vec<f64> = (0..o.len() as isize).map(|i| (-half..=half).filter_map(|j| o.get(usize::try_from(i + j).ok()?).map(|v| v / sd * g[(j + half) as usize])).sum()).collect();
    let (far, near) = ((2.0 * p).round() as usize, (p / 2.0).round().max(1.0) as usize);
    let cost: Vec<f64> = (near..=far).map(|d| -TIGHT * (d as f64 / p).ln().powi(2)).collect();
    let top = local.iter().cloned().fold(0.0, f64::max); let mut sum = vec![0.0; o.len()]; let mut back = vec![usize::MAX; o.len()]; let mut started = false;
    for i in 0..o.len() {
        let mut best = (f64::MIN, usize::MAX);
        for d in near..=far.min(i) { let v = sum[i - d] + cost[d - near]; if v > best.0 { best = (v, i - d); } }
        // un passé qui coûte plus qu'il ne rapporte : la suite des temps commence ici
        if best.0 < 0.0 { best = (0.0, usize::MAX); }
        sum[i] = local[i] + best.0;
        if !started && local[i] < 0.01 * top { continue; } started = true; if best.1 != usize::MAX { back[i] = best.1; }
    }
    // départ : le dernier sommet encore solide
    let peaks: Vec<usize> = (1..o.len() - 1).filter(|&i| sum[i] > sum[i - 1] && sum[i] >= sum[i + 1]).collect();
    let mut s: Vec<f64> = peaks.iter().map(|&i| sum[i]).collect(); if s.is_empty() { return Vec::new(); } s.sort_by(f64::total_cmp); let mid = s[s.len() / 2];
    let Some(mut i) = peaks.iter().rev().copied().find(|&i| sum[i] * 2.0 > mid) else { return Vec::new() };
    let mut beats = vec![i]; while back[i] != usize::MAX { i = back[i]; beats.push(i); } beats.reverse();
    // les temps posés dans le silence du début ou de la fin ne comptent pas
    let rms = (beats.iter().map(|&b| local[b].powi(2)).sum::<f64>() / beats.len() as f64).sqrt() * 0.5;
    let (Some(a), Some(z)) = (beats.iter().position(|&b| local[b] > rms), beats.iter().rposition(|&b| local[b] > rms)) else { return Vec::new() };
    beats[a..=z].to_vec()
}

/// Une suite régulière peut se poser à contretemps, sur les charlestons. Les graves (grosse caisse, basse) disent où est le vrai temps.
fn on_the_kick(steps: Vec<usize>, m: &[[f64; BANDS]], o: &[f64], p: f64) -> Vec<usize> {
    let low = |i: usize| -> f64 { (i.saturating_sub(2).max(1)..=(i + 2).min(m.len() - 1)).map(|j| (0..4).map(|b| (m[j][b] - m[j - 1][b]).max(0.0)).sum::<f64>()).fold(0.0, f64::max) };
    let half = (p / 2.0).round() as usize;
    let between: Vec<usize> = steps.first().filter(|&&f| f + 2 >= half).map(|&f| f.saturating_sub(half)).into_iter().chain(steps.windows(2).map(|w| (w[0] + w[1]) / 2)).collect();
    let share = |v: &[usize]| v.iter().map(|&i| low(i)).sum::<f64>() / v.len().max(1) as f64;
    if share(&between) < 1.5 * share(&steps) { return steps; }
    // calé sur l'attaque la plus proche
    let mut out: Vec<usize> = between.into_iter().map(|i| (i.saturating_sub(4)..=(i + 4).min(o.len() - 1)).max_by(|a, b| o[*a].total_cmp(&o[*b])).unwrap_or(i)).collect();
    if let Some(&l) = steps.last() { if l + half < o.len() { out.push(l + half); } }
    out.dedup(); out
}

/// Attaques nettes, au plus une toutes les 0,1 s. La force compte surtout les graves : c'est la grosse caisse ou l'impact qu'on ressent, pas la charleston.
fn hits(m: &[[f64; BANDS]], o: &[f64], duration: f64) -> Vec<Hit> {
    let top = o.iter().cloned().fold(0.0, f64::max); if top <= 0.0 { return Vec::new(); }
    let gap = (0.1 / STEP) as usize; let mut out: Vec<(usize, f64)> = Vec::new();
    for i in 1..o.len().saturating_sub(1) {
        let (a, b) = (i.saturating_sub(3), (i + 3).min(o.len() - 1)); let (c, d) = (i.saturating_sub(17), (i + 17).min(o.len() - 1));
        if o[i] < o[a..=b].iter().cloned().fold(0.0, f64::max) || o[i] < mean(&o[c..=d]) + 0.07 * top { continue; }
        match out.last_mut() { Some(l) if i - l.0 < gap => { if o[i] > l.1 { *l = (i, o[i]); } } _ => out.push((i, o[i])) }
    }
    let felt: Vec<f64> = out.iter().map(|&(i, v)| { let low = (i.saturating_sub(2).max(1)..=(i + 2).min(m.len() - 1)).map(|j| (0..6).map(|b| (m[j][b] - m[j - 1][b]).max(0.0)).sum::<f64>() / 6.0).fold(0.0, f64::max); v + 2.0 * low }).collect();
    let most = felt.iter().cloned().fold(1e-9, f64::max);
    out.into_iter().zip(felt).map(|((i, _), f)| Hit { t: r3((i as f64 * STEP + LEAD).min(duration)), force: r2(f / most) }).collect()
}

/// Parties : là où le timbre et la force changent durablement (4 s au moins par partie).
fn parts(m: &[[f64; BANDS]], x: &[f32], duration: f64) -> Vec<Part> {
    let block = (0.5 / STEP).round() as usize; let n = m.len() / block; let sec = block as f64 * STEP;
    let force = |a: f64, b: f64| { let s = &x[(a * SR as f64) as usize..((b * SR as f64) as usize).min(x.len())]; (s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len().max(1) as f64).sqrt() };
    let mut cuts: Vec<usize> = Vec::new(); const K: usize = 8;
    if n >= 2 * K {
        let mut f: Vec<Vec<f64>> = (0..n).map(|i| (0..BANDS).map(|b| mean(&m[i * block..(i + 1) * block].iter().map(|r| r[b]).collect::<Vec<_>>())).collect()).collect();
        for b in 0..BANDS { let c: Vec<f64> = f.iter().map(|r| r[b]).collect(); let a = mean(&c); for r in f.iter_mut() { r[b] -= a; } }
        // distance moyenne d'un côté à l'autre, moins la distance à l'intérieur de chaque côté
        let dist = |a: usize, b: usize| (f[a].iter().zip(&f[b]).map(|(p, q)| (p - q).powi(2)).sum::<f64>() / BANDS as f64).sqrt();
        let nov: Vec<f64> = (0..n).map(|i| { if i < 4 || i + 4 > n { return 0.0; } let k = K.min(i).min(n - i); let (mut across, mut within, mut c) = (0.0, 0.0, 0.0); for p in 0..k { for q in 0..k { across += dist(i - 1 - p, i + q); within += 0.5 * (dist(i - 1 - p, i - 1 - q) + dist(i + p, i + q)); c += 1.0; } } (across - within) / c }).collect();
        let mut order: Vec<usize> = (1..n - 1).filter(|&i| nov[i] > 3.0 && nov[i] >= nov[i - 1] && nov[i] >= nov[i + 1]).collect(); order.sort_by(|a, b| nov[*b].total_cmp(&nov[*a]));
        for i in order { if cuts.len() < 15 && i >= K && n - i >= K.min(6) && cuts.iter().all(|c| c.abs_diff(i) >= K) { cuts.push(i); } }
        cuts.sort_unstable();
    }
    let edges: Vec<f64> = std::iter::once(0.0).chain(cuts.iter().map(|&c| c as f64 * sec)).chain(std::iter::once(duration)).collect();
    let raw: Vec<(f64, f64, f64)> = edges.windows(2).map(|w| (w[0], w[1], force(w[0], w[1]))).collect(); let top = raw.iter().map(|r| r.2).fold(1e-9, f64::max);
    raw.into_iter().map(|(a, b, e)| Part { from: r2(a), to: r2(b), energy: r2(e / top) }).collect()
}

/// `x` : mono à [`SR`]. Rien si le son est trop court (6 s) ou sans pulsation.
pub fn rhythm_of(x: &[f32]) -> Option<Rhythm> {
    let duration = x.len() as f64 / SR as f64; if duration < 6.0 || x.iter().all(|v| v.abs() < 1e-4) { return None; }
    let m = mel_db(x); let o = onset(&m); let (p, confidence) = period(&o)?;
    let steps = on_the_kick(track(&o, p), &m, &o, p); if steps.len() < 4 { return None; }
    let beats: Vec<f64> = steps.iter().map(|&i| r3(i as f64 * STEP + LEAD)).filter(|t| *t <= duration).collect();
    // tempo relu sur les temps suivis : pente de la droite qui passe au mieux par eux
    let n = beats.len() as f64; let (mi, mt) = ((n - 1.0) / 2.0, mean(&beats)); let (num, den) = beats.iter().enumerate().fold((0.0, 0.0), |(a, b), (i, t)| (a + (i as f64 - mi) * (t - mt), b + (i as f64 - mi).powi(2)));
    let bpm = 60.0 * den / num;
    Some(Rhythm { bpm: (bpm * 10.0).round() / 10.0, confidence: r2(confidence), first_beat: beats[0], hits: hits(&m, &o, duration), parts: parts(&m, x, duration), beats, duration: r2(duration) })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn add(x: &mut [f32], t: f64, freq: f64, len: f64, gain: f32) { let s = (t * SR as f64) as usize; let n = (len * SR as f64) as usize; for k in 0..n { if let Some(v) = x.get_mut(s + k) { *v += gain * (-(k as f32) * 5.0 / n as f32).exp() * (2.0 * std::f64::consts::PI * freq * k as f64 / SR as f64).sin() as f32; } } }

    #[test]
    fn le_temps_suit_la_grosse_caisse_pas_la_charleston() {
        // 120 BPM : grosse caisse sur le temps, charleston plus claire entre deux
        let mut x = vec![0.0; SR * 16]; for i in 0..32 { add(&mut x, i as f64 * 0.5, 55.0, 0.18, 0.8); add(&mut x, i as f64 * 0.5 + 0.25, 7000.0, 0.05, 0.5); }
        let r = rhythm_of(&x).unwrap(); assert!((r.bpm - 120.0).abs() < 0.3, "{}", r.bpm);
        let on = |h: &Hit| (h.t * 2.0 - (h.t * 2.0).round()).abs() < 0.1; let force = |k: bool| { let v: Vec<f64> = r.hits.iter().filter(|h| on(h) == k).map(|h| h.force).collect(); mean(&v) }; assert!(force(true) > 1.5 * force(false), "{} {}", force(true), force(false));
        let off = r.beats.iter().map(|b| (b * 2.0 - (b * 2.0).round()).abs() / 2.0).fold(0.0, f64::max); assert!(off < 0.03, "à contretemps : {:?}", &r.beats[..4]);
    }

    #[test]
    fn suit_un_tempo_qui_accelere() {
        let mut x = vec![0.0; SR * 24]; let (mut t, mut p, mut real) = (0.4, 0.55, Vec::new()); while t < 23.5 { real.push(t); add(&mut x, t, 180.0, 0.08, 0.8); t += p; p *= 0.997; }
        let r = rhythm_of(&x).unwrap(); let ok = real.iter().filter(|a| r.beats.iter().any(|b| (*a - b).abs() < 0.04)).count();
        assert!(ok as f64 > real.len() as f64 * 0.9, "{ok} temps sur {}", real.len());
    }

    #[test]
    fn trouve_les_attaques_et_la_montee() {
        let mut x = vec![0.0; SR * 24]; for i in 0..48 { let t = i as f64 * 0.5; add(&mut x, t, 220.0, 0.1, if t < 12.0 { 0.1 } else { 0.3 }); if t >= 12.0 { add(&mut x, t, 60.0, 0.3, 0.6); add(&mut x, t, 5000.0, 0.2, 0.3); } }
        let r = rhythm_of(&x).unwrap(); assert!(r.hits.iter().all(|h| (h.t * 2.0 - (h.t * 2.0).round()).abs() < 0.05), "{:?}", r.hits); assert!(r.hits.len() >= 45, "{}", r.hits.len());
        assert_eq!(r.parts.len(), 2, "{:?}", r.parts); assert!((r.parts[1].from - 12.0).abs() < 1.1 && r.parts[0].energy < 0.6 && r.parts[1].energy == 1.0, "{:?}", r.parts);
    }
}
