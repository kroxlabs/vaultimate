# L'application

- `src/` : l'interface (TypeScript, sans framework). `cli/` : la commande `vaultimate`.
- `src-tauri/` : la partie Windows (Rust, Tauri 2), le serveur local et les droits.
- `tools.json` : les outils proposés aux IA. Ajouter les siens : [OUTILS.md](OUTILS.md).
- `PLUGINS.md` : écrire un écran de plus.

```bash
npm run build:web      # l'interface seule, dans dist/
npm run dev            # fenêtre de développement
npm run build -- --no-bundle
```

L'installeur : [docs/COMPILER.md](../docs/COMPILER.md).
