// Le script du connecteur est compilé depuis les mêmes sources que le plugin (dont le détecteur de secrets),
// puis inclus comme texte. Utilisé par le build et par les tests.
import { build } from 'esbuild';

const SCRIPTS = {
  connector: ['src/connector/script.ts', 'Lancé par un hook de Claude Code : ajoute une ligne à .vaultimate/direct.jsonl. Aucun réseau.'],
  agent: ['src/connector/agent.ts', 'Commande de l’agent : recherche, contexte, file de travail et demandes. Aucun réseau. « help » explique tout.'],
  guard: ['src/connector/guard.ts', 'Verrou (hook PreToolUse) : refuse Write, Edit et NotebookEdit dans ce vault, et (en option) la lecture des notes privées. Aucun réseau, aucune écriture.'],
};

export const connectorPlugin = {
  name: 'vaultimate-connector',
  setup(api) {
    api.onResolve({ filter: /^vaultimate:(connector|agent|guard)$/ }, (args) => ({ path: args.path.split(':')[1], namespace: 'va-connector' }));
    api.onLoad({ filter: /.*/, namespace: 'va-connector' }, async (args) => {
      const [entry, about] = SCRIPTS[args.path];
      const result = await build({
        entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'esm', target: 'node18',
        charset: 'utf8', metafile: true, logLevel: 'warning',
        banner: { js: `// vaultimate-connector (Vaultimate, K by Krox Labs)\n// ${about}` },
      });
      return { contents: result.outputFiles[0].text, loader: 'text', watchFiles: Object.keys(result.metafile.inputs) };
    });
  },
};
