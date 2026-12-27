import test from "node:test";
import assert from "node:assert/strict";
import { LoopBreaker } from "../src/loop_breaker.mjs";

test("LoopBreaker detects identical consecutive tool calls", () => {
  const breaker = new LoopBreaker({ maxIdenticalCalls: 3 });
  assert.equal(breaker.recordToolCall("read", { path: "foo.txt" }).tripped, false);
  assert.equal(breaker.recordToolCall("read", { path: "foo.txt" }).tripped, false);
  const status = breaker.recordToolCall("read", { path: "foo.txt" });
  assert.equal(status.tripped, true);
});

test("LoopBreaker canonicalizes JSON key order to prevent evasion", () => {
  const breaker = new LoopBreaker({ maxIdenticalCalls: 3 });
  breaker.recordToolCall("search", { limit: 10, q: "agent loop" });
  breaker.recordToolCall("search", { q: "agent loop", limit: 10 });
  const status = breaker.recordToolCall("search", { limit: 10, q: "agent loop" });
  assert.equal(status.tripped, true, "Must trip despite key permutations");
});

test("LoopBreaker does not trip on distinct calls", () => {
  const breaker = new LoopBreaker();
  breaker.recordToolCall("read", { path: "foo.txt" });
  breaker.recordToolCall("read", { path: "bar.txt" });
  const status = breaker.recordToolCall("read", { path: "baz.txt" });
  assert.equal(status.tripped, false);
});

test("LoopBreaker detects alternating period-2 cycles (A -> B -> A -> B)", () => {
  const breaker = new LoopBreaker();
  breaker.recordToolCall("edit", { file: "app.js" });
  breaker.recordToolCall("test", { suite: "unit" });
  breaker.recordToolCall("edit", { file: "app.js" });
  const status = breaker.recordToolCall("test", { suite: "unit" });
  assert.equal(status.tripped, true);
  assert.equal(status.cycleDetected.period, 2);
});

test("LoopBreaker detects period-3 cycles (A -> B -> C -> A -> B -> C)", () => {
  const breaker = new LoopBreaker();
  breaker.recordToolCall("read", { path: "a" });
  breaker.recordToolCall("edit", { path: "b" });
  breaker.recordToolCall("test", { path: "c" });
  breaker.recordToolCall("read", { path: "a" });
  breaker.recordToolCall("edit", { path: "b" });
  const status = breaker.recordToolCall("test", { path: "c" });
  assert.equal(status.tripped, true);
  assert.equal(status.cycleDetected.period, 3);
});

test("LoopBreaker detects period-5 oscillation cycles", () => {
  const breaker = new LoopBreaker({ maxCycleLength: 6 });
  const cycle = [
    { tool: "stepA", arg: "1" },
    { tool: "stepB", arg: "2" },
    { tool: "stepC", arg: "3" },
    { tool: "stepD", arg: "4" },
    { tool: "stepE", arg: "5" },
  ];
  for (const c of cycle) breaker.recordToolCall(c.tool, c.arg);
  for (let i = 0; i < cycle.length - 1; i++) breaker.recordToolCall(cycle[i].tool, cycle[i].arg);
  const status = breaker.recordToolCall(cycle[cycle.length - 1].tool, cycle[cycle.length - 1].arg);
  assert.equal(status.tripped, true);
  assert.equal(status.cycleDetected.period, 5);
});

test("LoopBreaker detects fuzzy parameter thrashing", () => {
  const breaker = new LoopBreaker({ maxNearDuplicateCalls: 3, simThreshold: 0.8 });
  breaker.recordToolCall("query", { text: "cannot resolve module express in src" });
  breaker.recordToolCall("query", { text: "cannot resolve module express in src 1" });
  const status = breaker.recordToolCall("query", { text: "cannot resolve module express in src 2" });
  assert.equal(status.tripped, true);
});

test("LoopBreaker computes entropy", () => {
  const breaker = new LoopBreaker();
  const e1 = breaker.calculateEntropy("aaaaa");
  const e2 = breaker.calculateEntropy("abcde");
  assert(e2 > e1, "Diverse text should have higher entropy than uniform");
});
