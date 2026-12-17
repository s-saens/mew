use mew_supervisor_trial::Supervisor;
use std::{fs, process::Command};

fn stub() -> Command {
    let mut command = Command::new("node");
    command.arg("-e").arg(
        r#"
let calls = 0, id = 0
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const request = JSON.parse(line)
  const replies = {
    initialize: () => ({}),
    'session/new': () => ({sessionId:'fixture'}),
    'session/load': () => ({sessionId:request.sessionId}),
    'session/prompt': () => ({permission:++id}),
    approve: () => ({display:'tool '+ ++calls}),
    'session/cancel': () => ({display:'cancelled'}),
  }
  console.log(JSON.stringify(replies[request.method]()))
})
"#,
    );
    command
}

#[test]
fn reconnect_cancel_sleep_and_recover() {
    let file = std::env::temp_dir().join(format!("mew-replay-{}", std::process::id()));
    let journal = fs::OpenOptions::new()
        .read(true)
        .append(true)
        .create_new(true)
        .open(&file)
        .unwrap();
    let reopen = || {
        Supervisor::open(
            fs::OpenOptions::new()
                .read(true)
                .append(true)
                .open(&file)
                .unwrap(),
        )
    };
    let mut host = Supervisor::open(journal).unwrap();
    assert!(reopen().is_err());
    host.wake(&mut stub()).unwrap();
    assert!(host.attach(0).unwrap().is_empty());
    let first = host.prompt().unwrap();
    host.detach();
    assert!(!host.hibernate());
    assert!(host.resolve(&first, true).is_err());
    host.attach(0).unwrap();
    host.resolve(&first, true).unwrap();
    assert!(host.resolve(&first, true).is_err());
    let next = host.prompt().unwrap();
    assert!(host.resolve(&first, true).is_err());
    host.resolve(&next, false).unwrap();
    assert_eq!(host.attach(1).unwrap(), [r#""cancelled""#]);
    assert!(host.hibernate());
    host.wake(&mut stub()).unwrap();
    let abandoned = host.prompt().unwrap();
    assert!(host.resolve(&first, true).is_err());
    drop(host);
    let mut restored = reopen().unwrap();
    restored.wake(&mut stub()).unwrap();
    assert_eq!(
        restored.attach(0).unwrap(),
        [r#""tool 1""#, r#""cancelled""#]
    );
    let current = restored.prompt().unwrap();
    assert!(restored.resolve(&abandoned, true).is_err());
    restored.resolve(&current, false).unwrap();
    drop(restored);
    fs::remove_file(file).unwrap();
}

#[test]
fn initialize_only_checks_the_envelope_and_never_opens_a_session() {
    let file = std::env::temp_dir().join(format!("mew-initialize-{}", std::process::id()));
    let journal = fs::OpenOptions::new()
        .read(true)
        .append(true)
        .create_new(true)
        .open(&file)
        .unwrap();
    let mut owner = Supervisor::open(journal).unwrap();
    for id in [2, 1] {
        let mut adapter = Command::new("node");
        adapter.arg("-e").arg(r#"
          process.stdin.once('data', data => {
            const request = JSON.parse(data)
            if (request.method !== 'initialize' || request.params.protocolVersion !== 1) process.exit(1)
            console.log(JSON.stringify({jsonrpc:'2.0',id:Number(process.argv[1]),
              result:{protocolVersion:1,agentCapabilities:{loadSession:true}}}))
          })
        "#).arg(id.to_string());
        assert_eq!(owner.initialize_only(&mut adapter).is_ok(), id == 1);
    }
    owner.attach(0).unwrap();
    assert!(owner.prompt().is_err());
    assert!(owner.hibernate());
    drop(owner);
    assert_eq!(fs::metadata(&file).unwrap().len(), 0);
    fs::remove_file(file).unwrap();
}
