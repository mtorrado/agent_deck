//! Escáner mínimo del stream de salida del PTY: detecta campanas (BEL),
//! notificaciones OSC 9 / OSC 777 y cambios de título (OSC 0 / OSC 2).
//! Mantiene estado entre chunks porque una secuencia puede llegar partida.

#[derive(Default)]
enum State {
    #[default]
    Ground,
    Esc,
    Osc,
    OscEsc,
}

#[derive(Default)]
pub struct Scanner {
    state: State,
    buf: Vec<u8>,
}

#[derive(Default, Debug, PartialEq)]
pub struct Scan {
    /// El programa pidió atención (BEL suelto o notificación OSC).
    pub bell: bool,
    /// Último título de ventana fijado en este chunk.
    pub title: Option<String>,
}

const MAX_OSC: usize = 1024;

impl Scanner {
    pub fn feed(&mut self, data: &[u8]) -> Scan {
        let mut scan = Scan::default();
        for &b in data {
            self.state = match self.state {
                State::Ground => match b {
                    0x1b => State::Esc,
                    0x07 => {
                        scan.bell = true;
                        State::Ground
                    }
                    _ => State::Ground,
                },
                State::Esc => match b {
                    b']' => {
                        self.buf.clear();
                        State::Osc
                    }
                    0x1b => State::Esc,
                    _ => State::Ground,
                },
                State::Osc => match b {
                    // BEL acá es el terminador del OSC, no una campana.
                    0x07 => {
                        self.finish(&mut scan);
                        State::Ground
                    }
                    0x1b => State::OscEsc,
                    _ => {
                        if self.buf.len() < MAX_OSC {
                            self.buf.push(b);
                        }
                        State::Osc
                    }
                },
                State::OscEsc => {
                    if b == b'\\' {
                        self.finish(&mut scan);
                    }
                    State::Ground
                }
            };
        }
        scan
    }

    fn finish(&mut self, scan: &mut Scan) {
        let text = String::from_utf8_lossy(&self.buf);
        if let Some(title) = text.strip_prefix("0;").or_else(|| text.strip_prefix("2;")) {
            scan.title = Some(title.to_string());
        } else if let Some(rest) = text.strip_prefix("9;") {
            // "9;<n>;..." son comandos estilo ConEmu (p. ej. 9;4 = progreso), no avisos.
            let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
            let is_conemu_cmd =
                digits > 0 && (digits == rest.len() || rest.as_bytes()[digits] == b';');
            if !is_conemu_cmd {
                scan.bell = true;
            }
        } else if text.starts_with("777;notify") {
            scan.bell = true;
        }
        self.buf.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bare_bel_is_a_bell() {
        assert!(Scanner::default().feed(b"hola\x07").bell);
    }

    #[test]
    fn title_terminator_is_not_a_bell() {
        let scan = Scanner::default().feed(b"\x1b]0;mi titulo\x07resto");
        assert!(!scan.bell);
        assert_eq!(scan.title.as_deref(), Some("mi titulo"));
    }

    #[test]
    fn sequence_split_across_chunks() {
        let mut s = Scanner::default();
        assert_eq!(s.feed(b"\x1b]2;par"), Scan::default());
        let scan = s.feed(b"tido\x1b\\");
        assert_eq!(scan.title.as_deref(), Some("partido"));
        assert!(!scan.bell);
    }

    #[test]
    fn osc9_notification_but_not_progress() {
        assert!(Scanner::default().feed(b"\x1b]9;Necesito tu respuesta\x07").bell);
        assert!(!Scanner::default().feed(b"\x1b]9;4;1;50\x07").bell);
        assert!(Scanner::default().feed(b"\x1b]777;notify;Claude;listo\x1b\\").bell);
    }
}
