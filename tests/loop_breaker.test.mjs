import test from "node:test";
import assert from "node:assert/strict";
import { LoopBreaker } from "../src/loop_breaker.mjs";

test("LoopBreaker detects identical consecutive tool calls", () => {
  const breaker = new LoopBreaker({ maxIdenticalCalls: 3 });

  assert.equal(breaker.recordToolCall("read", { path: "foo.txt" }).tripped, false);
  assert.equal(breaker.recordToolCall("read", { path: "foo.txt" }).tripped, false);
  
  const trip = breaker.recordToolCall("read", { path: "foo.txt" });
  assert.equal(trip.tripped, true);
  assert.ok(trip.reason.includes("identical consecutive calls"));
});

test("LoopBreaker does not trip on distinct calls", () => {
  const breaker = new LoopBreaker({ maxIdenticalCalls: 3 });

  assert.equal(breaker.recordToolCall("read", { path: "foo.txt" }).tripped, false);
  assert.equal(breaker.recordToolCall("read", { path: "bar.txt" }).tripped, false);
  assert.equal(breaker.recordToolCall("read", { path: "baz.txt" }).tripped, false);
});

test("LoopBreaker detects alternating period-2 cycles (A -> B -> A -> B)", () => {
  const breaker = new LoopBreaker({ maxIdenticalCalls: 5, maxCycleLength: 3 });

  assert.equal(breaker.recordToolCall("bash", { command: "npm test" }).tripped, false);
  assert.equal(breaker.recordToolCall("edit", { path: "index.js" }).tripped, false);
  assert.equal(breaker.recordToolCall("bash", { command: "npm test" }).tripped, false);
  
  const trip = breaker.recordToolCall("edit", { path: "index.js" });
  assert.equal(trip.tripped, true);
  assert.ok(trip.reason.includes("period 2"));
  assert.equal(trip.cycleDetected.period, 2);
});

test("LoopBreaker detects period-3 cycles (A -> B -> C -> A -> B -> C)", () => {
  const breaker = new LoopBreaker({ maxCycleLength: 3 });

  assert.equal(breaker.recordToolCall("read", { path: "a.js" }).tripped, false);
  assert.equal(breaker.recordToolCall("edit", { path: "b.js" }).tripped, false);
  assert.equal(breaker.recordToolCall("bash", { command: "pytest" }).tripped, false);

  assert.equal(breaker.recordToolCall("read", { path: "a.js" }).tripped, false);
  assert.equal(breaker.recordToolCall("edit", { path: "b.js" }).tripped, false);
  
  const trip = breaker.recordToolCall("bash", { command: "pytest" });
  assert.equal(trip.tripped, true);
  assert.equal(trip.cycleDetected.period, 3);
});

test("LoopBreaker computes entropy", () => {
  const breaker = new LoopBreaker();
  const lowEnt = breaker.calculateEntropy("aaaaaaaaaa");
  const highEnt = breaker.calculateEntropy("abcdefghij1234567890!@#$%^&*()");
  assert.equal(lowEnt, 0);
  assert.ok(highEnt > 3.5);
});

test("LoopBreaker detects identical calls regardless of parameter key ordering", () => {
  const breaker = new LoopBreaker({ maxIdenticalCalls: 2 });
  assert.equal(breaker.recordToolCall("fetch", { url: "https://api.test", method: "GET" }).tripped, false);
  const trip = breaker.recordToolCall("fetch", { method: "GET", url: "https://api.test" });
  assert.equal(trip.tripped, true);
  assert.ok(trip.reason.includes("identical consecutive calls"));
});
