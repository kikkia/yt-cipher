import { readFile } from "node:fs/promises";
import { getPlayerFilePath } from "../playerCache.ts";
import type { RequestContext, StsResponse } from "../types.ts";
import { stsCache } from "../stsCache.ts";

export async function handleGetSts(ctx: RequestContext): Promise<Response> {
    const playerFilePath = await getPlayerFilePath(ctx.playerScript!);

    const cachedSts = stsCache.get(playerFilePath);
    if (cachedSts) {
        const response: StsResponse = { sts: cachedSts };
        return new Response(JSON.stringify(response), {
            status: 200,
            headers: { "Content-Type": "application/json", "X-Cache-Hit": "true" },
        });
    }

    const playerContent = await readFile(playerFilePath, "utf-8");

    const stsPattern = /(signatureTimestamp|sts):(\d+)/;
    const match = playerContent.match(stsPattern);

    if (match && match[2]) {
        const sts = match[2];
        stsCache.set(playerFilePath, sts);
        const response: StsResponse = { sts };
        return new Response(JSON.stringify(response), {
            status: 200,
            headers: { "Content-Type": "application/json", "X-Cache-Hit": "false" },
        });
    } else {
        return new Response(JSON.stringify({ error: "Timestamp not found in player script" }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
        });
    }
}