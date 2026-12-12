import assert from "node:assert/strict";
import { test } from "node:test";
import { Counter, Gauge, Registry } from "../src/prometheus.ts";
import { cacheSize, sanitizeLabelValue } from "../src/metrics.ts";
import { InstrumentedLRU } from "../src/instrumentedCache.ts";
import { PlayerScript } from "../src/player.ts";

test("prometheus escapes quotes, backslashes, and newlines in labels and help", () => {
    const reg = new Registry();
    const c = Counter.with({
        name: "http_requests_by_user_agent_total",
        help: "Line 1\nLine 2 \\ end",
        labels: ["user_agent"],
        registry: [reg],
    });

    c.labels({ user_agent: 'Mozilla/5.0 "bot"\\test\ninjected' }).inc();

    const out = reg.metrics();
    assert.equal(
        out,
        '# HELP http_requests_by_user_agent_total Line 1\\nLine 2 \\\\ end\n' +
        '# TYPE http_requests_by_user_agent_total counter\n' +
        'http_requests_by_user_agent_total{user_agent="Mozilla/5.0 \\"bot\\"\\\\test\\ninjected"} 1\n',
    );
});

test("counter evicts idle series after staleTtlMs without resetting active ones", () => {
    let now = 1_000_000;
    const reg = new Registry();
    const ttlMs = 24 * 60 * 60 * 1000;

    const responses = Counter.with({
        name: "http_responses_total",
        help: "Total number of HTTP responses.",
        labels: ["pathname", "status", "player_id", "player_type"],
        registry: [reg],
        staleTtlMs: ttlMs,
        now: () => now,
    });

    // Day 0: two player IDs receive traffic
    responses.labels({ pathname: "/decrypt_signature", status: "200", player_id: "aaaaaaaa", player_type: "IAS" }).inc(5);
    responses.labels({ pathname: "/decrypt_signature", status: "200", player_id: "bbbbbbbb", player_type: "IAS" }).inc(2);

    // 20 hours later: only player "aaaaaaaa" is still active
    now += 20 * 60 * 60 * 1000;
    responses.labels({ pathname: "/decrypt_signature", status: "200", player_id: "aaaaaaaa", player_type: "IAS" }).inc(3);

    // Both still present at 20h (< 24h)
    let out = reg.metrics(now);
    assert.ok(out.includes('player_id="aaaaaaaa",player_type="IAS"} 8'), "active player should have cumulative value 8");
    assert.ok(out.includes('player_id="bbbbbbbb",player_type="IAS"} 2'), "idle player under TTL should remain");

    // 5 more hours later (25h since bbbbbbbb's last hit, 5h since aaaaaaaa's last hit)
    now += 5 * 60 * 60 * 1000;
    out = reg.metrics(now);
    assert.ok(out.includes('player_id="aaaaaaaa",player_type="IAS"} 8'), "active player must not be reset");
    assert.ok(!out.includes('player_id="bbbbbbbb"'), "stale player should be evicted");

    // If bbbbbbbb gets a stray request later, it cleanly re-registers starting at 1
    responses.labels({ pathname: "/decrypt_signature", status: "500", player_id: "bbbbbbbb", player_type: "IAS" }).inc();
    out = reg.metrics(now);
    assert.ok(out.includes('status="500",player_id="bbbbbbbb",player_type="IAS"} 1'), "re-seen player starts cleanly at 1");
});

