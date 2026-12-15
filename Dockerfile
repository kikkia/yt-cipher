ARG EJS_REPO=https://github.com/kikkia/ejs.git
ARG EJS_COMMIT=5c66ee48f345b8b47d6ecb26c578e38386fed27f

FROM alpine/git:latest AS ejs-src
ARG EJS_REPO
ARG EJS_COMMIT
WORKDIR /work
RUN git init ejs && \
    cd ejs && \
    git remote add origin "$EJS_REPO" && \
    git fetch --depth 1 origin "$EJS_COMMIT" && \
    git checkout --detach FETCH_HEAD && \
    rm -rf .git node_modules

FROM oven/bun:1-debian AS bun-builder
WORKDIR /usr/src/app
COPY package.json ./
RUN bun install --production
COPY --from=ejs-src /work/ejs ./ejs
COPY server.ts worker.ts ./
COPY src ./src
COPY docs ./docs
RUN bun build --compile server.ts worker.ts --outfile server && \
    mkdir -p /usr/src/app/.cache

FROM gcr.io/distroless/cc-debian12 AS bun
WORKDIR /app
ENV XDG_CACHE_HOME=/app/.cache
COPY --from=bun-builder /usr/src/app/server /app/server
COPY --from=bun-builder --chown=nonroot:nonroot /usr/src/app/.cache /app/.cache
COPY --from=bun-builder --chown=nonroot:nonroot /usr/src/app/docs /app/docs
USER nonroot
EXPOSE 8001
ENTRYPOINT ["/app/server"]

FROM node:24-bookworm-slim AS node-builder
WORKDIR /usr/src/app
COPY package.json ./
RUN npm install --omit=dev && \
    mkdir -p /usr/src/app/.cache

FROM gcr.io/distroless/cc-debian12 AS node
WORKDIR /app
ENV XDG_CACHE_HOME=/app/.cache
COPY --from=node-builder /usr/local/bin/node /usr/local/bin/node
COPY --from=node-builder /usr/src/app/node_modules /app/node_modules
COPY --from=ejs-src /work/ejs/src /app/ejs/src
COPY package.json server.ts worker.ts /app/
COPY src /app/src
COPY --chown=nonroot:nonroot docs /app/docs
COPY --from=node-builder --chown=nonroot:nonroot /usr/src/app/.cache /app/.cache
USER nonroot
EXPOSE 8001
ENTRYPOINT ["/usr/local/bin/node", "server.ts"]

FROM denoland/deno:latest AS deno-builder
WORKDIR /usr/src/app
COPY package.json ./
RUN deno install
COPY --from=ejs-src /work/ejs ./ejs
COPY server.ts worker.ts ./
COPY src ./src
COPY docs ./docs
RUN deno compile \
    --no-check \
    --output server \
    --allow-net --allow-read --allow-write --allow-env \
    --include worker.ts \
    server.ts && \
    mkdir -p /usr/src/app/.cache

# Default final stage remains Deno so `docker build .` preserves existing behavior.
FROM gcr.io/distroless/cc-debian12 AS deno
WORKDIR /app
ENV XDG_CACHE_HOME=/app/.cache
COPY --from=deno-builder /usr/src/app/server /app/server
COPY --from=deno-builder --chown=nonroot:nonroot /usr/src/app/.cache /app/.cache
COPY --from=deno-builder --chown=nonroot:nonroot /usr/src/app/docs /app/docs
USER nonroot
EXPOSE 8001
ENTRYPOINT ["/app/server"]
