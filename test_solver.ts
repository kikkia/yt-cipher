import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { describe, test } from "node:test";
import { getFromPrepared, preprocessPlayer } from "./ejs/src/yt/solver/solvers.ts";
import { PlayerScript, PlayerVariant } from "./src/player.ts";

// Players reported breaking across yt-dlp/ejs updates
const BREAKING_PLAYERS = [
    "05a4ffc0",
    "b485e332",
    "b17b74e6",
    "92eef845",
    "fa0822aa",
];

const VARIANTS: PlayerVariant[] = [
    PlayerVariant.IAS,
    PlayerVariant.IAS_TCC,
    PlayerVariant.IAS_TCE,
    PlayerVariant.ES5,
    PlayerVariant.ES6,
    PlayerVariant.TV,
    PlayerVariant.TV_ES6,
    PlayerVariant.PHONE,
];

const TCL_VARIANTS: PlayerVariant[] = [
    PlayerVariant.IAS_TCL,
    PlayerVariant.ES6_TCL,
    PlayerVariant.TV_TCL,
    PlayerVariant.TV_ES6_TCL,
    PlayerVariant.PHONE_TCL,
    PlayerVariant.PLASMA_ES6_TCL,
    PlayerVariant.EMBED_TCL,
    PlayerVariant.EMBED_ES6_TCL,
];

const EJS_VARIANT_NAMES: Partial<Record<PlayerVariant, string>> = {
    [PlayerVariant.IAS]: "main",
    [PlayerVariant.IAS_TCC]: "tcc",
    [PlayerVariant.IAS_TCE]: "tce",
    [PlayerVariant.IAS_TCL]: "tcl",
    [PlayerVariant.ES5]: "es5",
    [PlayerVariant.ES6]: "es6",
    [PlayerVariant.ES6_TCC]: "es6_tcc",
    [PlayerVariant.ES6_TCE]: "es6_tce",
    [PlayerVariant.ES6_TCL]: "es6_tcl",
    [PlayerVariant.TV]: "tv",
    [PlayerVariant.TV_TCC]: "tv_tcc",
    [PlayerVariant.TV_TCE]: "tv_tce",
    [PlayerVariant.TV_TCL]: "tv_tcl",
    [PlayerVariant.TV_ES6]: "tv_es6",
    [PlayerVariant.TV_ES6_TCC]: "tv_es6_tcc",
    [PlayerVariant.TV_ES6_TCE]: "tv_es6_tce",
    [PlayerVariant.TV_ES6_TCL]: "tv_es6_tcl",
    [PlayerVariant.PHONE]: "phone",
    [PlayerVariant.PHONE_TCC]: "phone_tcc",
    [PlayerVariant.PHONE_TCE]: "phone_tce",
    [PlayerVariant.PHONE_TCL]: "phone_tcl",
    [PlayerVariant.PLASMA_ES6]: "plasma_es6",
    [PlayerVariant.PLASMA_ES6_TCC]: "plasma_es6_tcc",
    [PlayerVariant.PLASMA_ES6_TCE]: "plasma_es6_tce",
    [PlayerVariant.PLASMA_ES6_TCL]: "plasma_es6_tcl",
    [PlayerVariant.EMBED]: "embed",
    [PlayerVariant.EMBED_TCC]: "embed_tcc",
    [PlayerVariant.EMBED_TCE]: "embed_tce",
    [PlayerVariant.EMBED_TCL]: "embed_tcl",
    [PlayerVariant.EMBED_ES6]: "embed_es6",
    [PlayerVariant.EMBED_ES6_TCC]: "embed_es6_tcc",
    [PlayerVariant.EMBED_ES6_TCE]: "embed_es6_tce",
    [PlayerVariant.EMBED_ES6_TCL]: "embed_es6_tcl",
    [PlayerVariant.HOUSE]: "house",
    [PlayerVariant.HOUSE_ES6]: "house_es6",
};

function fromHex(hex: string): string {
    let out = "";
    for (let i = 0; i < hex.length; i += 2) {
        out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    }
    return out;
}

