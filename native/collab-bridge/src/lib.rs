//! Native Rust Markdown <-> Yrs XML bridge for `server/collabAgent.ts`.
//! Eliminates `happy-dom` and headless Tiptap from the server process when opted in
//! (`MEW_COLLAB_BRIDGE_RUST=1`), while falling back cleanly on custom HTML extensions.

mod markdown;
mod yrs_bridge;

use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::yrs_bridge::{encode_awareness_payload, BridgeCore};

fn to_err(msg: impl std::fmt::Display) -> Error {
    Error::new(Status::GenericFailure, msg.to_string())
}

#[napi(object)]
pub struct ReconcileResult {
    pub changed: bool,
    pub supported: bool,
    pub update: Option<Buffer>,
}

#[napi(object)]
pub struct PrepareEditResult {
    pub ok: bool,
    pub conflict: bool,
    pub supported: bool,
    pub update: Option<Buffer>,
}

#[napi]
pub struct MarkdownBridgeDoc {
    core: BridgeCore,
}

#[napi]
impl MarkdownBridgeDoc {
    #[napi(constructor)]
    pub fn new() -> Result<Self> {
        Ok(Self {
            core: BridgeCore::new().map_err(to_err)?,
        })
    }

    #[napi]
    pub fn client_id(&self) -> f64 {
        self.core.client_id() as f64
    }

    #[napi]
    pub fn state_vector(&self) -> Buffer {
        Buffer::from(self.core.state_vector())
    }

    #[napi]
    pub fn encode_state_as_update(&self, state_vector: Option<Buffer>) -> Result<Buffer> {
        let bytes = self
            .core
            .encode_state_as_update(state_vector.as_deref())
            .map_err(to_err)?;
        Ok(Buffer::from(bytes))
    }

    #[napi]
    pub fn apply_update(&self, update: Buffer) -> Result<Option<Buffer>> {
        let diff = self.core.apply_update(&update).map_err(to_err)?;
        Ok(diff.map(Buffer::from))
    }

    #[napi]
    pub fn get_markdown(&self) -> Option<String> {
        self.core.get_markdown()
    }

    #[napi]
    pub fn reconcile_markdown(
        &self,
        body: String,
        previous_disk_body: Option<String>,
    ) -> Result<ReconcileResult> {
        let outcome = self
            .core
            .reconcile_markdown(&body, previous_disk_body.as_deref())
            .map_err(to_err)?;
        Ok(ReconcileResult {
            changed: outcome.changed,
            supported: outcome.supported,
            update: outcome.update.map(Buffer::from),
        })
    }

    #[napi]
    pub fn prepare_edit(
        &self,
        before_body: String,
        next_body: String,
    ) -> Result<PrepareEditResult> {
        let outcome = self
            .core
            .prepare_edit(&before_body, &next_body)
            .map_err(to_err)?;
        Ok(PrepareEditResult {
            ok: outcome.ok,
            conflict: outcome.conflict,
            supported: outcome.supported,
            update: outcome.update.map(Buffer::from),
        })
    }
}

#[napi]
pub fn encode_agent_awareness(client_id: f64, clock: u32, state_json: String) -> Buffer {
    Buffer::from(encode_awareness_payload(
        client_id as u64,
        clock,
        &state_json,
    ))
}
