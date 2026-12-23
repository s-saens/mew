//! Session registry, bounded display-event ring buffer, and monotonic permission handles.

use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_MAX_DISPLAY_EVENTS: usize = 2000;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SessionState {
    Cold,
    Active,
    Hibernated,
}

impl SessionState {
    pub fn as_str(self) -> &'static str {
        match self {
            SessionState::Cold => "cold",
            SessionState::Active => "active",
            SessionState::Hibernated => "hibernated",
        }
    }
}

#[derive(Debug, Clone)]
pub struct AdapterLaunchSpec {
    pub cmd: Vec<String>,
    pub env: HashMap<String, String>,
}

#[derive(Debug)]
pub struct PendingPermission {
    pub handle: u64,
    pub tab_id: String,
    pub pool_key: String,
    pub adapter_request_id: Value,
}

pub struct SessionRecord {
    pub tab_id: String,
    pub pool_key: String,
    pub runtime: String,
    pub cwd: String,
    pub adapter: AdapterLaunchSpec,
    pub session_id: Option<String>,
    pub state: SessionState,
    pub busy: bool,
    pub pending_permissions: Vec<u64>,
    pub last_activity_ms: u64,
    max_events: usize,
    display_events: VecDeque<Value>,
}

impl SessionRecord {
    pub fn new(
        tab_id: String,
        pool_key: String,
        runtime: String,
        cwd: String,
        adapter: AdapterLaunchSpec,
        session_id: Option<String>,
        max_events: usize,
    ) -> Self {
        Self {
            tab_id,
            pool_key,
            runtime,
            cwd,
            adapter,
            session_id,
            state: SessionState::Cold,
            busy: false,
            pending_permissions: Vec::new(),
            last_activity_ms: now_ms(),
            max_events: max_events.max(1),
            display_events: VecDeque::new(),
        }
    }

    pub fn touch(&mut self) {
        self.last_activity_ms = now_ms();
    }

    pub fn push_event(&mut self, event: Value) {
        if self.display_events.len() >= self.max_events {
            self.display_events.pop_front();
        }
        self.display_events.push_back(event);
    }

    pub fn history_slice(&self, offset: usize, limit: usize) -> (usize, Vec<Value>) {
        let total = self.display_events.len();
        let events = self
            .display_events
            .iter()
            .skip(offset)
            .take(limit)
            .cloned()
            .collect();
        (total, events)
    }

    pub fn can_hibernate(&self) -> bool {
        self.state == SessionState::Active
            && !self.busy
            && self.pending_permissions.is_empty()
            && self.session_id.is_some()
    }

    /// Public summary omitting `adapter.env` so secrets never leak through inspection APIs.
    pub fn summary(&self) -> Value {
        json!({
            "tabId": self.tab_id,
            "poolKey": self.pool_key,
            "runtime": self.runtime,
            "cwd": self.cwd,
            "sessionId": self.session_id,
            "state": self.state.as_str(),
            "busy": self.busy,
            "pendingPermissions": self.pending_permissions.len(),
            "displayEvents": self.display_events.len(),
            "lastActivityMs": self.last_activity_ms,
        })
    }
}
