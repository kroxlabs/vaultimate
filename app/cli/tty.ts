/** La boucle interactive dans un vrai terminal, sur le modèle de Claude Code : bandeau, zone de saisie entre deux filets, menu « / »,
 *  Échap pour interrompre. Les touches arrivent en mode brut et passent par `keys.ts` puis `editor.ts` ; le dessin est dans `view.ts`.
 *  Hors terminal (sortie redirigée, tests), `repl.ts` garde la lecture ligne à ligne. */
import { createDecoder, type Key } from './keys';
import { editorKey, fresh, sent, type EditorState } from './editor';
import { renderInput, Screen } from './view';
import { Bar } from './dock';
import { runPicker, type Item } from './picker';
import { banner, userEcho, type Theme } from './ui';
import { playIntro, wantsIntro } from './intro';

/** Les touches du terminal : mode brut, collage groupé, et une pile de preneurs (la saisie, puis le sélecteur, puis l'interruption). */
/** Ce dont on a besoin de l'entrée et de la sortie du terminal (process.stdin / process.stdout, ou un faux pour les tests). */
export interface TermIn { setRawMode?: (on: boolean) => unknown; resume: () => unknown; pause: () => unknown; on: (e: 'data', f: (c: Buffer | string) => void) => unknown; off: (e: 'data', f: (c: Buffer | string) => void) => unknown }
export interface TermOut { write: (s: string) => unknown }
export class KeyInput {
  private stack: ((k: Key) => void)[] = [];
  private decode = createDecoder();
  private on = false;
  constructor(private readonly stdin: TermIn, private readonly stdout: TermOut) {}

  private asked: ((p: { row: number; col: number } | null) => void) | null = null;
  private data = (chunk: Buffer | string): void => {
    let text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    // La réponse du terminal à « où est le curseur ? » n'est pas une touche.
    if (this.asked) text = text.replace(/\x1b\[(\d+);(\d+)R/, (_m, r: string, c: string) => { const f = this.asked; this.asked = null; f?.({ row: Number(r), col: Number(c) }); return ''; });
    if (!text) return;
    for (const k of this.decode(text)) this.stack[this.stack.length - 1]?.(k);
  };
  /** Demande au terminal où est le curseur (ligne, colonne à partir de 1). null s'il ne répond pas à temps. */
  cursor(ms = 300): Promise<{ row: number; col: number } | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.asked = null; resolve(null); }, ms);
      this.asked = (p) => { clearTimeout(timer); resolve(p); };
      this.stdout.write('\x1b[6n');
    });
  }
  start(): void {
    if (this.on) return;
    this.on = true;
    this.stdin.setRawMode?.(true);
    this.stdin.resume();
    this.stdin.on('data', this.data);
    this.stdout.write('\x1b[?2004h'); // le collage arrive d'un bloc
  }
  stop(): void {
    if (!this.on) return;
    this.on = false;
    this.stdout.write('\x1b[?2004l');
    this.stdin.off('data', this.data);
    this.stdin.setRawMode?.(false);
    this.stdin.pause();
  }
  /** Donne les touches à `fn` jusqu'à l'appel de la fonction rendue. */
  push(fn: (k: Key) => void): () => void {
    this.stack.push(fn);
    return () => { const i = this.stack.lastIndexOf(fn); if (i >= 0) this.stack.splice(i, 1); };
  }
}

export interface TtyDeps {
  theme: Theme;
  keys: KeyInput;
  write: (s: string) => void;
  width: () => number;
  /** Hauteur du terminal : si elle est donnée, la zone de saisie reste collée en bas ; sinon elle suit le texte. */
  rows?: () => number;
  /** Reçoit la barre de saisie (pour la rendre un instant à un éditeur plein écran). */
  attach?: (bar: Bar) => void;
  /** Ce qui s'affiche sous la zone de saisie : à gauche l'aide, à droite la connexion et ce qui travaille. */
  footer: () => Promise<{ left: string; right: string }>;
  banner: { version: string; connection: () => string; cwd: string };
  history: { load: () => string[]; save: (h: string[]) => void };
  /** Traite un message ou une commande. Renvoie 'quit' pour sortir. `signal` : Échap l'interrompt. */
  handle: (line: string, signal: AbortSignal) => Promise<'quit' | void>;
}

/** Le sélecteur à flèches, branché sur les touches de la pile. */
export const chooser = (t: Theme, keys: KeyInput, write: (s: string) => void) => (title: string, items: Item[]): Promise<number | null> =>
  runPicker(t, title, items, { write, keys: (on) => keys.push((k) => on(k)) });

export async function runTty(d: TtyDeps): Promise<void> {
  const screen = new Screen(d.write);
  const bar = new Bar({ write: d.write, rows: () => d.rows?.() ?? 0, cursor: () => d.keys.cursor() }, screen);
  d.attach?.(bar);
  let editor: EditorState = fresh(d.history.load());
  let footer = { left: '? pour les raccourcis', right: '' };
  const frame = () => renderInput(d.theme, editor, { width: d.width(), left: footer.left, right: footer.right, notice: editor.armed ? 'Ctrl+C encore pour quitter' : undefined });
  const redraw = (): void => bar.draw(frame());
  const waiting = (): ReturnType<typeof frame> => renderInput(d.theme, fresh(d.history.load()), { width: d.width(), left: 'Échap pour interrompre', right: footer.right });
  process.stdout.on('resize', redraw);

  const head = { version: d.banner.version, connection: d.banner.connection(), width: d.width(), cwd: d.banner.cwd };
  d.write('\n');
  if (wantsIntro(d.theme, process.env, true)) await playIntro(d.theme, head, d.write);
  else d.write(`${banner(d.theme, head)}\n`);
  d.write(`\n${d.theme.mute('  Astuce : tape / pour les commandes, @agent pour écrire à un agent, ? pour les raccourcis.')}\n`);
  d.keys.start();
  try {
    for (;;) {
      footer = await d.footer().catch(() => footer);
      const line = await new Promise<string | null>((resolve) => {
        // La zone est prête quand le terminal a dit où est le curseur ; les touches reçues entre-temps comptent déjà.
        let ready = false;
        const off = d.keys.push((k) => {
          const step = editorKey(editor, k);
          editor = step.s;
          if (step.action === 'exit') { off(); return resolve(null); }
          if (step.action === 'submit') { off(); return resolve(editor.text); }
          if (ready) redraw();
        });
        void bar.begin(frame()).then(() => { ready = true; redraw(); });
      });
      if (line === null) break;
      const text = line.trim();
      editor = sent({ ...editor, text });
      d.history.save(editor.history);
      if (!text) continue;
      bar.leave(waiting());
      d.write(`\n${userEcho(d.theme, text, d.width())}\n\n`);
      const abort = new AbortController();
      // Pendant le travail, Échap et Ctrl+C interrompent ; le reste est ignoré.
      const off = d.keys.push((k) => { if (k.name === 'escape' || (k.ctrl && k.name === 'c')) abort.abort(); });
      let r: 'quit' | void;
      try { r = await d.handle(text, abort.signal); } finally { off(); }
      if (r === 'quit') break;
    }
  } finally {
    process.stdout.off('resize', redraw);
    bar.close();
    d.keys.stop();
  }
}
