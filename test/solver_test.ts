import assert from "node:assert/strict";
import { test } from "node:test";
import { getFromPrepared, preprocessPlayer } from "../ejs/src/yt/solver/solvers.ts";

function buildSyntheticTclPlayer(options: {
    setIndex: number;
    alrIndex: number;
    yesIndex: number;
    setExpr: string;
    alrExpr: string;
    yesExpr: string;
    callArgs?: [number, number];
}): string {
    const size = Math.max(options.setIndex, options.alrIndex, options.yesIndex) + 20;
    const pool = Array.from({ length: Math.max(size, 600) }, (_, i) => `p${i}`);
    pool[options.setIndex] = "set";
    pool[options.alrIndex] = "alr";
    pool[options.yesIndex] = "yes";

    const hasDispatchArgs = options.callArgs !== undefined;
    const fnHeader = hasDispatchArgs
        ? `var xa = function(a, b, c, e, f) {\n    var k = b ^ a;\n    var p;\n    (a | 48) == a && (`
        : `var xa = function(c, e, f) {\n    var p;\n    (`;
    const caller = hasDispatchArgs
        ? `function caller() { return xa(${options.callArgs![0]}, ${options.callArgs![1]}, "https://example.com"); }`
        : "";

    return `(function() {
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
  function Rb(sigKey, sigVal, url) {
    if (sigKey && sigVal !== undefined) url.set(sigKey, sigVal);
  }
  ${fnHeader}
      p = new g.wh(c, !0),
      p[g.d[${options.setExpr}]](g.d[${options.alrExpr}], g.d[${options.yesExpr}]),
      f && Rb(e, f, p)
    );
    return p;
  };
  ${caller}
}).call(this);
`;
}

test("tcl solver extracts mixed direct + XOR pool indices (fa0822aa embed_tcl pattern)", () => {
    // k = 57 ^ 6185 = 6160; "set" is un-XORed (g.d[3]), "alr" = 2687 ^ 6160 = 4719, "yes" = 2661 ^ 6160 = 4725
    const player = buildSyntheticTclPlayer({
        setIndex: 3,
        alrIndex: 2687,
        yesIndex: 2661,
        setExpr: "3",
        alrExpr: "k ^ 4719",
        yesExpr: "k ^ 4725",
        callArgs: [57, 6185],
    });

    const solvers = getFromPrepared(preprocessPlayer(player));
    assert.equal(solvers.n!("abc123"), "ok_abc123");
    assert.equal(solvers.sig!("xyz789"), "987zyx");
});

test("tcl solver extracts all-XOR pool indices", () => {
    // k = 56 ^ 8471 = 8479; set=200, alr=694, yes=3779
    const k = 56 ^ 8471;
    const player = buildSyntheticTclPlayer({
        setIndex: 200,
        alrIndex: 694,
        yesIndex: 3779,
        setExpr: `k ^ ${200 ^ k}`,
        alrExpr: `k ^ ${694 ^ k}`,
        yesExpr: `k ^ ${3779 ^ k}`,
        callArgs: [56, 8471],
    });

    const solvers = getFromPrepared(preprocessPlayer(player));
    assert.equal(solvers.n!("hello"), "ok_hello");
    assert.equal(solvers.sig!("world"), "dlrow");
});

test("tcl solver extracts all-direct pool indices", () => {
    const player = buildSyntheticTclPlayer({
        setIndex: 3,
        alrIndex: 5,
        yesIndex: 7,
        setExpr: "3",
        alrExpr: "5",
        yesExpr: "7",
    });

    const solvers = getFromPrepared(preprocessPlayer(player));
    assert.equal(solvers.n!("direct"), "ok_direct");
    assert.equal(solvers.sig!("test"), "tset");
});

test("tcl solver rejects mismatched direct index even if XORed indices agree", () => {
    const player = buildSyntheticTclPlayer({
        setIndex: 3,
        alrIndex: 2687,
        yesIndex: 2661,
        setExpr: "4", // wrong direct index (not "set")
        alrExpr: "k ^ 4719",
        yesExpr: "k ^ 4725",
        callArgs: [57, 6185],
    });

    const solvers = getFromPrepared(preprocessPlayer(player));
    assert.throws(() => solvers.n!("abc"), /no solutions/);
});
