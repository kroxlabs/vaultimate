/** L'ouverture animée : le coffre se monte face par face (dessus, gauche, droite), puis un reflet ambre le traverse en diagonale
 *  et le bandeau se fige. Une seconde environ. Seulement dans un vrai terminal en couleur ; VAULTIMATE_SANS_ANIMATION la coupe. */
import { banner, type BannerOpts, type Theme } from './ui';
import type { LogoState } from './logo';

/** Les images de l'animation, dans l'ordre. Pur : testable sans attendre. */
export function introStates(): LogoState[] {
  const out: LogoState[] = [];
  for (let i = 1; i <= 9; i++) out.push({ reveal: i / 9, glint: null });
  for (let i = 0; i <= 12; i++) out.push({ reveal: 1, glint: -0.1 + (i / 12) * 1.2 });
  return out;
}

export const wantsIntro = (t: Theme, env: Record<string, string | undefined>, isTTY: boolean): boolean => isTTY && t.color && !env.VAULTIMATE_SANS_ANIMATION && !env.CI;

const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

/** Joue l'animation en redessinant le bandeau sur place, puis laisse la dernière image (immobile) à l'écran. */
export async function playIntro(t: Theme, o: BannerOpts, write: (s: string) => void, wait: (ms: number) => Promise<void> = sleep): Promise<void> {
  const states = introStates();
  let height = 0;
  write('\x1b[?25l');
  try {
    for (const logo of states) {
      const frame = banner(t, { ...o, logo });
      const n = frame.split('\n').length;
      write(`${height ? `\x1b[${height}A\r` : ''}${frame}\n`);
      height = n;
      await wait(logo.glint === null ? 55 : 38);
    }
    write(`\x1b[${height}A\r${banner(t, o)}\n`);
  } finally { write('\x1b[?25h'); }
}
