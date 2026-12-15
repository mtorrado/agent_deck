//! Mascota: una ventana chica, transparente y siempre encima, con una figura animada
//! que muestra qué hacen las sesiones. El contenido lo dibuja `pet.html`; el estado se
//! lo manda la ventana principal por eventos. Acá se crea y se cierra la ventana, y se
//! decide qué parte de ella recibe el mouse.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::util;

const LABEL: &str = "pet";
/// Tamaño de la ventana, en píxeles lógicos (el diseño de `pet.css` depende de él).
const SIZE: (f64, f64) = (300.0, 360.0);

/// Rectángulo dentro de la ventana, en píxeles lógicos.
#[derive(Clone, Copy, Deserialize)]
pub struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Rect {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }
}

#[derive(Default)]
pub struct Pet {
    /// Zonas que reaccionan al mouse (la figura, el globo, el resumen). El resto de la
    /// ventana es transparente y deja pasar los clicks a lo que haya debajo. `None`
    /// hasta que la página las informa: mientras tanto, toda la ventana responde.
    regions: Mutex<Option<Vec<Rect>>>,
    /// Hay un hilo siguiendo al cursor.
    watching: AtomicBool,
}

/// Muestra u oculta la mascota. La ventana nace invisible: la página la ubica y la
/// muestra cuando terminó de cargar, para que no se vea un rectángulo vacío.
// Asíncrono porque en Windows crear una ventana desde un comando síncrono se cuelga.
#[tauri::command]
pub async fn set_pet(app: AppHandle, on: bool) -> Result<(), String> {
    match (app.get_webview_window(LABEL), on) {
        (Some(window), false) => window.destroy().map_err(util::err),
        (None, true) => {
            *app.state::<Pet>().regions.lock().unwrap() = None;
            WebviewWindowBuilder::new(&app, LABEL, WebviewUrl::App("pet.html".into()))
                .title("AgentDeck · Mascota")
                .inner_size(SIZE.0, SIZE.1)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focused(false)
                .visible(false)
                .build()
                .map_err(util::err)?;
            watch_cursor(app);
            Ok(())
        }
        _ => Ok(()),
    }
}

/// Cierra la mascota si está abierta (al cerrarse la ventana principal).
pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

/// La página avisa qué zonas de la ventana tienen algo dibujado.
#[tauri::command]
pub fn pet_regions(state: tauri::State<'_, Pet>, regions: Vec<Rect>) {
    *state.regions.lock().unwrap() = Some(regions);
}

/// Click en la mascota: trae la ventana principal al frente, en la sesión `id` si la hay.
#[tauri::command]
pub fn pet_focus(app: AppHandle, id: Option<String>) {
    util::show_main(&app);
    if let Some(id) = id {
        let _ = app.emit("focus-session", id);
    }
}

/// ¿Está el cursor sobre alguna zona con contenido? `None` si no se pudo averiguar.
fn cursor_over(app: &AppHandle, window: &WebviewWindow) -> Option<bool> {
    let Some(regions) = app.state::<Pet>().regions.lock().unwrap().clone() else {
        return Some(true);
    };
    let cursor = window.cursor_position().ok()?;
    let origin = window.inner_position().ok()?;
    let scale = window.scale_factor().ok()?;
    let x = (cursor.x - f64::from(origin.x)) / scale;
    let y = (cursor.y - f64::from(origin.y)) / scale;
    Some(regions.iter().any(|r| r.contains(x, y)))
}

/// Mientras la mascota exista, sigue al cursor: sobre la figura la ventana recibe el
/// mouse; fuera de ella lo ignora, así no tapa lo que hay debajo. Una ventana solo puede
/// ignorar el mouse entera, y entonces tampoco se entera de que el cursor volvió: por
/// eso se consulta desde acá. También avisa a la página cuando el cursor entra o sale.
fn watch_cursor(app: AppHandle) {
    if app.state::<Pet>().watching.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let mut over = true; // la ventana nace recibiendo el mouse
        loop {
            std::thread::sleep(Duration::from_millis(60));
            let Some(window) = app.get_webview_window(LABEL) else {
                let pet = app.state::<Pet>();
                pet.watching.store(false, Ordering::SeqCst);
                // Si justo se volvió a abrir y nadie más la sigue, continuar con la nueva.
                if app.get_webview_window(LABEL).is_some() && !pet.watching.swap(true, Ordering::SeqCst) {
                    over = true;
                    continue;
                }
                break;
            };
            let Some(now) = cursor_over(&app, &window) else { continue };
            if now != over {
                over = now;
                let _ = window.set_ignore_cursor_events(!now);
                let _ = app.emit_to(LABEL, "pet-hover", now);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::Rect;

    #[test]
    fn rect_contiene_sus_bordes_de_arriba_e_izquierda() {
        let r = Rect { x: 10.0, y: 20.0, width: 30.0, height: 40.0 };
        assert!(r.contains(10.0, 20.0));
        assert!(r.contains(39.9, 59.9));
        assert!(!r.contains(40.0, 30.0));
        assert!(!r.contains(20.0, 60.0));
        assert!(!r.contains(9.9, 30.0));
    }
}
