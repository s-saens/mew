//! Mutual HMAC-SHA256 authentication matching `server/platform/common/ipc-auth.cjs`.

use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::time::Duration;

pub const PROTOCOL: &str = "mew-private-ipc-1";
const MAX_AUTH_FRAME_BYTES: usize = 4096;
const AUTH_TIMEOUT: Duration = Duration::from_secs(5);

pub fn key_file(dir: &Path) -> std::path::PathBuf {
    dir.join(".ipc-key")
}

/// Loads or creates `<dir>/.ipc-key` (64 lowercase hex chars, mode 0600, symlink rejected).
pub fn load_or_create_key(dir: &Path, create: bool) -> io::Result<String> {
    fs::create_dir_all(dir)?;
    let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    let path = key_file(dir);

    if create {
        let random = random_hex(32)?;
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
        {
            Ok(mut file) => {
                file.write_all(random.as_bytes())?;
                file.sync_data()?;
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
            Err(err) => return Err(err),
        }
    }

    let meta = fs::symlink_metadata(&path)?;
    if meta.file_type().is_symlink() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid private IPC key",
        ));
    }
    let key = fs::read_to_string(&path)?;
    if !is_hex_64(&key) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid private IPC key",
        ));
    }
    Ok(key)
}

pub fn random_hex(byte_len: usize) -> io::Result<String> {
    let mut buf = vec![0u8; byte_len];
    File::open("/dev/urandom")?.read_exact(&mut buf)?;
    Ok(to_hex(&buf))
}

pub fn hmac_sha256_hex(key: &[u8], message: &[u8]) -> String {
    const BLOCK: usize = 64;
    let mut k_pad = [0u8; BLOCK];
    if key.len() > BLOCK {
        let hashed = Sha256::digest(key);
        k_pad[..hashed.len()].copy_from_slice(&hashed);
    } else {
        k_pad[..key.len()].copy_from_slice(key);
    }

    let mut ipad = [0x36u8; BLOCK];
    let mut opad = [0x5cu8; BLOCK];
    for i in 0..BLOCK {
        ipad[i] ^= k_pad[i];
        opad[i] ^= k_pad[i];
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(message);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_hash);
    to_hex(&outer.finalize())
}

pub fn compute_proof(key: &str, role: &str, endpoint: &str, nonce: &str) -> String {
    let payload = serde_json::to_string(&json!([role, endpoint, nonce]))
        .expect("serializing string tuple cannot fail");
    hmac_sha256_hex(key.as_bytes(), payload.as_bytes())
}

pub fn constant_time_hex_eq(actual: &str, expected: &str) -> bool {
    if !is_hex_64(actual) || !is_hex_64(expected) {
        return false;
    }
    let mut diff = 0u8;
    for (a, b) in actual.bytes().zip(expected.bytes()) {
        diff |= a ^ b;
    }
    diff == 0
}

pub fn is_hex_64(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn read_auth_frame(stream: &mut UnixStream) -> io::Result<Value> {
    let mut buf = Vec::with_capacity(256);
    let mut byte = [0u8; 1];
    loop {
        if buf.len() > MAX_AUTH_FRAME_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Private IPC authentication frame too large",
            ));
        }
        let n = stream.read(&mut byte)?;
        if n == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "Private IPC closed during authentication",
            ));
        }
        if byte[0] == b'\n' {
            break;
        }
        buf.push(byte[0]);
    }
    serde_json::from_slice(&buf).map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))
}

/// Performs server-side `mew-private-ipc-1` challenge-response on a freshly accepted socket.
pub fn accept_handshake(stream: &mut UnixStream, endpoint: &str, key: &str) -> io::Result<()> {
    let prev_read = stream.read_timeout()?;
    let prev_write = stream.write_timeout()?;
    stream.set_read_timeout(Some(AUTH_TIMEOUT))?;
    stream.set_write_timeout(Some(AUTH_TIMEOUT))?;

    let result = (|| {
        let nonce = random_hex(32)?;
        let challenge = json!({
            "protocol": PROTOCOL,
            "nonce": nonce,
            "proof": compute_proof(key, "server", endpoint, &nonce),
        });
        writeln!(stream, "{challenge}")?;
        stream.flush()?;

        let reply = read_auth_frame(stream)?;
        let reply_nonce = reply.get("nonce").and_then(Value::as_str).unwrap_or("");
        let reply_proof = reply.get("proof").and_then(Value::as_str).unwrap_or("");
        let expected = compute_proof(key, "client", endpoint, &nonce);
        if reply_nonce != nonce || !constant_time_hex_eq(reply_proof, &expected) {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Private IPC authentication failed",
            ));
        }
        Ok(())
    })();

    let _ = stream.set_read_timeout(prev_read);
    let _ = stream.set_write_timeout(prev_write);
    result
}

/// Performs client-side `mew-private-ipc-1` handshake (used by Rust integration tests).
pub fn connect_handshake(stream: &mut UnixStream, endpoint: &str, key: &str) -> io::Result<()> {
    let prev_read = stream.read_timeout()?;
    let prev_write = stream.write_timeout()?;
    stream.set_read_timeout(Some(AUTH_TIMEOUT))?;
    stream.set_write_timeout(Some(AUTH_TIMEOUT))?;

    let result = (|| {
        let frame = read_auth_frame(stream)?;
        let protocol = frame.get("protocol").and_then(Value::as_str).unwrap_or("");
        let nonce = frame.get("nonce").and_then(Value::as_str).unwrap_or("");
        let proof = frame.get("proof").and_then(Value::as_str).unwrap_or("");
        let expected = compute_proof(key, "server", endpoint, nonce);
        if protocol != PROTOCOL || !is_hex_64(nonce) || !constant_time_hex_eq(proof, &expected) {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "Private IPC server authentication failed",
            ));
        }
        let reply = json!({
            "nonce": nonce,
            "proof": compute_proof(key, "client", endpoint, nonce),
        });
        writeln!(stream, "{reply}")?;
        stream.flush()?;
        Ok(())
    })();

    let _ = stream.set_read_timeout(prev_read);
    let _ = stream.set_write_timeout(prev_write);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hmac_matches_rfc4231_case_2() {
        let digest = hmac_sha256_hex(b"Jefe", b"what do ya want for nothing?");
        assert_eq!(
            digest,
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn proof_matches_node_json_tuple_format() {
        let key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        let nonce = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
        let p = compute_proof(key, "server", "/tmp/a.sock", nonce);
        assert!(is_hex_64(&p));
        let manual = hmac_sha256_hex(
            key.as_bytes(),
            format!(r#"["server","/tmp/a.sock","{nonce}"]"#).as_bytes(),
        );
        assert_eq!(p, manual);
        assert!(constant_time_hex_eq(&p, &manual));
        assert!(!constant_time_hex_eq(&p, key));
    }
}
