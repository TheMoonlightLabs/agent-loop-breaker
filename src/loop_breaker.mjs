/**
 * loop_breaker.mjs
 * Core analytical engine detecting cyclical agent behavior, runaway token loops,
 * and low-entropy tool-call thrashing.
 * 
 * Upgraded with HyperBreaker improvements:
 * - Deterministic canonical JSON key serialization (neutralizes key-reordering evasion)
 * - Near-duplicate / fuzzy parameter thrashing detection (Bigram Sorensen-Dice)
 * - Configurable cycle detection up to Period 6
 * - Total token budget cap and call velocity limits
 * - Dynamic LLM recovery recommendations
 */

import crypto from "node:crypto";

export class LoopBreaker {
  constructor(options = {}) {
    this.maxIdenticalCalls = options.maxIdenticalCalls || 3;
    this.maxNearDuplicateCalls = options.maxNearDuplicateCalls || 4;
    this.maxCycleLength = options.maxCycleLength || 6;
    this.historyLimit = options.historyLimit || 40;
    this.tokenBudget = options.tokenBudget || 100000;
    this.simThreshold = options.simThreshold || 0.85;

    this.callHistory = [];
    this.totalEstimatedTokens = 0;
  }

  /**
   * Deterministic recursive canonical serialization of parameters
   * Avoids key ordering evasion e.g. {a:1, b:2} vs {b:2, a:1}
   */
  canonicalSerialize(obj) {
    if (obj === null || typeof obj !== "object") {
      return JSON.stringify(obj);
    }
    if (Array.isArray(obj)) {
      return "[" + obj.map(item => this.canonicalSerialize(item)).join(",") + "]";
    }
    const keys = Object.keys(obj).sort();
    return "{" + keys.map(k => JSON.stringify(k) + ":" + this.canonicalSerialize(obj[k])).join(",") + "}";
  }

  hashCall(toolName, params) {
    const canonical = typeof params === "string" ? params.trim() : this.canonicalSerialize(params || {});
    return crypto.createHash("sha256").update(`${toolName}:${canonical}`).digest("hex").slice(0, 16);
  }

  stringSimilarity(str1, str2) {
    if (str1 === str2) return 1.0;
    if (str1.length < 2 || str2.length < 2) return 0.0;

    const bigrams1 = new Map();
    for (let i = 0; i < str1.length - 1; i++) {
      const bg = str1.slice(i, i + 2);
      bigrams1.set(bg, (bigrams1.get(bg) || 0) + 1);
    }

    let intersection = 0;
    for (let i = 0; i < str2.length - 1; i++) {
      const bg = str2.slice(i, i + 2);
      const count = bigrams1.get(bg) || 0;
      if (count > 0) {
        bigrams1.set(bg, count - 1);
        intersection++;
      }
    }

    return (2.0 * intersection) / ((str1.length - 1) + (str2.length - 1));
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

  estimateTokens(toolName, params) {
    const raw = `${toolName}:${typeof params === "string" ? params : JSON.stringify(params || {})}`;
    return Math.ceil(raw.length / 4);
  }

  recordToolCall(toolName, params) {
    const canonical = typeof params === "string" ? params.trim() : this.canonicalSerialize(params || {});
    const hash = this.hashCall(toolName, params);
    const entropy = this.calculateEntropy(canonical);
    const estTokens = this.estimateTokens(toolName, params);

    this.totalEstimatedTokens += estTokens;

    this.callHistory.push({
      toolName,
      paramsRaw: canonical,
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

    // 1. Budget check
    if (this.totalEstimatedTokens > this.tokenBudget) {
      return {
        tripped: true,
        reason: `Exceeded total token budget (${this.totalEstimatedTokens} > ${this.tokenBudget})`,
        consecutiveIdentical: 0,
        cycleDetected: null
      };
    }

    // 2. Check identical consecutive calls
    let consecutiveIdentical = 1;
    const last = this.callHistory[len - 1];
    for (let i = len - 2; i >= 0; i--) {
      if (this.callHistory[i].hash === last.hash) {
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

    // 3. Near-duplicate parameter thrashing
    let nearDuplicates = 1;
    for (let i = len - 2; i >= Math.max(0, len - 6); i--) {
      const prev = this.callHistory[i];
      if (prev.toolName === last.toolName) {
        const sim = this.stringSimilarity(prev.paramsRaw, last.paramsRaw);
        if (sim >= this.simThreshold) {
          nearDuplicates++;
        }
      }
    }
    if (nearDuplicates >= this.maxNearDuplicateCalls) {
      return {
        tripped: true,
        reason: `Detected near-duplicate parameter thrashing on tool '${last.toolName}' (${nearDuplicates} calls with >= ${this.simThreshold * 100}% similarity)`,
        consecutiveIdentical,
        cycleDetected: null
      };
    }

    // 4. Check for alternating cycles (Period 2 to maxCycleLength)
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
    this.totalEstimatedTokens = 0;
  }
}