test("maxSeries overflows player_id into 'other' while preserving status and player_type", () => {
    let now = 1_000_000;
    const reg = new Registry();
    const ttlMs = 10_000;

    const responses = Counter.with({
        name: "http_responses_total",
        help: "Total number of HTTP responses.",
        labels: ["pathname", "status", "player_id", "player_type"],
        registry: [reg],
        staleTtlMs: ttlMs,
        maxSeries: 2,
        overflowLabels: { player_id: "other" },
        now: () => now,
    });

    responses.labels({ pathname: "/resolve_url", status: "200", player_id: "11111111", player_type: "IAS" }).inc();
    responses.labels({ pathname: "/resolve_url", status: "200", player_id: "22222222", player_type: "IAS" }).inc();
    // Third distinct series overflows into player_id="other" while keeping status="500"
    responses.labels({ pathname: "/resolve_url", status: "500", player_id: "33333333", player_type: "ES6" }).inc();
    responses.labels({ pathname: "/resolve_url", status: "500", player_id: "44444444", player_type: "ES6" }).inc();

    let out = reg.metrics(now);
    assert.ok(out.includes('status="200",player_id="11111111",player_type="IAS"} 1'), "first series present");
    assert.ok(out.includes('status="200",player_id="22222222",player_type="IAS"} 1'), "second series present");
    assert.ok(out.includes('status="500",player_id="other",player_type="ES6"} 2'), "overflow preserves status and player_type");
    assert.ok(!out.includes('player_id="33333333"'), "overflowed ID not minted as separate series");

    // Once stale series expire, slots free up for new player IDs
    now += ttlMs + 1;
    responses.labels({ pathname: "/resolve_url", status: "200", player_id: "55555555", player_type: "IAS" }).inc();
    out = reg.metrics(now);
    assert.ok(out.includes('player_id="55555555"'), "new player ID accepted after stale ones expired");
    assert.ok(!out.includes('player_id="11111111"'), "expired player ID pruned");
});

test("gauges do not expire and expose latest value", () => {
    const reg = new Registry();
    const g = Gauge.with({
        name: "cache_size",
        help: "Cache size.",
        labels: ["cache_name"],
        registry: [reg],
    });
    g.labels({ cache_name: "player" }).set(12);
    g.labels({ cache_name: "solver" }).set(4);

    const out = reg.metrics(Date.now() + 365 * 24 * 60 * 60 * 1000);
    assert.ok(out.includes('cache_size{cache_name="player"} 12'), "player gauge kept");
    assert.ok(out.includes('cache_size{cache_name="solver"} 4'), "solver gauge kept");
});

test("PlayerScript rejects non-alphanumeric 8-char IDs and accepts valid ones", () => {
    const valid = PlayerScript.fromUrl("https://www.youtube.com/s/player/6c5cb4f4/player_ias.vflset/en_US/base.js");
    assert.equal(valid.id, "6c5cb4f4");

    assert.throws(
        () => PlayerScript.fromUrl('/s/player/ab"cd\\ef/player_ias.vflset/en_US/base.js'),
        "should reject 8-char player ID containing quotes or backslashes",
    );
});

test("sanitizeLabelValue collapses whitespace/newlines and truncates", () => {
    assert.equal(sanitizeLabelValue("  foo\nbar\t\tbaz  "), "foo bar baz");
    assert.equal(sanitizeLabelValue("   "), "unknown");
    assert.equal(sanitizeLabelValue("a".repeat(200), 50).length, 50);
});

test("InstrumentedLRU evicts least recently used entry and tracks size gauge", () => {
    const cache = new InstrumentedLRU<number>("test_lru", 2);
    cache.set("a", 1);
    cache.set("b", 2);
    assert.equal(cache.get("a"), 1); // refreshes "a" as most recently used
    cache.set("c", 3); // should evict "b"

    assert.equal(cache.get("b"), undefined);
    assert.equal(cache.get("a"), 1);
    assert.equal(cache.get("c"), 3);
    assert.equal(cache.size, 2);
    assert.equal(cacheSize.labels({ cache_name: "test_lru" }).value(), 2);

    cache.remove("a");
    assert.equal(cache.size, 1);
    assert.equal(cacheSize.labels({ cache_name: "test_lru" }).value(), 1);

    cache.clear();
    assert.equal(cache.size, 0);
    assert.equal(cacheSize.labels({ cache_name: "test_lru" }).value(), 0);
});
