//! Prints every repo you own: `cargo run -p pop-core --example repos`

#[tokio::main]
async fn main() {
    match pop_core::gh::repo_names().await {
        Ok(names) => {
            for name in &names {
                println!("{name}");
            }
            eprintln!("{} repos", names.len());
        }
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}
