import { availableParallelism } from "node:os";
import process from "node:process";
import { Worker } from "node:worker_threads";
import type { Task, WorkerWithStatus } from "./types.ts";

type WorkerResponse =
    | { type: "success"; data: string }
    | { type: "error"; data: { message: string; stack?: string } };

const CONCURRENCY = parseInt(process.env.MAX_THREADS || "", 10) || availableParallelism() || 1;

const workers: WorkerWithStatus[] = [];
const taskQueue: Task[] = [];

function dispatch() {
    const entry = workers.find((w) => w.isIdle);
    if (!entry || taskQueue.length === 0) {
        return;
    }

    const task = taskQueue.shift()!;
    entry.isIdle = false;

    const cleanup = () => {
        entry.worker.off("message", messageHandler);
        entry.worker.off("error", errorHandler);
        entry.isIdle = true;
    };

    const messageHandler = (msg: WorkerResponse) => {
        cleanup();
        if (msg.type === "success") {
            task.resolve(msg.data);
        } else {
            console.error("Received error from worker:", msg.data);
            const err = new Error(msg.data.message);
            err.stack = msg.data.stack;
            task.reject(err);
        }
        dispatch();
    };

    const errorHandler = (err: Error) => {
        cleanup();
        console.error("Worker thread error:", err);
        task.reject(err);
        dispatch();
    };

    entry.worker.on("message", messageHandler);
    entry.worker.on("error", errorHandler);
    entry.worker.postMessage(task.data);
}

export function execInPool(data: string): Promise<string> {
    return new Promise((resolve, reject) => {
        taskQueue.push({ data, resolve, reject });
        dispatch();
    });
}

export function initializeWorkers() {
    const workerUrl = new URL("../worker.ts", import.meta.url);
    for (let i = 0; i < CONCURRENCY; i++) {
        const worker = new Worker(workerUrl);
        workers.push({ worker, isIdle: true });
    }
    console.log(`Initialized ${CONCURRENCY} workers`);
}
