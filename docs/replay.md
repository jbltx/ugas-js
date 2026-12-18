# Replay

![The replay page on an rpg regeneration scenario](images/replay.png)

The viewer's replay page loads a saved grade result and steps through its run. It reads the result only: it runs no game logic.

## Make a result

Grade with `trace: true` and save the JSON. `games/arena` holds an `entities` folder; `scenario.json` is a scenario in the spec's core conformance format.

```js
import fs from 'node:fs';
import { gradeScenarioDir } from '@ugas/runtime/node';

const scenario = JSON.parse(fs.readFileSync('scenario.json', 'utf8'));
const result = gradeScenarioDir('games/arena', scenario, { trace: true });
fs.writeFileSync('result.json', JSON.stringify(result, null, 1));
```

A result graded without `trace: true` still opens, with its header and checks but no events.

## Open it

Run `pnpm dev` and open `http://localhost:5173/?replay=1`. Then load the result one of these ways:

- pick the file with the file input, or drop it on the page;
- add `&result=<url>`; a file inside the repo is served at `/@fs/<absolute path>`;
- call `window.ugasReplay.load(result)` with the object or its JSON text.

Step with the buttons, the slider or the Left and Right arrow keys. Position 0 is the initial state; position `i` is the state after event `i`. Values changed by the current event are marked with their previous value. A check's time button jumps to the last event at or before that time.

## Agent hook

`window.ugasReplay` takes and returns plain data:

- `load(result)` returns `{ ok, error? }`;
- `length()` is the number of positions (events + 1, 0 without a trace);
- `goto(i)`, `next()`, `prev()` move and return the new position; `position()` reads it;
- `state()` returns `{ position, at, event, states, changed }`, `states` keyed by controller (`''` for a single controller) and `changed` listing `{ controller, kind, key, previous, value }`;
- `summary()` returns `{ scenario, status, pass, checks: [{ index, pass }], events }`.
