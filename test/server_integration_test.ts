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

function assert(condition: unknown, msg: string): asserts condition {
    if (!condition) {
        throw new Error(`Assertion failed: ${msg}`);
    }
}

function assertEquals<T>(actual: T, expected: T, msg?: string): void {
    if (actual !== expected) {
        throw new Error(`${msg ? msg + ": " : ""}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

async function sha256Hex(input: string): Promise<string> {
    const hashBuffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function getFreePort(): number {
    const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
    const { port } = listener.addr as Deno.NetAddr;
    listener.close();
    return port;
}

async function waitForServer(
    baseUrl: string,
    child: Deno.ChildProcess,
    timeoutMs = 15_000,
): Promise<void> {
    const exitState: { status: Deno.CommandStatus | null } = { status: null };
    child.status.then((status) => {
        exitState.status = status;
    }).catch(() => {});

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (exitState.status !== null) {
            const stderr = await new Response(child.stderr).text().catch(() => "");
            throw new Error(`Server exited early with code ${exitState.status.code}:\n${stderr}`);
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

function resolveDenoDir(): string | undefined {
    const explicit = Deno.env.get("DENO_DIR");
    if (explicit) return explicit;
    const xdgCache = Deno.env.get("XDG_CACHE_HOME");
    if (xdgCache) return `${xdgCache}/deno`;
    const home = Deno.env.get("HOME") ?? Deno.env.get("USERPROFILE");
    if (home) return `${home}/.cache/deno`;
    return undefined;
}

Deno.test("server integration test covers all endpoints, auth, validation, and metrics", async (t) => {
    const tempCacheHome = await Deno.makeTempDir({ prefix: "yt-cipher-integration-" });
    const cacheDir = `${tempCacheHome}/yt-cipher/player_cache`;
    await Deno.mkdir(cacheDir, { recursive: true });

    const cacheKey = await sha256Hex(PLAYER_URL);
    await Deno.writeTextFile(`${cacheDir}/${cacheKey}.js`, SYNTHETIC_PLAYER_SCRIPT);

    const port = getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const denoDir = resolveDenoDir();

    const env: Record<string, string> = {
        ...Deno.env.toObject(),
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

    const command = new Deno.Command(Deno.execPath(), {
        args: [
            "run",
            "--allow-net",
            "--allow-read",
            "--allow-write",
            "--allow-env",
            "server.ts",
        ],
        env,
        stdout: "null",
        stderr: "piped",
    });

    const child = command.spawn();

    try {
        await waitForServer(baseUrl, child);

        await t.step("GET / serves homepage HTML without auth", async () => {
            const res = await fetch(`${baseUrl}/`);
            assertEquals(res.status, 200);
            assert(res.headers.get("content-type")?.includes("text/html"), "expected text/html");
            const body = await res.text();
            assert(body.length > 0, "expected non-empty index.html");
        });

        await t.step("GET /swagger.yaml serves OpenAPI spec without auth", async () => {
            const res = await fetch(`${baseUrl}/swagger.yaml`);
            assertEquals(res.status, 200);
            assert(res.headers.get("content-type")?.includes("application/yaml"), "expected application/yaml");
            const body = await res.text();
            assert(body.includes("openapi:"), "expected openapi header in swagger.yaml");
        });

        await t.step("rejects missing and invalid API tokens with 401", async () => {
            const missingRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assertEquals(missingRes.status, 401);
            const missingBody = await missingRes.json();
            assertEquals(missingBody.error, "Missing API token");

            const invalidRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": "wrong-token",
                },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assertEquals(invalidRes.status, 401);
            const invalidBody = await invalidRes.json();
            assertEquals(invalidBody.error, "Invalid API token");
        });

        await t.step("returns 404 for unknown endpoints and 400 for invalid payloads", async () => {
            const notFoundRes = await fetch(`${baseUrl}/unknown`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: "{}",
            });
            assertEquals(notFoundRes.status, 404);
            assertEquals((await notFoundRes.json()).error, "Not Found");

            const badJsonRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: "{not-json",
            });
            assertEquals(badJsonRes.status, 400);
            assertEquals((await badJsonRes.json()).error, "Invalid JSON body");

            const missingFieldRes = await fetch(`${baseUrl}/resolve_url`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assertEquals(missingFieldRes.status, 400);
            assert((await missingFieldRes.json()).error.includes("stream_url"), "expected missing stream_url error");

            const badPlayerRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: JSON.stringify({ player_url: "https://www.youtube.com/not-a-player" }),
            });
            assertEquals(badPlayerRes.status, 400);
            assert((await badPlayerRes.json()).error.includes("Player script error"), "expected player script error");
        });

        await t.step("POST /get_sts extracts sts and caches subsequent requests", async () => {
            const firstRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                    "User-Agent": "integration-suite/1.0",
                },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assertEquals(firstRes.status, 200);
            assertEquals(firstRes.headers.get("x-cache-hit"), "false");
            assertEquals((await firstRes.json()).sts, "20123");

            const secondRes = await fetch(`${baseUrl}/get_sts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                    "User-Agent": "integration-suite/1.0",
                },
                body: JSON.stringify({ player_url: PLAYER_URL }),
            });
            assertEquals(secondRes.status, 200);
            assertEquals(secondRes.headers.get("x-cache-hit"), "true");
            assertEquals((await secondRes.json()).sts, "20123");
        });

        await t.step("POST /decrypt_signature preprocesses player in worker pool and solves sig and n", async () => {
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
            assertEquals(firstRes.status, 200);
            const firstBody = await firstRes.json();
            assertEquals(firstBody.decrypted_signature, "gis_olleh");
            assertEquals(firstBody.decrypted_n_sig, "solved_321cba");

            // Second call should hit the in-memory solver cache cleanly
            const secondRes = await fetch(`${baseUrl}/decrypt_signature`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": API_TOKEN,
                },
                body: JSON.stringify(payload),
            });
            assertEquals(secondRes.status, 200);
            const secondBody = await secondRes.json();
            assertEquals(secondBody.decrypted_signature, "gis_olleh");
            assertEquals(secondBody.decrypted_n_sig, "solved_321cba");
        });

        await t.step("POST /resolve_url decrypts signature and n param on stream URL", async () => {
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
            assertEquals(res.status, 200);
            const { resolved_url } = await res.json();
            const parsed = new URL(resolved_url);
            assertEquals(parsed.searchParams.get("sig"), "gis_ym");
            assertEquals(parsed.searchParams.get("n"), "solved_789zyx");
            assertEquals(parsed.searchParams.get("s"), null);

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
            assertEquals(customRes.status, 200);
            const customParsed = new URL((await customRes.json()).resolved_url);
            assertEquals(customParsed.searchParams.get("lsig"), "motsuc");
            assertEquals(customParsed.searchParams.get("n"), "solved_edirrevo");
            assertEquals(customParsed.searchParams.get("s"), null);
        });

        await t.step("GET /metrics reports recorded requests, responses, and cache sizes", async () => {
            const res = await fetch(`${baseUrl}/metrics`);
            assertEquals(res.status, 200);
            const text = await res.text();
            assert(text.includes(`http_requests_total{pathname="/decrypt_signature",player_id="${PLAYER_ID}",player_type="IAS"} 2`), "expected decrypt_signature request counter");
            assert(text.includes(`http_responses_total{pathname="/get_sts",status="200",player_id="${PLAYER_ID}",player_type="IAS"} 2`), "expected get_sts 200 counter");
            assert(text.includes(`http_requests_by_user_agent_total{user_agent="integration-suite/1.0"} 3`), "expected user agent counter");
            assert(text.includes(`cache_size{cache_name="player"} 1`), "expected player cache gauge");
            assert(text.includes(`cache_size{cache_name="preprocessed"} 1`), "expected preprocessed cache gauge");
            assert(text.includes(`cache_size{cache_name="solver"} 1`), "expected solver cache gauge");
            assert(text.includes(`cache_size{cache_name="sts"} 1`), "expected sts cache gauge");
        });
    } finally {
        try {
            child.kill("SIGTERM");
        } catch {
            // Process may already have exited.
        }
        await child.stderr.cancel().catch(() => {});
        await child.status.catch(() => {});
        await Deno.remove(tempCacheHome, { recursive: true }).catch(() => {});
    }
});
