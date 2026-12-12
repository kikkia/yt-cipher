import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { test } from "node:test";

const API_TOKEN = "integration-test-token";
const PLAYER_ID = "abcd1234";
const PLAYER_URL = `https://www.youtube.com/s/player/${PLAYER_ID}/player_ias.vflset/en_US/base.js`;

const SYNTHETIC_PLAYER_SCRIPT = `(function() {
  var _meta = { signatureTimestamp:20123 };
  function FakeUrl(rawUrl, sigKey, sigVal) {
    this._params = new Map();
    if (sigKey && sigVal !== undefined) {
      this._params.set(sigKey, sigVal);
    }
  }
  FakeUrl.prototype.get = function(k) { return this._params.get(k); };
  FakeUrl.prototype.set = function(k, v) { this._params.set(k, v); };
  FakeUrl.prototype.clone = function() { return this; };
  FakeUrl.prototype.decipher = function() {
    var s = this._params.get("s");
    if (s) {
      this._params.set("s", s.split("").reverse().join(""));
    }
    var n = this._params.get("n");
    if (n) {
      this._params.set("n", "solved_" + n.split("").reverse().join(""));
    }
  };
  function makeUrl(rawUrl, sigKey, sigVal) {
    var u = new FakeUrl(rawUrl, sigKey, sigVal);
    u.set("alr", "yes");
    return u;
  }
}).call(this);
`;

async function sha256Hex(input: string): Promise<string> {
    const hashBuffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function getFreePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.unref();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address() as AddressInfo;
            server.close((err) => {
                if (err) reject(err);
                else resolve(addr.port);
            });
        });
    });
}

function resolveDenoDir(): string | undefined {
    const explicit = process.env.DENO_DIR;
    if (explicit) return explicit;
    const xdgCache = process.env.XDG_CACHE_HOME;
    if (xdgCache) return join(xdgCache, "deno");
    const home = process.env.HOME ?? process.env.USERPROFILE;
    if (home) return join(home, ".cache", "deno");
    return undefined;
}

async function waitForServer(
    baseUrl: string,
    child: ChildProcess,
    stderrChunks: string[],
    timeoutMs = 15_000,
): Promise<void> {
    const exitState: { code: number | null; signal: string | null; exited: boolean } = {
        code: null,
        signal: null,
        exited: false,
    };
    child.once("exit", (code, signal) => {
        exitState.code = code;
        exitState.signal = signal;
        exitState.exited = true;
    });

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (exitState.exited) {
            throw new Error(
                `Server exited early (code=${exitState.code}, signal=${exitState.signal}):\n${stderrChunks.join("")}`,
            );
        }
        try {
            const res = await fetch(`${baseUrl}/metrics`);
            await res.body?.cancel();
            if (res.ok) return;
        } catch {
            // Server not listening yet.
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`Server at ${baseUrl} did not become ready within ${timeoutMs}ms`);
}

function getServerCommand(): { command: string; args: string[] } {
    if ("Deno" in globalThis) {
        return {
            command: "deno",
            args: [
                "run",
                "--no-lock",
                "--allow-net",
                "--allow-read",
                "--allow-write",
                "--allow-env",
                "server.ts",
            ],
        };
    }
    if ("Bun" in globalThis) {
        return {
            command: process.execPath,
            args: ["run", "server.ts"],
        };
    }
    const execArgs = process.execArgv.filter((arg) => arg !== "--test");
    return {
        command: process.execPath,
        args: [...execArgs, "server.ts"],
    };
}

