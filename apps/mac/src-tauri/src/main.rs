// Prevents an extra console window on Windows in release; harmless here.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    heyclicky_mac_lib::run();
}
