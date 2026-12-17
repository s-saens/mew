use mew_supervisor_trial::Supervisor;
use std::{env, fs::OpenOptions, io, process::Command};

fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let mut adapter = Command::new(args.next().expect("Node executable"));
    adapter.arg(args.next().expect("ACP adapter"));
    let journal = OpenOptions::new()
        .read(true)
        .append(true)
        .create_new(true)
        .open("fixture.journal")?;
    let mut owner = Supervisor::open(journal)?;
    owner.initialize_only(&mut adapter)?;
    println!("ready");
    io::stdin().read_line(&mut String::new())?;
    assert!(owner.hibernate());
    Ok(())
}
