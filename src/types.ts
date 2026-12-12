import type { Worker } from "node:worker_threads";
import type { Input as MainInput, Output as MainOutput } from "../ejs/src/yt/solver/main.ts";

export interface Solvers {
    n: ((val: string) => string) | null;
    sig: ((val: string) => string) | null;
}

export interface SignatureRequest {
    encrypted_signature: string;
    n_param: string;
    player_url: string;
}

export interface SignatureResponse {
    decrypted_signature: string;
    decrypted_n_sig: string;
}

export interface StsRequest {
    player_url: string;
}

export interface StsResponse {
    sts: string;
}

export interface ResolveUrlRequest {
    stream_url: string;
    player_url: string;
    encrypted_signature: string;
    signature_key?: string;
    n_param?: string;
}

export interface ResolveUrlResponse {
    resolved_url: string;
}

export interface WorkerWithStatus {
    worker: Worker;
    isIdle: boolean;
}

export interface Task {
    data: string;
    resolve: (output: string) => void;
    reject: (error: any) => void;
}

export type ApiRequest = SignatureRequest | StsRequest | ResolveUrlRequest;

// Parsing into this context helps avoid multi copies of requests
// since request body can only be read once. 
import type { PlayerScript } from "./player.ts";

export interface RequestContext {
    req: Request;
    body: ApiRequest;
    playerScript?: PlayerScript;
}