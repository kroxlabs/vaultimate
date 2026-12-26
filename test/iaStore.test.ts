import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATS, CHECKED, MODELS, TOOLS, engineFor, iaStoreHtml, judge, type Hardware } from '../app/src/iaStore';

const pc = (o: Partial<Hardware>): Hardware => ({ os: 'windows', cpu: 'Test CPU', cores: 8, ram_gb: 16, disk_free_gb: 200, disk_path: 'C:\\ia', gpus: [], ...o });
const by = (id: string) => MODELS.find((m) => m.id === id)!;

test('Store IA : un petit PC (15,6 Go, 11 Go libres, carte Intel) prend le petit modèle et refuse les gros', () => {
  const hw = pc({ ram_gb: 15.6, disk_free_gb: 11, gpus: [{ name: 'Intel(R) Iris(R) Plus Graphics', vram_gb: 1, vendor: 'intel' }] });
  assert.equal(judge(by('bonsai-4b'), hw).level, 'bien');
  const q = judge(by('qwen36-35b'), hw);
  assert.equal(q.level, 'non'); assert.match(q.why, /place sur le disque.*11 Go libres.*26 Go/);
  assert.equal(judge(by('glm-5.2'), hw).level, 'non');
  assert.equal(engineFor(hw), 'cpu', 'une carte Intel ordinaire : le processeur reste le choix sûr');
});

test('Store IA : la mémoire, la carte graphique et le disque décident chacun du verdict', () => {
  const q = by('qwen36-35b');
  assert.equal(judge(q, pc({ ram_gb: 32 })).level, 'bien', 'assez de mémoire : à l\'aise');
  assert.equal(judge(q, pc({ ram_gb: 16 })).level, 'juste', 'mémoire entre le minimum et le confort : lent');
  assert.equal(judge(q, pc({ ram_gb: 16, gpus: [{ name: 'NVIDIA GeForce RTX 3070', vram_gb: 8, vendor: 'nvidia' }] })).level, 'bien', 'carte de 8 Go : sur la carte');
  const faible = judge(q, pc({ ram_gb: 16, gpus: [{ name: 'NVIDIA GeForce GTX 1050', vram_gb: 4, vendor: 'nvidia' }] }));
  assert.equal(faible.level, 'juste', 'carte trop petite : on ne promet rien');
  assert.match(judge(q, pc({ ram_gb: 8 })).why, /mémoire.*8 Go.*10 Go au minimum/i);
  assert.equal(judge(q, pc({ ram_gb: 64, disk_free_gb: 25.9 })).level, 'non', 'le disque garde 3 Go de marge');
  assert.equal(judge(q, pc({ ram_gb: 64, disk_free_gb: 26 })).level, 'bien');
});

test('Store IA : le géant est toujours expérimental, même sur un gros PC', () => {
  const g = by('glm-5.2');
  assert.equal(g.experimental, true);
  assert.equal(judge(g, pc({ ram_gb: 64, disk_free_gb: 1000 })).level, 'juste');
  assert.equal(judge(g, pc({ ram_gb: 128, disk_free_gb: 1000 })).level, 'bien');
});

test('Store IA : une analyse ratée ne donne jamais un « oui »', () => {
  assert.equal(judge(by('bonsai-4b'), pc({ ram_gb: 0 })).level, 'non');
  assert.equal(judge(by('bonsai-4b'), pc({ disk_free_gb: 0 })).level, 'non');
});

test('Store IA : le moteur suit la carte graphique', () => {
  const g = (vendor: string, name = 'x') => pc({ gpus: [{ name, vram_gb: null, vendor }] });
  assert.equal(engineFor(g('nvidia')), 'cuda'); assert.equal(engineFor(g('amd')), 'vulkan'); assert.equal(engineFor(g('apple')), 'metal');
  assert.equal(engineFor(pc({})), 'cpu');
});

