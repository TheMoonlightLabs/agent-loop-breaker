# Agent Loop-Breaker & Token Circuit-Breaker

A deterministic, lightweight tool-call circuit breaker and loop prevention engine for AI agents (Pi coding agent, Claude Code, OpenAI Function Calling).

## The Problem
Runaway agent loops cost developers millions of wasted tokens and hit rate limits when models enter infinite oscillation loops (e.g. `edit` -> `bash (fail)` -> `edit` -> `bash (fail)`), repeating the same calls without introducing new entropy.

## Features
- **Consecutive Identical Call Guard**: Catches repeated identical tool invocations before quota burn.
- **Cycle Detection Engine**: Detects multi-step periodic tool thrashing (period-2 `A->B->A->B`, period-3 `A->B->C->A->B->C`, period-4) using rolling SHA-256 parameter hash rings.
- **Shannon Entropy Analysis**: Tracks argument diversity to distinguish productive exploration from low-entropy stuttering.
- **Drop-in Pi Extension**: Plugs directly into `before_tool_call` hooks.

## Quick Start
```javascript
import { LoopBreaker } from "./src/loop_breaker.mjs";

const breaker = new LoopBreaker({
  maxIdenticalCalls: 3,
  maxCycleLength: 4
});

const status = breaker.recordToolCall("bash", { command: "npm test" });
if (status.tripped) {
  console.error("Agent trapped in loop:", status.reason);
}
```

## Running Tests
```bash
node --test tests/loop_breaker.test.mjs
```
