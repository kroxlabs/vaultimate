// Pas de console sur Windows en version finale.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Le pont pour le chat de l'application Claude : pas de fenêtre, juste un relais.
    if vaultimate_harness_lib::bridge_if_asked() { return; }
    vaultimate_harness_lib::run()
}
