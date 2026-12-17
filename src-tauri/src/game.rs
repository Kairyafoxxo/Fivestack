//! Detects when Valorant is running. Polls the process list every 5 seconds,
//! which costs a fraction of a millisecond of CPU. Nothing touches the game
//! process itself: no injection, no overlay, no memory reads.

use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};

pub const PROCESS_NAME: &str = "VALORANT-Win64-Shipping.exe";

pub struct Watcher {
    sys: Option<System>,
}

impl Watcher {
    pub fn new() -> Self {
        Self { sys: System::new().ok() }
    }

    pub fn valorant_running(&mut self) -> bool {
        let Some(sys) = self.sys.as_mut() else { return false };
        sys.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing());
        sys.processes()
            .values()
            .any(|p| p.name().eq_ignore_ascii_case(PROCESS_NAME))
    }
}
