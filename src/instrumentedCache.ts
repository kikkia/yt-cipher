import { cacheSize } from "./metrics.ts";

export class LruCache<K, V> {
    private readonly maxSize: number;
    private readonly entries = new Map<K, V>();

    constructor(maxSize: number) {
        if (!Number.isInteger(maxSize) || maxSize < 0) {
            throw new RangeError(`maxSize must be a non-negative integer, got ${maxSize}`);
        }
        this.maxSize = maxSize;
    }

    get size(): number {
        return this.entries.size;
    }

    has(key: K): boolean {
        return this.entries.has(key);
    }

    get(key: K): V | undefined {
        if (!this.entries.has(key)) {
            return undefined;
        }
        const value = this.entries.get(key)!;
        this.entries.delete(key);
        this.entries.set(key, value);
        return value;
    }

    set(key: K, value: V): this {
        if (this.maxSize === 0) {
            return this;
        }
        if (this.entries.has(key)) {
            this.entries.delete(key);
        }
        this.entries.set(key, value);
        while (this.entries.size > this.maxSize) {
            const oldestKey = this.entries.keys().next().value as K;
            this.entries.delete(oldestKey);
        }
        return this;
    }

    delete(key: K): boolean {
        return this.entries.delete(key);
    }

    clear(): void {
        this.entries.clear();
    }
}

export class InstrumentedLRU<T> extends LruCache<string, T> {
    private readonly cacheName: string;

    constructor(cacheName: string, maxSize: number) {
        super(maxSize);
        this.cacheName = cacheName;
    }

    override set(key: string, value: T): this {
        super.set(key, value);
        cacheSize.labels({ cache_name: this.cacheName }).set(this.size);
        return this;
    }

    override delete(key: string): boolean {
        const result = super.delete(key);
        cacheSize.labels({ cache_name: this.cacheName }).set(this.size);
        return result;
    }

    override clear(): void {
        super.clear();
        cacheSize.labels({ cache_name: this.cacheName }).set(this.size);
    }

    public remove(key: string): void {
        this.delete(key);
    }
}
