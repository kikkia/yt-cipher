# yt-cipher

An http api wrapper for [yt-dlp/ejs](https://github.com/yt-dlp/ejs).

# Getting Started

## Lavalink
The absolute easiest way to use this with Lavalink is to just add this to the youtube plugin config
```yaml
plugins:
  youtube:
    remoteCipher:
      url: "https://cipher.kikkia.dev/"
      userAgent: "your_service_name" # Optional
```

## Public instance

You can use the public instance without a password at `https://cipher.kikkia.dev/`. 
I do my best to keep it up and running and decently fast, but I don't guaruntee 100% uptime. Feel free to host it yourself or use the public API.

WARNING: Ratelimit of 10 requests/sec (should be fine up to 1000+ active players). If you have more than 1k players you probably want to host it yourself.

## Hosting yourself

> [!NOTE]
> Right now only the `IAS` script variants consistantly work. It is reccomended to run with the `OVERRIDE_SCRIPT_VARIANT` env var set to `IAS`

### Docker/Docker-compose

The easiest way to host this service is with Docker (NOTE: Default password in the docker-compose.yml is "test")

```bash
git clone https://github.com/kikkia/yt-cipher.git

cd yt-cipher

docker compose up
```

Pre-built images are published for each supported runtime (Deno is the default `:master` tag):
- `ghcr.io/kikkia/yt-cipher:master` / `:deno` (default, compiled Deno binary)
- `ghcr.io/kikkia/yt-cipher:bun` / `:master-bun` (compiled Bun binary)
- `ghcr.io/kikkia/yt-cipher:node` / `:master-node` (Node.js 24)

To build a specific runtime locally:
```bash
docker build --target deno -t yt-cipher:deno .
docker build --target bun -t yt-cipher:bun .
docker build --target node -t yt-cipher:node .
```

To pull the latest image and restart the stack after updates:

Linux/macOS:
```bash
./scripts/update-compose.sh
```

Windows (PowerShell):
```powershell
.\scripts\update-compose.ps1
```

### Running Directly (Deno, Bun, or Node.js)

Clone the repository and fetch the pinned `ejs` dependency:

```bash
git clone https://github.com/kikkia/yt-cipher.git
cd yt-cipher
git clone https://github.com/yt-dlp/ejs.git
cd ejs
git checkout c47fb1b54215afa4f6a3d557ad65bb724022f6ba
cd ..
```

#### Deno (2.x)
```bash
deno install
deno run --allow-net --allow-read --allow-write --allow-env server.ts
```
NOTE: If using an `.env` file then also add the `--env` flag.

#### Bun (1.x)
```bash
bun install
bun run server.ts
```

#### Node.js (24+, or 22.6+ with `--experimental-strip-types`)
```bash
npm install
node server.ts
```

## Authentication

You can optionally set the `API_TOKEN` environment variable in your `docker-compose.yml` file to require a password to access the service.

Requests without a valid `Authorization: <your_token>` header will be rejected if you have a token set.

## Config

Environment Variables:
- `MAX_THREADS` - max # of workers that can handle requests. Default is 1 per thread on the machine or 1 if it can't determine that for some reason. 
- `API_TOKEN` - A required password to access this service
- `PORT` - Port to run the api on, default: `8001`
- `HOST` - Sets the hostname for the HTTP server, default: `0.0.0.0`
- `PREPROCESSED_CACHE_SIZE` - Max size of processed player script cache. Lower to consume less memory. default: `150`
- `IGNORE_SCRIPT_REGION` - When set to `true`, this flag modifies the caching behavior of player scripts to disregard regional differences. If your yt-cipher needs to decipher for multiple regions, this can help with memory usage and response time. Default is `false`.
> [!WARNING]
> While no functional differences have been seen between regional scripts in limited testing, a future YouTube change could break yt-cipher. If you encounter any playback issues, please disable this flag and open an issue.

- `OVERRIDE_PLAYER_ID` - Forces all requests to use a specific YouTube player script ID (eg. 1a2b3c4d).
- `OVERRIDE_PLAYER_VARIANT` - Forces all requests to use a specific player variant. Available variants: `IAS`, `IAS_TCC`, `IAS_TCE`, `ES5`, `ES6`, `TV`, `TV_ES6`, `PHONE`, `EMBED`.
- `METRICS_STALE_TTL_HOURS` - Hours of inactivity after which stale Prometheus series (e.g. rotated `player_id`s and inactive `user_agent`s) are pruned from `/metrics`. Default: `24`. Set to `0` to disable expiry.

## IPv6 Support

To run the server with IPv6, you need to configure the `HOST` environment variable.

- Set `HOST` to `[::]` to bind to all available IPv6 and IPv4 addresses on most modern operating systems.

When accessing the service over IPv6, make sure to use the correct address format. For example, to access the service running on localhost, you would use `http://[::1]:8001/`.

## Lavalink Config

If you are using this with the [youtube-source](https://github.com/lavalink-devs/youtube-source) plugin, please reference the [setup steps](https://github.com/lavalink-devs/youtube-source?tab=readme-ov-file#using-a-remote-cipher-server).

### Timeout issues
If you ever have issues with read timeout errors, you can try upping the http timeouts in your lavalink config
```yaml
lavalink:
  server:
    timeouts:
      connectTimeoutMs: 10000
      connectionRequestTimeoutMs: 10000
      socketTimeoutMs: 10000
```

## API Specification

### `POST /decrypt_signature`

**Request Body:**

```json
{
  "encrypted_signature": "...",
  "n_param": "...",
  "player_url": "..."
}
```

- `encrypted_signature` (string): The encrypted signature from the video stream.
- `n_param` (string): The `n` parameter value.
- `player_url` (string): The URL to the JavaScript player file that contains the decryption logic.

**Successful Response:**

```json
{
  "decrypted_signature": "...",
  "decrypted_n_sig": "..."
}
```

**Example `curl` request:**

```bash
curl -X POST http://localhost:8001/decrypt_signature \
-H "Content-Type: application/json" \
-H "Authorization: your_secret_token" \
-d '{
  "encrypted_signature": "...",
  "n_param": "...",
  "player_url": "https://..."
}'
```

### `POST /get_sts`

Extracts the signature timestamp (`sts`) from a player script.

**Request Body:**

```json
{
  "player_url": "..."
}
```

- `player_url` (string): The URL to the JavaScript player file.

**Successful Response:**

```json
{
  "sts": "some_timestamp"
}
```

**Example `curl` request:**

```bash
curl -X POST http://localhost:8001/get_sts \
-H "Content-Type: application/json" \
-H "Authorization: your_secret_token" \
-d '{
  "player_url": "https://..."
}'
```


### `POST /resolve_url`

Resolves a raw stream URL by handling the signature and n-parameter decryption, returning a fully constructed and ready-to-use playback URL.

**Request Body:**

```json
{
  "stream_url": "...",
  "player_url": "...",
  "encrypted_signature": "...",
  "signature_key": "...",
  "n_param": "..."
}
```

- `stream_url` (string): The initial stream URL (not video url).
- `player_url` (string): The URL to the JavaScript player file.
- `encrypted_signature` (string): The encrypted signature value.
- `signature_key` (string, optional): The query parameter key to use for the decrypted signature in the final URL. Defaults to `sig`.
- `n_param` (string, optional): The `n` parameter value. If not provided, it will be extracted from the `stream_url`.

**Successful Response:**

```json
{
  "resolved_url": "..."
}
```
