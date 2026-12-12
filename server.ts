import { readFile } from "node:fs/promises";
import process from "node:process";
import { serveHttp } from "./src/httpServer.ts";
import { initializeWorkers } from "./src/workerPool.ts";
import { initializeCache } from "./src/playerCache.ts";
import { handleDecryptSignature } from "./src/handlers/decryptSignature.ts";
import { handleGetSts } from "./src/handlers/getSts.ts";
import { handleResolveUrl } from "./src/handlers/resolveUrl.ts";
import { withMetrics } from "./src/middleware.ts";
import { withPlayer } from "./src/middleware/player.ts";
import { withValidation } from "./src/validation.ts";
import { registry } from "./src/metrics.ts";
import type { ApiRequest, RequestContext } from "./src/types.ts";

const API_TOKEN = process.env.API_TOKEN;

async function baseHandler(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);

    if (req.method === "GET") {
        if (pathname === "/") {
            try {
                const file = await readFile("./docs/index.html");
                return new Response(new Uint8Array(file), {
                    status: 200,
                    headers: { "Content-Type": "text/html" },
                });
            } catch {
                return new Response(
                    "Homepage not found. Please refer to the API spec at https://github.com/kikkia/yt-cipher?tab=readme-ov-file#api-specification",
                    {
                        status: 404,
                        headers: { "Content-Type": "text/plain" },
                    }
                );
            }
        }
        if (pathname === "/swagger.yaml") {
            try {
                const file = await readFile("./docs/swagger.yaml");
                return new Response(new Uint8Array(file), {
                    status: 200,
                    headers: { "Content-Type": "application/yaml" },
                });
            } catch {
                return new Response("Swagger spec not found", {
                    status: 404,
                    headers: { "Content-Type": "text/plain" },
                });
            }
        }
    }

    if (pathname === '/metrics') {
        return new Response(registry.metrics(), {
            headers: { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" },
        });
    }

    const authHeader = req.headers.get("authorization");
    if (API_TOKEN && API_TOKEN !== "") {
        if (authHeader !== API_TOKEN) {
            const error = authHeader ? 'Invalid API token' : 'Missing API token';
            return new Response(JSON.stringify({ error }), { status: 401, headers: { "Content-Type": "application/json" } });
        }
    }

    let handle: (ctx: RequestContext) => Promise<Response>;

    if (pathname === '/decrypt_signature') {
        handle = handleDecryptSignature;
    } else if (pathname === '/get_sts') {
        handle = handleGetSts;
    } else if (pathname === '/resolve_url') {
        handle = handleResolveUrl;
    } else {
        return new Response(JSON.stringify({ error: 'Not Found' }), { status: 404, headers: { "Content-Type": "application/json" } });
    }

    let body;
    try {
        body = await req.json() as ApiRequest;
    } catch {
        return new Response(JSON.stringify({ error: 'Invalid JSON body' }), { status: 400, headers: { "Content-Type": "application/json" } });
    }
    const ctx: RequestContext = { req, body };

    const composedHandler = withValidation(withPlayer(withMetrics(handle)));
    return await composedHandler(ctx);
}

const handler = baseHandler;

const port = process.env.PORT || 8001;
const host = process.env.HOST || '0.0.0.0';

await initializeCache();
initializeWorkers(new URL("./worker.ts", import.meta.url));

console.log(`Server listening on http://${host}:${port}`);
await serveHttp(handler, { port: Number(port), hostname: host });