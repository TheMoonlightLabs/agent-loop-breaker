/**
 * loop_breaker.mjs
 * Core analytical engine detecting cyclical agent behavior, runaway token loops,
 * and low-entropy tool-call thrashing.
 */

import crypto from "node:crypto";

function stableStringify(obj) {
  if (obj === null || typeof obj !== "object") {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return "[" + obj.map(stableStringify).join(",") + "]";
  }
  const keys = Object.keys(obj).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") + "}";
}

export class LoopBreaker {
  constructor(options = {}) {
    this.maxIdenticalCalls = options.maxIdenticalCalls || 3;
    this.maxCycleLength = options.maxCycleLength || 4;
    this.historyLimit = options.historyLimit || 20;
    this.callHistory = [];
  }

  hashCall(toolName, params) {
    const serialized = typeof params === "string" ? params : stableStringify(params || {});
    return crypto.createHash("sha256").update(`${toolName}:${serialized}`).digest("hex").slice(0, 16);
  }

  calculateEntropy(text) {
    if (!text || text.length === 0) return 0;
    const freqs = {};
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      freqs[ch] = (freqs[ch] || 0) + 1;
    }
    let entropy = 0;
    const len = text.length;
    for (const ch in freqs) {
      const p = freqs[ch] / len;
      entropy -= p * Math.log2(p);
    }
    return entropy;
  }

  recordToolCall(toolName, params) {
    const hash = this.hashCall(toolName, params);
    const serialized = typeof params === "string" ? params : JSON.stringify(params || {});
    const entropy = this.calculateEntropy(serialized);
    
    this.callHistory.push({
      toolName,
      hash,
      entropy,
      timestamp: Date.now()
    });

    if (this.callHistory.length > this.historyLimit) {
      this.callHistory.shift();
    }

    return this.evaluateCircuit();
  }

  evaluateCircuit() {
    const len = this.callHistory.length;
    if (len < 2) {
      return { tripped: false, reason: null, consecutiveIdentical: 0, cycleDetected: null };
    }

    // 1. Check identical consecutive calls
    let consecutiveIdentical = 1;
    const lastHash = this.callHistory[len - 1].hash;
    for (let i = len - 2; i >= 0; i--) {
      if (this.callHistory[i].hash === lastHash) {
        consecutiveIdentical++;
      } else {
        break;
      }
    }

    if (consecutiveIdentical >= this.maxIdenticalCalls) {
      return {
        tripped: true,
        reason: `Exceeded max identical consecutive calls (${consecutiveIdentical} >= ${this.maxIdenticalCalls})`,
        consecutiveIdentical,
        cycleDetected: null
      };
    }

    // 2. Check for alternating cycles: e.g. A-B-A-B or A-B-C-A-B-C
    for (let period = 2; period <= this.maxCycleLength; period++) {
      if (len >= period * 2) {
        let isCycle = true;
        for (let i = 0; i < period; i++) {
          if (this.callHistory[len - 1 - i].hash !== this.callHistory[len - 1 - i - period].hash) {
            isCycle = false;
            break;
          }
        }
        if (isCycle) {
          const cycleTools = this.callHistory.slice(len - period).map(c => c.toolName).reverse();
          return {
            tripped: true,
            reason: `Detected repeating tool oscillation cycle with period ${period}: [${cycleTools.join(" -> ")}]`,
            consecutiveIdentical,
            cycleDetected: {
              period,
              tools: cycleTools
            }
          };
        }
      }
    }

    return {
      tripped: false,
      reason: null,
      consecutiveIdentical,
      cycleDetected: null
    };
  }

  reset() {
    this.callHistory = [];
  }
}
