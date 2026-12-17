//! Versión instalada de Claude Code para elegir hooks compatibles.
use crate::updates::{newer, Cli};
use std::sync::Mutex;

/// Primera versión con el hook `PostModelSwitch` (ver el CHANGELOG de Claude Code).
const MODEL_SWITCH_HOOK_SINCE: &str = "2.1.251";
/// Versión instalada, detectada al arrancar (None: todavía no se sabe o no hay Claude).
#[derive(Default)]
pub struct ClaudeVersion(pub Mutex<Option<String>>);

impl ClaudeVersion {
    /// La versión conocida o, si todavía no se detectó, la detecta ahora.
    pub fn get_or_detect(&self) -> Option<String> {
        if let Some(v) = self.0.lock().unwrap().clone() {
            return Some(v);
        }
        let detected = Cli::Claude.installed();
        *self.0.lock().unwrap() = detected.clone();
        detected
    }
}

/// ¿Esta versión ya conoce el evento `PostModelSwitch`?
pub fn supports_model_switch_hook(version: &str) -> bool {
    !newer(MODEL_SWITCH_HOOK_SINCE, version)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn model_hook_version_threshold() {
        assert!(supports_model_switch_hook("2.1.251"));
        assert!(supports_model_switch_hook("2.1.334"));
        assert!(!supports_model_switch_hook("2.1.250"));
        assert!(!supports_model_switch_hook("1.0.100"));
    }
}
