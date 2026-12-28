# Third-party components

| Component | License | Source | License text |
|---|---|---|---|
| Bricolage Grotesque font | SIL Open Font License 1.1 | npm package `@fontsource/bricolage-grotesque` | `licenses/OFL-bricolage-grotesque.txt` |
| DM Mono font | SIL Open Font License 1.1 | npm package `@fontsource/dm-mono` | `licenses/OFL-dm-mono.txt` |
| Inter font | SIL Open Font License 1.1 | npm package `@fontsource/inter` 5.3.1 | `licenses/OFL-inter.txt` |
| three.js 0.170 (3D views, bundled in the interface) | MIT | npm package `three` | `licenses/MIT-three.txt` |
| Rust crates (Tauri and its dependencies, linked in the program) | MIT, Apache-2.0, BSD, ISC, Zlib, Unicode-3.0, MPL-2.0, CC0-1.0, CDLA-Permissive-2.0 | crates.io, exact versions in `app/src-tauri/Cargo.lock` | `licenses/RUST-CRATES.txt` |
| Node.js 22 (inside the `vaultimate` command) | MIT, and the licenses of its own components | https://github.com/nodejs/node | `licenses/NODE-LICENSE.txt` |
| Methods behind the motion design guides, the movement comparison and the rhythm analysis: Cinetic, reanimate, motionmaxxing, librosa (rewritten, none of their programs is included) | MIT, MIT, Apache-2.0, ISC | their GitHub repositories | `licenses/MOTION-GUIDES.txt` |

ffmpeg, Tesseract and whisper.cpp are separate programs, started by the app. Their texts are installed next to them (`docs/LICENCES-COMPOSANTS.md`).

The fonts are unmodified woff2 files in `app/public/fonts/` (Latin subset). All these texts are installed with the application, in its `licences` folder.
