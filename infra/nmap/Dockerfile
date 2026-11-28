# Nmap for the development worker on Windows/macOS, where Nmap usually isn't installed.
# Same packages as apps/worker/Dockerfile. Build: npm run nmap:build. Used when NMAP_DOCKER_IMAGE=tanaw-nmap:local.
FROM alpine:3.20
# nmap-scripts holds nse_main.lua, which -sV needs even without --script.
RUN apk add --no-cache nmap nmap-scripts
# Unprivileged: Nmap falls back to a TCP connect scan, which is all the worker asks for.
USER nobody
ENTRYPOINT ["nmap"]
