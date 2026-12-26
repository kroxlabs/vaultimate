/** Point d'entrée de `vaultimate` (construit par scripts/build-cli.mjs). Le reste est dans repl.ts, importable par les tests. */
import { AppError } from './client';
import { main } from './repl';

main().then((code) => { process.exitCode = code; }, (e) => {
  process.stdout.write(`${e instanceof AppError ? e.message : `Erreur : ${e instanceof Error ? e.message : String(e)}`}\n`);
  process.exitCode = 1;
});
