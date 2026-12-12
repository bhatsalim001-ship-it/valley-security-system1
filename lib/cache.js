/**
 * Bounded LRU Memory Cache with Entry-Count & Byte-Budget Eviction (Phase 9: P9-01)
 * Prevents unbounded heap/RSS growth from employee media buffers or token lookups.
 */

class BoundedLruCache {
  constructor({ maxEntries = 150, maxBytes = 16 * 1024 * 1024, sizeOf = null } = {}) {
    this.maxEntries = Math.max(1, Number(maxEntries) || 150);
    this.maxBytes = Math.max(1024, Number(maxBytes) || (16 * 1024 * 1024));
    this.sizeOf = typeof sizeOf === 'function'
      ? sizeOf
      : (val) => {
          if (val && Buffer.isBuffer(val.buffer)) return val.buffer.length;
          if (Buffer.isBuffer(val)) return val.length;
          if (typeof val === 'string') return Buffer.byteLength(val, 'utf8');
          return 64;
        };
    this._map = new Map(); // key -> { value, bytes }
    this.totalBytes = 0;
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  get size() {
    return this._map.size;
  }

  has(key) {
    return this._map.has(key);
  }

  get(key) {
    if (!this._map.has(key)) {
      this.misses++;
      return undefined;
    }
    const entry = this._map.get(key);
    this._map.delete(key);
    this._map.set(key, entry);
    this.hits++;
    return entry.value;
  }

  set(key, value) {
    if (key === undefined || key === null) return this;
    const itemBytes = Math.max(1, Number(this.sizeOf(value)) || 64);

    if (this._map.has(key)) {
      const prev = this._map.get(key);
      this.totalBytes = Math.max(0, this.totalBytes - prev.bytes);
      this._map.delete(key);
    }

    if (itemBytes > this.maxBytes) {
      return this;
    }

    this._map.set(key, { value, bytes: itemBytes });
    this.totalBytes += itemBytes;

    while (this._map.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this._map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this._map.get(oldestKey);
      this._map.delete(oldestKey);
      this.totalBytes = Math.max(0, this.totalBytes - (oldest?.bytes || 0));
      this.evictions++;
    }
    return this;
  }

  delete(key) {
    if (!this._map.has(key)) return false;
    const prev = this._map.get(key);
    this.totalBytes = Math.max(0, this.totalBytes - (prev?.bytes || 0));
    return this._map.delete(key);
  }

  clear() {
    this._map.clear();
    this.totalBytes = 0;
  }

  stats() {
    return {
      entries: this._map.size,
      maxEntries: this.maxEntries,
      totalBytes: this.totalBytes,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions
    };
  }
}

module.exports = {
  BoundedLruCache
};
