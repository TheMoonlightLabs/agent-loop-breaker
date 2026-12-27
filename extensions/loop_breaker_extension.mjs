/**
 * loop_breaker_extension.mjs
 * Drop-in Pi extension implementing before_tool_call circuit breaker.
 */

import { LoopBreaker } from "../src/loop_breaker.mjs";

export default function registerLoopBreaker(pi) {
  const breaker = new LoopBreaker({
    maxIdenticalCalls: 3,
    maxCycleLength: 4,
    historyLimit: 30
  });

  if (typeof pi?.on === "function") {
    pi.on("before_tool_call", (event) => {
      const { tool, params } = event;
      const status = breaker.recordToolCall(tool, params);
      
      if (status.tripped) {
        throw new Error(
          `[CIRCUIT BREAKER TRIPPED] Prevented runaway agent token loop: ${status.reason}. ` +
          `Reflect on your strategy, change your plan, or inspect previous failures instead of retrying identically.`
        );
      }
    });
  }

  return {
    name: "loop-breaker",
    version: "0.1.0",
    engine: breaker
  };
}