const BYTE_SIG_INPUT = fromHex(
    "000102030405060708090A0B0C0D0E0F101112131415161718191A1B1C1D1E1F" +
    "202122232425262728292A2B2C2D2E2F303132333435363738393A3B3C3D3E3F" +
    "404142434445464748494A4B4C4D4E4F505152535455565758595A5B5C5D5E5F" +
    "606162636465666768696A",
);

type ExpectedVectors = {
    n?: { input: string; expected: string }[];
    sig?: { input: string; expected: string }[];
};

const EXPECTED_TCL_VECTORS: Record<string, ExpectedVectors> = {
    "b485e332": {
        n: [{ input: "rYKKd90cGmViBQaX", expected: "vSwisZogGk3ro4" }],
    },
    "92eef845": {
        n: [{ input: "rYKKd90cGmViBQaX", expected: "Tk5OqnIAYVzPJeT" }],
    },
    "fa0822aa": {
        n: [
            { input: "zyfc6LXJJ_Fc8A16e", expected: "xE5ji0zI5ONvEW" },
            { input: "rYKKd90cGmViBQaX", expected: "wgFuLZwcE1R5G" },
        ],
        sig: [
            {
                input: BYTE_SIG_INPUT,
                expected: fromHex(
                    "456867666564636261605F5E5D5C5B5A595857565554535251504F4E4D4C4B4A" +
                    "494847466944434241403F3E3D3C113A393837363534333231302F2E2D2C2B2A" +
                    "292827262524232221201F1E1D1C1B1A191817161514131202100F0E0D0C0B0A" +
                    "090807060504",
                ),
            },
        ],
    },
};

const SAMPLE_N = "zyfc6LXJJ_Fc8A16e";
const SAMPLE_SIG = "GJfQdSswRgIhAOXssbbKYmoLtN8NkbnqZ-y_JiPAnmhaLG2c79kb8BAlAiEAy01T8bzhq5txK6CKaEr27cVdmDw8ZWU1D8fPRMiERkQ==";

const EXPECTED_VECTORS: Record<string, ExpectedVectors> = {
    "05a4ffc0": {
        n: [
            { input: "zyfc6LXJJ_Fc8A16e", expected: "E6D9M3x4irRUjQ" },
            { input: "urAtKdZDQ_49CNnoM", expected: "xn3bLr-jLoyXLw" },
            { input: "HgPp0e5U6Rhfmwvzc", expected: "YjxvbUzUN8UHrw" },
        ],
    },
    "92eef845": {
        n: [
            { input: "rYKKd90cGmViBQaX", expected: "3tU2ya-IJqhNt" },
        ],
        sig: [
            {
                input: BYTE_SIG_INPUT,
                expected: fromHex(
                    "5D6564636261605F5E445C5B5A595857565554535251504F4E4D4C4B4A494847" +
                    "464566434241403F3E3D3C3B3A393837363500333231302F692D2C2B2A292827" +
                    "262524232221201F1E1D1C1B1A191817161514131211100F0E0D0C0B0A090807" +
                    "06050403020134",
                ),
            },
        ],
    },
    "fa0822aa": {
        n: [
            { input: "zyfc6LXJJ_Fc8A16e", expected: "zf2uKxeKcoml5_T" },
            { input: "rYKKd90cGmViBQaX", expected: "GxajUFDjcEjtlc" },
        ],
        sig: [
            {
                input: BYTE_SIG_INPUT,
                expected: fromHex(
                    "696867666564636261605F5E5D5C5B5A595857565554535251504F4E4D4C4B4A" +
                    "494847464544434241403F003D3C3B3A393837363534333231302F2E2D2C2B2A" +
                    "292827262524232221201F1E1D1C1B1A191817161514131211100F0E0D0C0B0A" +
                    "090807060504030201",
                ),
            },
        ],
    },
};

const CACHE_DIR = join(
    process.env.XDG_CACHE_HOME || join(process.env.HOME || "/tmp", ".cache"),
    "yt-cipher",
    "test_players",
);
const EJS_CACHE_DIR = join(import.meta.dirname!, "ejs", "src", "yt", "solver", "test", "players");

function isNotFound(err: unknown): boolean {
    return typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "ENOENT";
}

