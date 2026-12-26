/** Installer, retirer, activer et créer des mods : tout ce qui touche au disque. `~/.vaultimate/mods/<id>/` ; l'état (mods coupés, skills de Claude partagés) est dans `~/.vaultimate/cli/ext.json`. */
import { execFile } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseFrontmatter, readMod, scanSkills, slug, SLUG, type Mod } from './ext';

export interface ExtPrefs { disabled: string[]; claudeSkills: boolean }
export const readExt = (dir: string): ExtPrefs => {
  try { const v = JSON.parse(readFileSync(join(dir, 'ext.json'), 'utf8')); return { disabled: Array.isArray(v.disabled) ? v.disabled.filter((x: unknown) => typeof x === 'string') : [], claudeSkills: v.claudeSkills === true }; } catch { return { disabled: [], claudeSkills: false }; }
};
export const writeExt = (dir: string, p: ExtPrefs): void => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'ext.json'), JSON.stringify(p)); };

const MAX_FILES = 300;
const MAX_BYTES = 5_000_000;

/** Parcourt un dossier de mod : refuse les liens, trop de fichiers ou trop d'octets. Renvoie ce qui ne va pas. */
export function audit(dir: string): string[] {
  let files = 0; let bytes = 0; const bad: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git') continue;
      const p = join(d, e.name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) { bad.push(`lien refusé : ${e.name}`); continue; }
      if (st.isDirectory()) walk(p); else { files++; bytes += st.size; }
      if (files > MAX_FILES || bytes > MAX_BYTES) { bad.push('trop gros (300 fichiers ou 5 Mo au plus)'); return; }
    }
  };
  try { walk(dir); } catch (e) { bad.push((e as Error).message); }
  return [...new Set(bad)];
}

/** D'où vient un mod : un dossier local, ou un dépôt GitHub (`proprietaire/depot` ou son adresse https). */
export function githubUrl(src: string): string | null {
  const m = /^(?:https:\/\/github\.com\/)?([\w][\w.-]{0,38})\/([\w][\w.-]{0,99})\/?$/.exec(src.trim());
  return m ? `https://github.com/${m[1]}/${m[2].replace(/\.git$/, '')}.git` : null;
}

const run = (cmd: string, args: string[], cwd?: string): Promise<{ ok: boolean; err: string }> =>
  new Promise((done) => { execFile(cmd, args, { cwd, timeout: 60_000, windowsHide: true }, (e, _o, se) => done({ ok: !e, err: String(se || e?.message || '') })); });

export interface Staged { dir: string; cleanup: () => void; wrapped: boolean }
/** Met la source dans un dossier local examinable. Un dossier qui n'a qu'un SKILL.md (ou des skills) devient un mod. */
export async function stage(src: string, cwd: string): Promise<Staged> {
  const tmp = mkdtempSync(join(tmpdir(), 'vaultimate-mod-'));
  const cleanup = (): void => { try { rmSync(tmp, { recursive: true, force: true }); } catch { /* le dossier temporaire s'efface au prochain nettoyage du système */ } };
  const local = resolve(cwd, src);
  let from = '';
  if (existsSync(local) && statSync(local).isDirectory()) from = local;
  else {
    const url = githubUrl(src);
    if (!url) { cleanup(); throw new Error(`« ${src} » n'est ni un dossier, ni un dépôt GitHub (proprietaire/depot).`); }
    from = join(tmp, 'clone');
    const r = await run('git', ['clone', '--depth', '1', '--quiet', '--', url, from]);
    if (!r.ok) { cleanup(); throw new Error(`Clonage impossible : ${r.err.trim().split('\n').pop() || 'git est-il installé ?'}`); }
  }
  const problems = audit(from);
  if (problems.length) { cleanup(); throw new Error(`Source refusée : ${problems.join(' ; ')}`); }
  const dir = join(tmp, 'mod');
  cpSync(from, dir, { recursive: true, filter: (s) => !/[\\/]\.git([\\/]|$)/.test(s) });
  if (existsSync(join(dir, 'mod.json'))) return { dir, cleanup, wrapped: false };
  // Un skill seul, ou un dossier de skills : on l'emballe dans un mod.
  const own = existsSync(join(dir, 'SKILL.md'));
  const name = slug(parseFrontmatter(own ? readFileSync(join(dir, 'SKILL.md'), 'utf8') : '').meta.name || (from.split(/[\\/]/).filter(Boolean).pop() ?? 'mod').replace(/\.git$/, '')) || 'mod';
  const root = join(tmp, 'wrapped');
  if (own) cpSync(dir, join(root, 'skills', name), { recursive: true });
  else if (scanSkills(dir, 'x').length || scanSkills(join(dir, 'skills'), 'x').length) cpSync(existsSync(join(dir, 'skills')) ? join(dir, 'skills') : dir, join(root, 'skills'), { recursive: true });
  else { cleanup(); throw new Error('Ni mod.json ni SKILL.md : ce dossier n\'est pas un mod.'); }
  writeFileSync(join(root, 'mod.json'), JSON.stringify({ name, description: `Skills importés depuis ${src}` }));
  return { dir: root, cleanup, wrapped: true };
}