test('Store IA : chaque spécialisation a ses modèles, chaque modèle une description, une source et un moteur d\'installation', () => {
  for (const c of CATS) assert.ok(MODELS.some((m) => m.cat === c.id), `catégorie vide : ${c.id}`);
  for (const m of MODELS) {
    assert.ok(m.about.length > 40 && m.use && m.speed && /^https:\/\//.test(m.url) && m.license, m.id);
    assert.ok(CATS.some((c) => c.id === m.cat) && ['colibri', 'comfyui', 'direct'].includes(m.via), m.id);
    if (m.need === 'ram') assert.ok(m.ram_min_gb !== undefined && m.ram_min_gb <= (m.ram_ok_gb ?? 0), m.id);
    else assert.ok(m.gpu_min_gb !== undefined && m.gpu_min_gb <= (m.gpu_ok_gb ?? 0), m.id);
  }
  assert.equal(new Set(MODELS.map((m) => m.id)).size, MODELS.length, 'identifiants uniques');
  for (const id of ['wan22-ti2v-5b', 'wan22-t2v-a14b', 'wan22-i2v-a14b']) assert.equal(by(id).via, 'comfyui');
  assert.equal(by('wan22-ti2v-5b').license, 'Apache 2.0');
});

test('Store IA : une taille de téléchargement que le projet ne donne pas reste vide, et le verdict le dit', () => {
  const w = by('wan22-ti2v-5b'); assert.equal(w.disk_gb, null);
  const v = judge(w, pc({ ram_gb: 32, disk_free_gb: 100, gpus: [{ name: 'NVIDIA GeForce RTX 4090', vram_gb: 24, vendor: 'nvidia' }] }));
  assert.equal(v.level, 'bien'); assert.match(v.why, /taille du téléchargement n'est pas annoncée/);
});

test('Store IA : la vidéo se juge sur la carte graphique, pas sur la mémoire du PC', () => {
  const w = by('wan22-ti2v-5b'), nv = (vram: number) => pc({ ram_gb: 64, gpus: [{ name: 'NVIDIA', vram_gb: vram, vendor: 'nvidia' }] });
  assert.equal(judge(w, nv(24)).level, 'bien');
  assert.equal(judge(w, nv(12)).level, 'juste'); assert.match(judge(w, nv(12)).why, /déchargement/);
  assert.equal(judge(w, nv(6)).level, 'non'); assert.match(judge(w, nv(6)).why, /6 Go, 8 Go au minimum/);
  const sans = judge(w, pc({ ram_gb: 128 })); assert.equal(sans.level, 'non'); assert.match(sans.why, /aucune carte dédiée/);
  assert.equal(judge(w, pc({ ram_gb: 15.6, disk_free_gb: 11, gpus: [{ name: 'Intel(R) Iris(R) Plus Graphics', vram_gb: 1, vendor: 'intel' }] })).level, 'non', 'le PC de départ ne fait pas de vidéo');
  const a = by('wan22-t2v-a14b');
  assert.equal(judge(a, nv(16)).level, 'bien'); assert.equal(judge(a, nv(8)).level, 'juste'); assert.equal(judge(a, nv(4)).level, 'non');
});

test('Store IA : la mémoire du PC compte en plus de la carte quand le modèle l\'exige (LTX-2)', () => {
  const l = by('ltx-2'), g = [{ name: 'NVIDIA', vram_gb: 24, vendor: 'nvidia' }];
  assert.equal(judge(l, pc({ ram_gb: 32, gpus: g })).level, 'non'); assert.match(judge(l, pc({ ram_gb: 32, gpus: g })).why, /64 Go demandés/);
  assert.equal(judge(l, pc({ ram_gb: 64, gpus: g })).level, 'bien');
});

test('Store IA : la carte d\'un AMD ou Apple est jugée sans inventer sa mémoire', () => {
  const w = by('wan22-ti2v-5b');
  const amd = judge(w, pc({ ram_gb: 32, gpus: [{ name: 'AMD Radeon RX 7800 XT', vram_gb: null, vendor: 'amd' }] }));
  assert.equal(amd.level, 'juste'); assert.match(amd.why, /mémoire n'a pas pu être lue/);
  assert.equal(judge(w, pc({ ram_gb: 32, gpus: [{ name: 'Apple M5 Max', vram_gb: null, vendor: 'apple' }] })).level, 'bien', 'mémoire partagée : celle du PC');
});

test('Store IA : la transcription et la voix tournent sans carte graphique, la musique et la 3D non', () => {
  const sans = pc({ ram_gb: 15.6 });
  assert.equal(judge(by('kokoro-82m'), sans).level, 'bien');
  assert.equal(judge(by('whisper-small'), sans).level, 'juste'); assert.match(judge(by('whisper-small'), sans).why, /processeur seul/);
  assert.equal(judge(by('whisper-turbo'), sans).level, 'juste');
  assert.equal(judge(by('whisper-turbo'), pc({ ram_gb: 4 })).level, 'non');
  assert.equal(judge(by('ace-step'), sans).level, 'non');
  assert.equal(judge(by('hunyuan3d-21'), sans).level, 'non');
  const h = by('hunyuan3d-21'), g = (v: number) => pc({ ram_gb: 64, gpus: [{ name: 'NVIDIA', vram_gb: v, vendor: 'nvidia' }] });
  assert.equal(judge(h, g(12)).level, 'juste'); assert.match(judge(h, g(12)).why, /forme seule/); assert.equal(judge(h, g(32)).level, 'bien');
});

test('Store IA : les licences à restriction sont dites sur la carte, et Colibri reste un outil, jamais un modèle', () => {
  assert.match(by('hunyuan3d-21').warn!, /Union européenne/); assert.match(by('hunyuanvideo-15').warn!, /à vérifier/);
  assert.equal(by('hunyuanvideo-15').basis, 'estimation', 'source tierce : marqué estimation');
  assert.ok(TOOLS.some((t) => t.id === 'colibri') && TOOLS.some((t) => t.id === 'comfyui') && !MODELS.some((m) => /colibri|comfyui/i.test(m.id + m.label)));
  for (const t of TOOLS) { assert.match(t.url, /^https:\/\//); assert.ok(t.about && t.license, t.id); }
  assert.match(CHECKED, /^\d{4}-\d{2}-\d{2}$/);
});

test('Store IA : l\'écran filtre par spécialisation, sépare modèles et outils, bloque l\'installation qui ne tient pas, et échappe tout', () => {
  const scan = { state: 'ok' as const, hw: pc({ ram_gb: 15.6, disk_free_gb: 11, cpu: '<b>x</b>' }) };
  const html = iaStoreHtml(scan);
  assert.ok(html.indexOf('Modèles par spécialisation') < html.indexOf('Outils pour avoir des IA locales performantes'));
  const models = html.slice(html.indexOf('Modèles par spécialisation'), html.indexOf('Outils pour avoir'));
  assert.ok(!/Colibri</.test(models.replace(/s'installe avec Colibri/g, '')), 'Colibri n\'est pas dans la liste des modèles');
  for (const c of CATS) assert.match(html, new RegExp(`data-ias="cat" data-id="${c.id}"`));
  assert.equal((html.match(/data-ias="install"/g) ?? []).length, MODELS.length);
  assert.doesNotMatch(html, /data-ias="install"(?![^>]*disabled)/, 'aucun bouton d\'installation actif tant que l\'installation n\'existe pas');
  assert.ok(!html.includes('<b>x</b>') && html.includes('&lt;b&gt;x&lt;/b&gt;'));
  const vid = iaStoreHtml(scan, 'video');
  assert.match(vid, /Wan2\.2 TI2V-5B/); assert.doesNotMatch(vid, /Kokoro/); assert.doesNotMatch(vid, /Bonsai/); assert.match(vid, /aria-pressed="true"/);
  assert.match(vid, /Outils pour avoir/, 'les outils restent visibles sous un filtre');
  assert.match(iaStoreHtml({ state: 'loading' }), /Analyse de ce PC/);
  assert.match(iaStoreHtml({ state: 'error', message: 'oups' }), /Réessayer/);
});