async function loadPlayer(id: string, variant: PlayerVariant): Promise<string | null> {
    const cachePath = join(CACHE_DIR, `${id}-${variant}.js`);
    try {
        return await readFile(cachePath, "utf-8");
    } catch (err) {
        if (!isNotFound(err)) {
            throw err;
        }
    }

    const ejsVariant = EJS_VARIANT_NAMES[variant];
    if (ejsVariant) {
        const ejsCachePath = join(EJS_CACHE_DIR, `${id}-${ejsVariant}`);
        try {
            return await readFile(ejsCachePath, "utf-8");
        } catch (err) {
            if (!isNotFound(err)) {
                throw err;
            }
        }
    }

    if (process.env.OFFLINE === "1") {
        return null;
    }

    const script = new PlayerScript(id, variant, "en_US");
    const playerUrl = script.toUrl();
    const response = await fetch(playerUrl);
    if (response.status === 404) {
        await response.body?.cancel();
        return null;
    }
    if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Failed to fetch ${playerUrl}: ${response.status} ${response.statusText}`);
    }

    const content = await response.text();
    await mkdir(CACHE_DIR, { recursive: true });
    await writeFile(cachePath, content, "utf-8");
    return content;
}

test("synthetic tcl player with mixed direct and XOR pool indices (fa0822aa embed_tcl pattern)", () => {
    // Mirrors fa0822aa player_embed_tcl where "set" is at a low un-XORed pool index (g.d[3])
    // while "alr" and "yes" are accessed via XOR with the dispatch key k = b ^ a (k = 6160).
    const pool = Array.from({ length: 2700 }, (_, i) => `p${i}`);
    pool[3] = "set";
    pool[2687] = "alr";
    pool[2661] = "yes";

    const syntheticPlayer = `(function() {
  var g = {};
  g.d = ${JSON.stringify(pool.join("{"))}.split("{");
  function FakeUrl(rawUrl, strict) {
    this._params = new Map();
  }
  FakeUrl.prototype.get = function(k) { return this._params.get(k); };
  FakeUrl.prototype.set = function(k, v) { this._params.set(k, v); };
  FakeUrl.prototype.clone = function() { return this; };
  FakeUrl.prototype.decipher = function() {
    var s = this._params.get("s");
    if (s) this._params.set("s", s.split("").reverse().join(""));
    var n = this._params.get("n");
    if (n) this._params.set("n", "ok_" + n);
  };
  g.wh = FakeUrl;
  function Rb(a, b, sigKey, sigVal, url) {
    if (sigKey && sigVal !== undefined) url.set(sigKey, sigVal);
  }
  var xa = function(a, b, c, e, f) {
    var k = b ^ a;
    var p;
    (a | 48) == a && (
      p = new g.wh(c, !0),
      p[g.d[3]](g.d[k ^ 4719], g.d[k ^ 4725]),
      f && Rb(k ^ 6148, k ^ 15045, e, f, p)
    );
    return p;
  };
  function caller() {
    return xa(57, 6185, "https://example.com");
  }
}).call(this);
`;

    const preprocessed = preprocessPlayer(syntheticPlayer);
    const solvers = getFromPrepared(preprocessed);
    assert.equal(typeof solvers.n, "function");
    assert.equal(typeof solvers.sig, "function");
    assert.equal(solvers.n!("abc"), "ok_abc");
    assert.equal(solvers.sig!("xyz"), "zyx");
});

for (const playerId of BREAKING_PLAYERS) {
    describe(`player ${playerId}`, () => {
        const solvedByVariant = new Map<PlayerVariant, { n: string; sig: string }>();

        for (const variant of VARIANTS) {
            test(`${playerId} [${variant}]`, async () => {
                const raw = await loadPlayer(playerId, variant);
                if (raw === null) {
                    console.log(`Skipping unavailable variant ${playerId} [${variant}]`);
                    return;
                }

                const preprocessed = preprocessPlayer(raw);
                const solvers = getFromPrepared(preprocessed);

                assert.equal(typeof solvers.n, "function", `Expected n solver function for ${playerId} [${variant}]`);
                assert.equal(typeof solvers.sig, "function", `Expected sig solver function for ${playerId} [${variant}]`);

                const solvedN = solvers.n!(SAMPLE_N);
                const solvedSig = solvers.sig!(SAMPLE_SIG);

                assert.ok(typeof solvedN === "string" && solvedN.length > 0, `Empty n result for ${playerId} [${variant}]`);
                assert.notEqual(solvedN, SAMPLE_N, `n solver returned unchanged input for ${playerId} [${variant}]`);

                assert.ok(typeof solvedSig === "string" && solvedSig.length > 0, `Empty sig result for ${playerId} [${variant}]`);
                assert.notEqual(solvedSig, SAMPLE_SIG, `sig solver returned unchanged input for ${playerId} [${variant}]`);

                const expected = EXPECTED_VECTORS[playerId];
                if (expected?.n) {
                    for (const tc of expected.n) {
                        assert.equal(solvers.n!(tc.input), tc.expected, `n vector mismatch for ${playerId} [${variant}]`);
                    }
                }
                if (expected?.sig) {
                    for (const tc of expected.sig) {
                        assert.equal(solvers.sig!(tc.input), tc.expected, `sig vector mismatch for ${playerId} [${variant}]`);
                    }
                }

                const existing = solvedByVariant.entries().next();
                if (!existing.done) {
                    const [baseVariant, baseResult] = existing.value;
                    assert.equal(
                        solvedN,
                        baseResult.n,
                        `n mismatch between ${baseVariant} and ${variant} for ${playerId}`,
                    );
                    assert.equal(
                        solvedSig,
                        baseResult.sig,
                        `sig mismatch between ${baseVariant} and ${variant} for ${playerId}`,
                    );
                }
                solvedByVariant.set(variant, { n: solvedN, sig: solvedSig });
            });
        }
    });
}

for (const playerId of Object.keys(EXPECTED_TCL_VECTORS)) {
    describe(`player ${playerId} (tcl)`, () => {
        const solvedByVariant = new Map<PlayerVariant, { n: string; sig: string }>();

        for (const variant of TCL_VARIANTS) {
            test(`${playerId} [${variant}]`, async () => {
                const raw = await loadPlayer(playerId, variant);
                if (raw === null) {
                    console.log(`Skipping unavailable variant ${playerId} [${variant}]`);
                    return;
                }

                const preprocessed = preprocessPlayer(raw);
                const solvers = getFromPrepared(preprocessed);

                assert.equal(typeof solvers.n, "function", `Expected n solver function for ${playerId} [${variant}]`);
                assert.equal(typeof solvers.sig, "function", `Expected sig solver function for ${playerId} [${variant}]`);

                const solvedN = solvers.n!(SAMPLE_N);
                const solvedSig = solvers.sig!(SAMPLE_SIG);

                assert.ok(typeof solvedN === "string" && solvedN.length > 0, `Empty n result for ${playerId} [${variant}]`);
                assert.notEqual(solvedN, SAMPLE_N, `n solver returned unchanged input for ${playerId} [${variant}]`);

                assert.ok(typeof solvedSig === "string" && solvedSig.length > 0, `Empty sig result for ${playerId} [${variant}]`);
                assert.notEqual(solvedSig, SAMPLE_SIG, `sig solver returned unchanged input for ${playerId} [${variant}]`);

                const expected = EXPECTED_TCL_VECTORS[playerId];
                if (expected?.n) {
                    for (const tc of expected.n) {
                        assert.equal(solvers.n!(tc.input), tc.expected, `n vector mismatch for ${playerId} [${variant}]`);
                    }
                }
                if (expected?.sig) {
                    for (const tc of expected.sig) {
                        assert.equal(solvers.sig!(tc.input), tc.expected, `sig vector mismatch for ${playerId} [${variant}]`);
                    }
                }

                const existing = solvedByVariant.entries().next();
                if (!existing.done) {
                    const [baseVariant, baseResult] = existing.value;
                    assert.equal(
                        solvedN,
                        baseResult.n,
                        `n mismatch between ${baseVariant} and ${variant} for ${playerId}`,
                    );
                    assert.equal(
                        solvedSig,
                        baseResult.sig,
                        `sig mismatch between ${baseVariant} and ${variant} for ${playerId}`,
                    );
                }
                solvedByVariant.set(variant, { n: solvedN, sig: solvedSig });
            });
        }
    });
}
