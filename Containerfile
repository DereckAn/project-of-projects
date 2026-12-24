# Multi-stage build: web app, Rust binaries, then a small runtime with gh, git and bun.

FROM docker.io/oven/bun:1 AS web
WORKDIR /src/web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
RUN bun run build

FROM docker.io/library/rust:1-slim-trixie AS rust
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates/ crates/
RUN cargo build --release -p server -p mcp

FROM docker.io/library/debian:trixie-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git gh \
 && rm -rf /var/lib/apt/lists/*
COPY --from=docker.io/oven/bun:1-slim /usr/local/bin/bun /usr/local/bin/bun
COPY --from=rust /src/target/release/server /src/target/release/mcp /usr/local/bin/
COPY --from=web /src/web/dist /app/web/dist

# The server looks for web/dist under its working directory.
WORKDIR /app
ENV POP_HOST=0.0.0.0 \
    POP_DATA_DIR=/data \
    POP_CLONE_DIR=/cache/clones
EXPOSE 4321
# `docker run ... <image> mcp` runs the MCP server instead.
CMD ["server"]