test("server integration test covers all endpoints, auth, validation, and metrics", async () => {
    const tempCacheHome = await mkdtemp(join(tmpdir(), "yt-cipher-integration-"));
    const cacheDir = join(tempCacheHome, "yt-cipher", "player_cache");
    await mkdir(cacheDir, { recursive: true });

    const cacheKey = await sha256Hex(PLAYER_URL);
    await writeFile(join(cacheDir, `${cacheKey}.js`), SYNTHETIC_PLAYER_SCRIPT, "utf-8");

    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const denoDir = resolveDenoDir();

    const env: Record<string, string | undefined> = {
        ...process.env,
        HOST: "127.0.0.1",
        PORT: String(port),
        API_TOKEN,
        MAX_THREADS: "2",
        XDG_CACHE_HOME: tempCacheHome,
        OVERRIDE_PLAYER_ID: "",
        OVERRIDE_PLAYER_VARIANT: "",
        IGNORE_SCRIPT_REGION: "false",
    };
    if (denoDir) {
        env.DENO_DIR = denoDir;
    }

    const stderrChunks: string[] = [];
    const { command, args } = getServerCommand();
    const child = spawn(command, args, {
        env,
        stdio: ["ignore", "ignore", "pipe"],
    });
    child.stderr?.on("data", (chunk: Uint8Array) => {
        stderrChunks.push(new TextDecoder().decode(chunk));
    });

    try {
        await waitForServer(baseUrl, child, stderrChunks);

        // GET / serves homepage HTML without auth
        {
            const res = await fetch(`${baseUrl}/`);
            assert.equal(res.status, 200);
            assert.ok(res.headers.get("content-type")?.includes("text/html"), "expected text/html");
            const body = await res.text();
            assert.ok(body.length > 0, "expected non-empty index.html");
        }

        // GET /swagger.yaml serves OpenAPI spec without auth
        {
            const res = await fetch(`${baseUrl}/swagger.yaml`);
            assert.equal(res.status, 200);
            assert.ok(res.headers.get("content-type")?.includes("application/yaml"), "expected application/yaml");
            const body = await res.text();
            assert.ok(body.includes("openapi:"), "expected openapi header in swagger.yaml");
        }

        // Rejects missing and invalid API tokens with 401
        {
            const missingRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assert.equal(missingRes.status, 401);
            const missingBody = await missingRes.json();
            assert.equal(missingBody.error, "Missing API token");

            const invalidRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": "wrong-token",
                },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assert.equal(invalidRes.status, 401);
            const invalidBody = await invalidRes.json();
            assert.equal(invalidBody.error, "Invalid API token");
        }

        // Returns 404 for unknown endpoints and 400 for invalid payloads
        {
            const notFoundRes = await fetch(`${baseUrl}/unknown`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: "{}",
            });
            assert.equal(notFoundRes.status, 404);
            assert.equal((await notFoundRes.json()).error, "Not Found");

            const badJsonRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: "{not-json",
            });
            assert.equal(badJsonRes.status, 400);
            assert.equal((await badJsonRes.json()).error, "Invalid JSON body");

            const missingFieldRes = await fetch(`${baseUrl}/resolve_url`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assert.equal(missingFieldRes.status, 400);
            assert.ok((await missingFieldRes.json()).error.includes("stream_url"), "expected missing stream_url error");

            const badPlayerRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: JSON.stringify({ player_url: "https://www.youtube.com/not-a-player" }),
            });
            assert.equal(badPlayerRes.status, 400);
            assert.ok((await badPlayerRes.json()).error.includes("Player script error"), "expected player script error");
        }

        // POST /get_sts extracts sts and caches subsequent requests
        {
            const firstRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                    "User-Agent": "integration-suite/1.0",
                },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assert.equal(firstRes.status, 200);
            assert.equal(firstRes.headers.get("x-cache-hit"), "false");
            assert.equal((await firstRes.json()).sts, "20123");

            const secondRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                    "User-Agent": "integration-suite/1.0",
                },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assert.equal(secondRes.status, 200);
            assert.equal(secondRes.headers.get("x-cache-hit"), "true");
            assert.equal((await secondRes.json()).sts, "20123");
        }

        // POST /decrypt_signature preprocesses player in worker pool and solves sig and n
        {
            const payload = {
                player_url: PLAYER_URL,
                encrypted_signature: "hello_sig",
                n_param: "abc123",
            };

            const firstRes = await fetch(`${baseUrl}/decrypt_signature`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                    "User-Agent": "integration-suite/1.0",
                },
                body: JSON.stringify(payload),
            });
            assert.equal(firstRes.status, 200);
            const firstBody = await firstRes.json();
            assert.equal(firstBody.decrypted_signature, "gis_olleh");
            assert.equal(firstBody.decrypted_n_sig, "solved_321cba");

            const secondRes = await fetch(`${baseUrl}/decrypt_signature`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: JSON.stringify(payload),
            });
            assert.equal(secondRes.status, 200);
            const secondBody = await secondRes.json();
            assert.equal(secondBody.decrypted_signature, "gis_olleh");
            assert.equal(secondBody.decrypted_n_sig, "solved_321cba");
        }

        // POST /resolve_url decrypts signature and n param on stream URL
        {
            const res = await fetch(`${baseUrl}/resolve_url`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: JSON.stringify({
                    player_url: PLAYER_URL,
                    stream_url: "https://rr1---sn.googlevideo.com/videoplayback?n=xyz987&sp=sig&s=old_sig",
                    encrypted_signature: "my_sig",
                }),
            });
            assert.equal(res.status, 200);
            const { resolved_url } = await res.json();
            const parsed = new URL(resolved_url);
            assert.equal(parsed.searchParams.get("sig"), "gis_ym");
            assert.equal(parsed.searchParams.get("n"), "solved_789zyx");
            assert.equal(parsed.searchParams.get("s"), null);

            const customRes = await fetch(`${baseUrl}/resolve_url`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: JSON.stringify({
                    player_url: PLAYER_URL,
                    stream_url: "https://rr1---sn.googlevideo.com/videoplayback?s=old_sig",
                    encrypted_signature: "custom",
                    signature_key: "lsig",
                    n_param: "override",
                }),
            });
            assert.equal(customRes.status, 200);
            const customParsed = new URL((await customRes.json()).resolved_url);
            assert.equal(customParsed.searchParams.get("lsig"), "motsuc");
            assert.equal(customParsed.searchParams.get("n"), "solved_edirrevo");
            assert.equal(customParsed.searchParams.get("s"), null);
        }

        // GET /metrics reports recorded requests, responses, and cache sizes
        {
            const res = await fetch(`${baseUrl}/metrics`);
            assert.equal(res.status, 200);
            const text = await res.text();
            assert.ok(text.includes(`http_requests_total{pathname="/decrypt_signature",player_id="${PLAYER_ID}",player_type="IAS"} 2`), "expected decrypt_signature request counter");
            assert.ok(text.includes(`http_responses_total{pathname="/get_sts",status="200",player_id="${PLAYER_ID}",player_type="IAS"} 2`), "expected get_sts 200 counter");
            assert.ok(text.includes(`http_requests_by_user_agent_total{user_agent="integration-suite/1.0"} 3`), "expected user agent counter");
            assert.ok(text.includes(`cache_size{cache_name="player"} 1`), "expected player cache gauge");
            assert.ok(text.includes(`cache_size{cache_name="preprocessed"} 1`), "expected preprocessed cache gauge");
            assert.ok(text.includes(`cache_size{cache_name="solver"} 1`), "expected solver cache gauge");
            assert.ok(text.includes(`cache_size{cache_name="sts"} 1`), "expected sts cache gauge");
        }
    } finally {
        if (child.exitCode === null && child.signalCode === null) {
            const exited = new Promise<void>((resolve) => {
                child.once("exit", () => resolve());
            });
            child.kill("SIGTERM");
            await exited;
        }
        await rm(tempCacheHome, { recursive: true, force: true }).catch(() => {});
    }
});
