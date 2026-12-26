/** Les commandes `/mods` et `/skills` du chat, et `vaultimate mod …` hors du chat : la même logique des deux côtés. */
import { loadAll, readMod, scanSkills, slug, type Loaded } from './ext';
import { homedir } from 'node:os';
import { install, readExt, remove, scaffold, stage, summary, writeExt } from './modstore';
import { join } from 'node:path';
import type { Theme } from './ui';

export interface ModIO {
  out: (s: string) => void;
  theme?: Theme;
  /** `~/.vaultimate` */ home: string;
  /** `~/.vaultimate/cli` */ dir: string;
  cwd: string;
  /** Demande l'accord avant d'installer : le résumé du mod est donné. */
  confirm: (lines: string[]) => Promise<boolean>;
  /** Recharge les extensions dans le chat en cours. */
  reload?: () => void;
  reserved?: Set<string>;
}

const err = (io: ModIO, s: string): void => io.out(`✗ ${s}`);

export function load(io: Pick<ModIO, 'home' | 'dir' | 'cwd' | 'reserved'>): Loaded {
  const p = readExt(io.dir);
  return loadAll({ home: io.home, project: io.cwd, claude: p.claudeSkills ? join(homedir(), '.claude', 'skills') : undefined, disabled: p.disabled, reserved: io.reserved });
}

export async function modsCommand(arg: string, io: ModIO): Promise<void> {
  const t = io.theme;
  const [sub = '', ...rest] = arg.trim().split(/\s+/).filter(Boolean);
  const flags = rest.filter((x) => x.startsWith('--')); const words = rest.filter((x) => !x.startsWith('--'));
  const id = slug(words[0] ?? '');
  switch (sub.toLowerCase()) {
    case '': case 'liste': case 'list': {
      const l = load(io);
      io.out(t ? t.bold(t.ink(`Mods (${l.mods.length})`)) : `Mods (${l.mods.length})`);
      if (!l.mods.length) io.out(`  ${t ? t.mute('Aucun mod installé.') : 'Aucun mod installé.'}`);
      for (const m of l.mods) {
        const dot = !m.enabled ? (t ? t.faint('○') : '○') : m.problems.length ? (t ? t.amber('●') : '●') : (t ? t.mint('●') : '●');
        io.out(`  ${dot} ${t ? t.ink(m.id) : m.id}${m.version ? ` ${m.version}` : ''}${m.enabled ? '' : ' (coupé)'}  ${t ? t.mute(m.description || `${m.commands.length} commande(s)`) : m.description}`);
        for (const p of m.problems) io.out(`      ⚠ ${p}`);
      }
      io.out('\n/mods installer <dossier | proprietaire/depot> · retirer · activer · desactiver · nouveau <nom> · info <nom>');
      return;
    }
    case 'installer': case 'install': case 'add': {
      if (!words[0]) { err(io, 'Usage : /mods installer <dossier ou proprietaire/depot>'); return; }
      let staged;
      try { staged = await stage(words[0], io.cwd); } catch (e) { err(io, (e as Error).message); return; }
      try {
        const probe = readMod(staged.dir, 'x');
        const lines = summary(probe);
        if (staged.wrapped) lines.push('(dossier de skills emballé dans un mod)');
        lines.push('Un mod peut changer les consignes et les messages envoyés au modèle : ne l\'installe que si tu en as lu le contenu.');
        if (!(await io.confirm(lines))) { io.out('Installation annulée.'); return; }
        const m = install(staged, io.home, flags.includes('--remplacer'));
        io.out(`${t ? t.mint('●') : '●'} Mod « ${m.id} » installé : ${m.commands.length} commande(s), ${m.skillsDir ? scanSkills(m.skillsDir, 'x').length : 0} skill(s).`);
        io.reload?.();
        if (Object.keys(m.theme).length) io.out(t ? t.mute('Les couleurs s\'appliquent au prochain lancement.') : 'Les couleurs s\'appliquent au prochain lancement.');
      } catch (e) { err(io, (e as Error).message); } finally { staged.cleanup(); }
      return;
    }
    case 'retirer': case 'remove': case 'supprimer': {
      if (!id) { err(io, 'Usage : /mods retirer <nom>'); return; }
      if (!remove(io.home, id)) { err(io, `Mod « ${id} » introuvable.`); return; }
      io.out(`Mod « ${id} » retiré.`); io.reload?.(); return;
    }
    case 'activer': case 'enable': case 'desactiver': case 'désactiver': case 'disable': {
      if (!id) { err(io, 'Usage : /mods activer|desactiver <nom>'); return; }
      const on = /^(activer|enable)$/.test(sub.toLowerCase());
      if (!load(io).mods.some((m) => m.id === id)) { err(io, `Mod « ${id} » introuvable.`); return; }
      const p = readExt(io.dir);
      p.disabled = on ? p.disabled.filter((x) => x !== id) : [...new Set([...p.disabled, id])];
      writeExt(io.dir, p);
      io.out(`Mod « ${id} » ${on ? 'activé' : 'coupé'}.`); io.reload?.(); return;
    }
    case 'nouveau': case 'new': case 'creer': case 'créer': {
      if (!words[0]) { err(io, 'Usage : /mods nouveau <nom>'); return; }
      try { const d = scaffold(io.home, words[0]); io.out(`Mod créé : ${d}\nModifie mod.json et skills/, puis ${io.reload ? '/mods' : 'vaultimate mod list'} pour le voir.`); io.reload?.(); } catch (e) { err(io, (e as Error).message); }
      return;
    }
    case 'info': {
      const m = load(io).mods.find((x) => x.id === id);
      if (!m) { err(io, `Mod « ${id || '?'} » introuvable.`); return; }
      for (const l of summary(m)) io.out(l);
      io.out(`Dossier : ${m.dir}`); return;
    }
    default: err(io, `« ${sub} » : voir /mods (installer, retirer, activer, desactiver, nouveau, info).`);
  }
}

export function skillsCommand(arg: string, io: ModIO): void {
  const t = io.theme;
  const [sub = '', val = ''] = arg.trim().split(/\s+/);
  if (sub === 'claude') {
    const p = readExt(io.dir);
    if (!val) { io.out(`Partage des skills de Claude (~/.claude/skills) : ${p.claudeSkills ? 'oui' : 'non'}. /skills claude oui | non`); return; }
    p.claudeSkills = /^(oui|on|yes|true)$/i.test(val); writeExt(io.dir, p);
    io.out(p.claudeSkills ? 'Tes skills de Claude sont partagés avec tous les modèles : leur nom et leur description sont envoyés au modèle choisi.' : 'Skills de Claude non partagés.');
    io.reload?.(); return;
  }
  const l = load(io);
  io.out(t ? t.bold(t.ink(`Skills (${l.skills.length})`)) : `Skills (${l.skills.length})`);
  if (!l.skills.length) io.out(`  ${t ? t.mute('Aucun skill. Crée ~/.vaultimate/skills/<nom>/SKILL.md, ou /mods installer.') : 'Aucun skill.'}`);
  const w = Math.max(8, ...l.skills.map((s) => s.name.length)) + 2;
  for (const s of l.skills) io.out(`  ${t ? t.ink(s.name.padEnd(w)) : s.name.padEnd(w)}${t ? t.mute(`[${s.source}] `) : `[${s.source}] `}${s.description.slice(0, 90)}`);
  io.out('\n/skill <nom> [demande] applique un skill à n\'importe quel modèle ; les modèles par clé peuvent aussi le charger seuls. /skills claude oui partage tes skills de Claude.');
}
