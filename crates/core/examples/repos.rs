//! Prints every repo you own: `cargo run -p pop-core --example repos`

#[tokio::main]
async fn main() {
    match pop_core::gh::repos().await {
        Ok(repos) => {
            for r in &repos {
                let mark = if r.initialized { "init" } else { "    " };
                println!("{mark}  {}", r.name_with_owner);
            }
            let init = repos.iter().filter(|r| r.initialized).count();
            eprintln!("{} repos, {init} initialized", repos.len());
        }
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
