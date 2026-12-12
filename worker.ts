import { parentPort } from "node:worker_threads";
import { preprocessPlayer } from "./ejs/src/yt/solver/solvers.ts";

if (!parentPort) {
    throw new Error("worker.ts must be executed inside a worker thread");
}

parentPort.on("message", (script: string) => {
    try {
        const output = preprocessPlayer(script);
        parentPort!.postMessage({ type: "success", data: output });
    } catch (error) {
        parentPort!.postMessage({
            type: "error",
            data: {
                message: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined,
            },
        });
    }
});
