import assert from "node:assert/strict";
import { test } from "node:test";

import { readSmurfSigns } from "../src/riot/smurf.ts";
import type { RankedUpdate, SeasonResult } from "../src/riot/types.ts";

const historyOf = (...changes: number[]) => changes.map((rankedRatingEarned) => ({ rankedRatingEarned }) as RankedUpdate);
const actOf = (games: number, wins: number) => ({ games, wins }) as SeasonResult;
const EVEN_HISTORY = historyOf(20, -19, 21, -20);
const CLIMBING_HISTORY = historyOf(27, 26, -14, 28, -15);

test("should_stay_silent_when_account_is_new_but_plays_at_its_rank", () => {
  assert.equal(readSmurfSigns({ accountLevel: 25, history: EVEN_HISTORY, currentAct: actOf(40, 20) }), null);
});

test("should_suspect_smurf_when_new_account_earns_more_than_it_loses", () => {
  const read = readSmurfSigns({ accountLevel: 34, history: CLIMBING_HISTORY, currentAct: actOf(41, 29) });
  assert.equal(read?.label, "smurf?");
  assert.equal(read?.reasons, "level 34, +27 RR for a win, −15 for a loss, 71% won over 41 games this act");
});

test("should_only_say_underranked_when_account_is_old_or_level_is_hidden", () => {
  const labelFor = (accountLevel: number | null) =>
    readSmurfSigns({ accountLevel, history: CLIMBING_HISTORY, currentAct: actOf(41, 29) })?.label;
  assert.deepEqual([labelFor(300), labelFor(null), labelFor(0)], ["underranked", "underranked", "underranked"]);
});

test("should_stay_silent_when_there_are_too_few_games", () => {
  assert.equal(readSmurfSigns({ accountLevel: 25, history: historyOf(30, 30, -10), currentAct: actOf(5, 5) }), null);
});
