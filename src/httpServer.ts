import { Buffer } from "node:buffer";

export type FetchHandler = (req: Request) => Response | Promise<Response>;

export interface ServeOptions {
    port: number;
    hostname: string;
}

interface BunLike {
    serve(options: {
        port: number;
        hostname: string;
        fetch: FetchHandler;
    }): unknown;
}

interface DenoLike {
    serve(
        options: { port: number; hostname: string },
        handler: FetchHandler,
    ): { finished: Promise<void> };
}

export function normalizeHostname(hostname: string): string {
    return hostname.replace(/^\[(.*)\]$/, "$1");
}

function formatHostForUrl(hostname: string, port: number): string {
    const clean = normalizeHostname(hostname);
    return clean.includes(":") ? `[${clean}]:${port}` : `${clean}:${port}`;
}

export async function serveHttp(handler: FetchHandler, options: ServeOptions): Promise<void> {
    const hostname = normalizeHostname(options.hostname);
    const { port } = options;

    const bun = (globalThis as { Bun?: BunLike }).Bun;
    if (bun && typeof bun.serve === "function") {
        bun.serve({ port, hostname, fetch: handler });
        return;
    }

    const deno = (globalThis as { Deno?: DenoLike }).Deno;
    if (deno && typeof deno.serve === "function") {
        const server = deno.serve({ port, hostname }, handler);
        await server.finished;
        return;
    }

    const { createServer } = await import("node:http");
    const fallbackHost = formatHostForUrl(hostname, port);

    const server = createServer(async (req, res) => {
        try {
            const method = req.method ?? "GET";
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers)) {
                if (value === undefined) continue;
                if (Array.isArray(value)) {
                    for (const item of value) {
                        headers.append(key, item);
                    }
                } else {
                    headers.set(key, value);
                }
            }

            const requestHost = req.headers.host || fallbackHost;
            const url = new URL(req.url ?? "/", `http://${requestHost}`);

            let body: Uint8Array<ArrayBuffer> | undefined;
            if (method !== "GET" && method !== "HEAD") {
                const chunks: Buffer[] = [];
                for await (const chunk of req) {
                    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
                }
                if (chunks.length > 0) {
                    body = Uint8Array.from(Buffer.concat(chunks));
                }
            }

            const request = new Request(url, {
                method,
                headers,
                body,
            });

            const response = await handler(request);
            res.statusCode = response.status;
            response.headers.forEach((value, key) => {
                res.appendHeader(key, value);
            });

            if (method === "HEAD") {
                res.end();
                return;
            }

            const payload = Buffer.from(await response.arrayBuffer());
            res.end(payload);
        } catch (error) {
            console.error("Unhandled HTTP server error:", error);
            if (!res.headersSent) {
                res.statusCode = 500;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: "Internal Server Error" }));
            } else if (!res.writableEnded) {
                res.end();
            }
        }
    });

    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, hostname, () => {
            server.off("error", reject);
            resolve();
        });
    });
}