/** Le résumé montré avant d'installer : ce que le mod va ajouter. */
export function summary(m: Mod): string[] {
  const skills = m.skillsDir ? scanSkills(m.skillsDir, `mod:${m.id}`) : [];
  const L = [`${m.name}${m.version ? ` ${m.version}` : ''}${m.author ? ` · ${m.author}` : ''}`];
  if (m.description) L.push(m.description);
  L.push(m.commands.length ? `Commandes : ${m.commands.map((c) => `/${c.name}`).join(' ')}` : 'Aucune commande');
  L.push(skills.length ? `Skills : ${skills.map((s) => s.name).join(', ')}` : 'Aucun skill');
  if (Object.keys(m.theme).length) L.push(`Couleurs : ${Object.keys(m.theme).join(', ')}`);
  if (m.instructions) L.push(`Consignes ajoutées au modèle (${m.instructions.length} caractères) :\n  « ${m.instructions.slice(0, 240)}${m.instructions.length > 240 ? '…' : ''} »`);
  for (const p of m.problems) L.push(`⚠ ${p}`);
  return L;
}

/** Copie le mod examiné dans `~/.vaultimate/mods/<id>`. Refuse d'écraser sans `replace`. */
export function install(staged: Staged, home: string, replace = false): Mod {
  const probe = readMod(staged.dir, 'x');
  if (probe.problems.some((p) => /introuvable|JSON/.test(p))) throw new Error(`Mod invalide : ${probe.problems.join(' ; ')}`);
  const id = slug(probe.name);
  if (!SLUG.test(id)) throw new Error(`Nom de mod inutilisable : « ${probe.name} ».`);
  const dest = join(home, 'mods', id);
  if (existsSync(dest) && !replace) throw new Error(`Le mod « ${id} » est déjà installé (/mods retirer ${id}, ou réinstalle avec --remplacer).`);
  mkdirSync(join(home, 'mods'), { recursive: true });
  const tmp = `${dest}.new`;
  rmSync(tmp, { recursive: true, force: true });
  cpSync(staged.dir, tmp, { recursive: true });
  rmSync(dest, { recursive: true, force: true });
  renameSync(tmp, dest);
  return readMod(dest, id);
}

export function remove(home: string, id: string): boolean {
  const dest = join(home, 'mods', slug(id));
  if (!SLUG.test(slug(id)) || !existsSync(dest)) return false;
  rmSync(dest, { recursive: true, force: true });
  return true;
}

/** Crée un mod d'exemple à compléter. */
export function scaffold(home: string, idRaw: string): string {
  const id = slug(idRaw);
  if (!SLUG.test(id)) throw new Error(`Nom invalide : « ${idRaw} » (minuscules, chiffres, tirets).`);
  const dir = join(home, 'mods', id);
  if (existsSync(dir)) throw new Error(`Le dossier du mod « ${id} » existe déjà.`);
  mkdirSync(join(dir, 'skills', 'exemple'), { recursive: true });
  writeFileSync(join(dir, 'mod.json'), JSON.stringify({
    name: id, version: '0.1.0', description: 'Décris ce que fait ton mod.', author: '',
    commands: [{ name: 'relis', description: 'relire un texte et corriger les fautes', prompt: 'Relis ce texte, corrige l\'orthographe et la grammaire sans changer le sens, et liste les corrections :\n\n$ARGUMENTS' }],
    skills: 'skills', theme: {}, instructions: '',
  }, null, 2));
  writeFileSync(join(dir, 'skills', 'exemple', 'SKILL.md'), '---\nname: exemple\ndescription: Un skill d\'exemple. Dis ici quand le modèle doit l\'utiliser.\n---\n\nÉcris ici la méthode à suivre, étape par étape.\n');
  return dir;
}
