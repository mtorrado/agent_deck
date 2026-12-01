// Sin ventana de consola en builds release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    agent_deck_lib::run()
}
