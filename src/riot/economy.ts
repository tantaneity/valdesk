import type { BuyAdvice, BuyLevel, CoachSide } from "./types";

const PISTOL_CREDITS = 800;
const WIN_REWARD = 3000;
const LOSS_REWARDS = [1900, 2400, 2900];
const KILL_INCOME_PER_ROUND = 140;
const CREDIT_CAP = 9000;
const FULL_BUY_COST = 3900;
const HALF_BUY_FLOOR = 2000;
const ECO_SPEND = 400;
const MID_GAME_CREDITS = FULL_BUY_COST;
const ROUNDS_PER_HALF = 12;
const REGULATION_ROUNDS = 2 * ROUNDS_PER_HALF;
const ATTACKING_FIRST_TEAM = "red";

export type RoundResult = "won" | "lost";

export interface EconomyRead {
  nextRound: number;
  side: CoachSide;
  allyCredits: number;
  enemyCredits: number;
  enemyBuy: BuyLevel;
  call: "pistol" | "overtime" | "full" | "eco" | "force";
  isRough: boolean;
}

interface TeamWallet {
  credits: number;
  lossStreak: number;
}

const halfStart = (round: number) => (round < ROUNDS_PER_HALF ? 0 : ROUNDS_PER_HALF);

function spend(wallet: TeamWallet, round: number): number {
  if (round === halfStart(round)) return wallet.credits;
  return wallet.credits >= FULL_BUY_COST ? FULL_BUY_COST : Math.min(ECO_SPEND, wallet.credits);
}

function settle(wallet: TeamWallet, round: number, didWin: boolean): TeamWallet {
  const lossStreak = didWin ? 0 : wallet.lossStreak + 1;
  const reward = didWin ? WIN_REWARD : LOSS_REWARDS[Math.min(lossStreak, LOSS_REWARDS.length) - 1];
  const credits = Math.min(CREDIT_CAP, wallet.credits - spend(wallet, round) + reward + KILL_INCOME_PER_ROUND);
  return { credits, lossStreak };
}

function sideFor(teamId: string, round: number): CoachSide {
  const startsOnAttack = teamId.toLowerCase() === ATTACKING_FIRST_TEAM;
  const isFirstSideOrder = round < ROUNDS_PER_HALF || (round >= REGULATION_ROUNDS && (round - REGULATION_ROUNDS) % 2 === 0);
  return startsOnAttack === isFirstSideOrder ? "attack" : "defense";
}

function buyLevelFor(credits: number): BuyLevel {
  if (credits >= FULL_BUY_COST) return "full";
  return credits >= HALF_BUY_FLOOR ? "half" : "eco";
}

function shouldSave(buys: BuyAdvice[], side: CoachSide, enemyBuy: BuyLevel): boolean {
  const advice = buys.find((candidate) => candidate.side === side && candidate.enemyBuy === enemyBuy);
  if (advice) return advice.saveThenBuy > advice.forceNow;
  return enemyBuy === "full";
}

export function readEconomy(results: RoundResult[], firstKnownRound: number, teamId: string, buys: BuyAdvice[]): EconomyRead {
  const nextRound = firstKnownRound + results.length;
  const startRound = Math.max(firstKnownRound, halfStart(Math.min(nextRound, REGULATION_ROUNDS - 1)));
  const isRough = firstKnownRound > halfStart(Math.min(nextRound, REGULATION_ROUNDS - 1));
  const startCredits = startRound === halfStart(startRound) && !isRough ? PISTOL_CREDITS : MID_GAME_CREDITS;
  let ally: TeamWallet = { credits: startCredits, lossStreak: 0 };
  let enemy: TeamWallet = { credits: startCredits, lossStreak: 0 };
  results.slice(startRound - firstKnownRound).forEach((result, offset) => {
    const round = startRound + offset;
    ally = settle(ally, round, result === "won");
    enemy = settle(enemy, round, result === "lost");
  });
  const side = sideFor(teamId, nextRound);
  const enemyBuy = buyLevelFor(enemy.credits);
  const base = { nextRound, side, allyCredits: ally.credits, enemyCredits: enemy.credits, enemyBuy, isRough };
  if (nextRound >= REGULATION_ROUNDS) return { ...base, call: "overtime" };
  if (nextRound === halfStart(nextRound)) return { ...base, call: "pistol", allyCredits: PISTOL_CREDITS, enemyCredits: PISTOL_CREDITS, enemyBuy: "eco" };
  if (ally.credits >= FULL_BUY_COST) return { ...base, call: "full" };
  return { ...base, call: shouldSave(buys, side, enemyBuy) ? "eco" : "force" };
}
