//! Single-session experiment. Only the replay harness supplies an adapter.
//! The journal holds display events, never executable requests.
use serde_json::{json, Value};
use std::fs::File;
use std::io::{self, BufRead, BufReader, Seek, Write};
use std::process::{Child, ChildStdout, Command, Stdio};

struct Adapter {
    child: Child,
    replies: BufReader<ChildStdout>,
}

impl Drop for Adapter {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Adapter {
    fn request(&mut self, message: Value) -> io::Result<Value> {
        writeln!(self.child.stdin.as_mut().unwrap(), "{message}")?;
        let mut line = String::new();
        self.replies.read_line(&mut line)?;
        Ok(serde_json::from_str(&line)?)
    }
}

// Adapter IDs can repeat after wake. A handle belongs to exactly one prompt.
pub struct Permission(std::sync::Arc<()>);

pub struct Supervisor {
    journal: File,
    adapter: Option<Adapter>,
    session: Option<String>,
    permission: Option<(u64, Permission)>,
    attached: bool,
}

impl Supervisor {
    pub fn open(mut journal: File) -> io::Result<Self> {
        journal.try_lock()?;
        journal.rewind()?;
        let session = BufReader::new(&journal).lines().next().transpose()?;
        Ok(Self {
            journal,
            session,
            adapter: None,
            permission: None,
            attached: false,
        })
    }

    pub fn wake(&mut self, command: &mut Command) -> io::Result<()> {
        if self.adapter.is_some() {
            return Err(io::ErrorKind::AlreadyExists.into());
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let replies = BufReader::new(child.stdout.take().unwrap());
        let mut adapter = Adapter { child, replies };
        adapter.request(json!({"method":"initialize"}))?;
        let reply = match &self.session {
            Some(id) => adapter.request(json!({"method":"session/load","sessionId":id}))?,
            None => adapter.request(json!({"method":"session/new"}))?,
        };
        let id = reply["sessionId"]
            .as_str()
            .ok_or(io::ErrorKind::InvalidData)?;
        if id.is_empty()
            || id.contains(['\r', '\n'])
            || self.session.as_deref().is_some_and(|old| old != id)
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        if self.session.is_none() {
            writeln!(self.journal, "{id}")?;
            self.session = Some(id.into());
        }
        self.adapter = Some(adapter);
        Ok(())
    }

    pub fn attach(&mut self, offset: usize) -> io::Result<Vec<String>> {
        self.journal.rewind()?;
        let history = BufReader::new(&self.journal)
            .lines()
            .skip(offset.saturating_add(1))
            .collect::<io::Result<_>>()?;
        self.attached = true;
        Ok(history)
    }

    pub fn detach(&mut self) {
        self.attached = false;
    }

    pub fn prompt(&mut self) -> io::Result<Permission> {
        if !self.attached || self.permission.is_some() {
            return Err(io::ErrorKind::WouldBlock.into());
        }
        let reply = self
            .adapter
            .as_mut()
            .ok_or(io::ErrorKind::NotConnected)?
            .request(json!({"method":"session/prompt"}))?;
        let id = reply["permission"]
            .as_u64()
            .ok_or(io::ErrorKind::InvalidData)?;
        let token = std::sync::Arc::new(());
        self.permission = Some((id, Permission(token.clone())));
        Ok(Permission(token))
    }

    pub fn resolve(&mut self, token: &Permission, approve: bool) -> io::Result<()> {
        let (id, pending) = self
            .permission
            .as_ref()
            .ok_or(io::ErrorKind::PermissionDenied)?;
        if !self.attached || !std::sync::Arc::ptr_eq(&pending.0, &token.0) {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let id = *id;
        self.permission = None;
        let method = if approve { "approve" } else { "session/cancel" };
        let reply = self
            .adapter
            .as_mut()
            .ok_or(io::ErrorKind::NotConnected)?
            .request(json!({"method":method,"id":id}))?;
        let display = reply["display"]
            .as_str()
            .ok_or(io::ErrorKind::InvalidData)?;
        writeln!(self.journal, "{}", json!(display))?;
        self.journal.sync_data()
    }

    pub fn hibernate(&mut self) -> bool {
        if self.permission.is_some() {
            return false;
        }
        self.adapter.take().is_some()
    }
}
