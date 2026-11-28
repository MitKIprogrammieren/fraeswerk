# Fräswerk als Web-App (Werk auf dem NUC)
# 1) Oberfläche + CAM-Kern
FROM node:22-bookworm AS seite
WORKDIR /bau
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN bash scripts/kiri-holen.sh && npm run build

# 2) Server
FROM rust:1-bookworm AS server
WORKDIR /bau
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY server ./server
COPY src-tauri/Cargo.toml ./src-tauri/Cargo.toml
RUN mkdir -p src-tauri/src && echo "fn main() {}" > src-tauri/src/main.rs && touch src-tauri/src/lib.rs \
 && cargo build --release -p fraeswerk-server

# 3) Laufzeit
FROM debian:bookworm-slim
WORKDIR /app
COPY --from=server /bau/target/release/fraeswerk-server /app/fraeswerk-server
COPY --from=seite /bau/dist /app/dist
ENV PORT=8071 FRAESWERK_SEITE=/app/dist TZ=Europe/Berlin
EXPOSE 8071
HEALTHCHECK --interval=30s --timeout=5s CMD ["/app/fraeswerk-server", "gesund"]
CMD ["/app/fraeswerk-server"]
