import { formatSigned } from "./format";
import type { RoundFacts } from "./riot/types";

export type CardResult = "win" | "loss" | "draw";

export interface ShareGame {
  map: string;
  score: string;
  killLine: string;
  rrEarned: number | null;
  won: boolean;
}

export interface ShareCard {
  context: string;
  player: string;
  headline: string;
  result: CardResult;
  rrEarned: number | null;
  figures: { label: string; value: string }[];
  rounds: RoundFacts[];
  games: ShareGame[];
  portrait: string | null;
}

const WIDTH = 1200;
const HEIGHT = 675;
const MARGIN = 56;
const PANEL_LEFT = 740;
const TEXT_WIDTH = PANEL_LEFT - MARGIN * 2;
const PORTRAIT_HEIGHT = 1080;
const PORTRAIT_TOP = -96;
const REGULATION_HALF = 12;
const HALF_GAP = 14;
const ROUND_GAP = 4;
const ROUND_HEIGHT = 30;
const ROUNDS_TOP = 520;
const ROUNDS_CAPTION_TOP = 576;
const KILL_SIZE = 5;
const KILL_STEP = 9;
const MAX_GAMES = 5;
const GAMES_TOP = 440;
const GAME_STEP = 34;
const GAME_SCORE_LEFT = 250;
const GAME_KILLS_LEFT = 370;
const FIGURES_BASELINE = { rounds: 400, games: 342 };
const FIGURE_LABEL_OFFSET = 28;

const COLORS = {
  paper: "#0e1013",
  ink: "#eceef2",
  soft: "#b7bcc6",
  muted: "#8a92a0",
  gain: "#4fd18b",
  drop: "#ff6159",
  accent: "#ff5a4e",
  lostRound: "#4a2b2e",
};
const PANEL_COLORS: Record<CardResult, string> = { win: "#1c3036", loss: "#3a2023", draw: "#1e232c" };
const HEADLINE_COLORS: Record<CardResult, string> = { win: COLORS.gain, loss: COLORS.drop, draw: COLORS.ink };

const font = (weight: number, size: number) => `${weight} ${size}px Inter`;
const FONT_WEIGHTS = [500, 700];

interface TextStyle {
  font: string;
  color: string;
  align?: CanvasTextAlign;
}

function drawText(context: CanvasRenderingContext2D, text: string, [x, y]: [number, number], style: TextStyle): number {
  context.font = style.font;
  context.fillStyle = style.color;
  context.textAlign = style.align ?? "left";
  context.fillText(text, x, y);
  return context.measureText(text).width;
}

async function loadPortrait(url: string): Promise<ImageBitmap> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Agent art failed to load: ${response.status}`);
  return createImageBitmap(await response.blob());
}

async function drawPanel(context: CanvasRenderingContext2D, card: ShareCard) {
  context.fillStyle = PANEL_COLORS[card.result];
  context.fillRect(PANEL_LEFT, 0, WIDTH - PANEL_LEFT, HEIGHT);
  if (!card.portrait) return;
  const portrait = await loadPortrait(card.portrait);
  const width = (portrait.width / portrait.height) * PORTRAIT_HEIGHT;
  context.save();
  context.beginPath();
  context.rect(PANEL_LEFT, 0, WIDTH - PANEL_LEFT, HEIGHT);
  context.clip();
  context.drawImage(portrait, (PANEL_LEFT + WIDTH - width) / 2, PORTRAIT_TOP, width, PORTRAIT_HEIGHT);
  context.restore();
}

function drawHeader(context: CanvasRenderingContext2D, card: ShareCard) {
  drawText(context, card.player, [MARGIN, 82], { font: font(700, 30), color: COLORS.ink });
  drawText(context, card.context, [MARGIN, 116], { font: font(500, 21), color: COLORS.muted });
  const headlineWidth = drawText(context, card.headline, [MARGIN - 6, 268], {
    font: font(700, 156),
    color: HEADLINE_COLORS[card.result],
  });
  if (card.rrEarned === null) return;
  drawText(context, `${formatSigned(card.rrEarned)} RR`, [MARGIN + headlineWidth + 18, 268], {
    font: font(700, 36),
    color: COLORS.ink,
  });
}

function drawFigures(context: CanvasRenderingContext2D, card: ShareCard) {
  const baseline = card.games.length > 0 ? FIGURES_BASELINE.games : FIGURES_BASELINE.rounds;
  const widths = card.figures.map((figure) => {
    context.font = font(700, 36);
    return context.measureText(figure.value).width;
  });
  const gap = (TEXT_WIDTH - widths.reduce((total, width) => total + width, 0)) / Math.max(card.figures.length - 1, 1);
  let left = MARGIN;
  card.figures.forEach((figure, index) => {
    drawText(context, figure.value, [left, baseline], { font: font(700, 36), color: COLORS.ink });
    drawText(context, figure.label, [left, baseline + FIGURE_LABEL_OFFSET], { font: font(500, 18), color: COLORS.muted });
    left += widths[index] + gap;
  });
}

function drawRounds(context: CanvasRenderingContext2D, rounds: RoundFacts[]) {
  if (rounds.length === 0) return;
  const halfGaps = (Math.ceil(rounds.length / REGULATION_HALF) - 1) * HALF_GAP;
  const step = (TEXT_WIDTH - halfGaps + ROUND_GAP) / rounds.length;
  rounds.forEach((round, index) => {
    const left = MARGIN + index * step + Math.floor(index / REGULATION_HALF) * HALF_GAP;
    context.fillStyle = round.won ? COLORS.gain : COLORS.lostRound;
    context.fillRect(left, ROUNDS_TOP, step - ROUND_GAP, ROUND_HEIGHT);
    context.fillStyle = COLORS.ink;
    for (let kill = 1; kill <= round.kills; kill += 1) {
      context.fillRect(left, ROUNDS_TOP - kill * KILL_STEP, step - ROUND_GAP, KILL_SIZE);
    }
  });
  drawText(context, "Every round, stripes are my kills", [MARGIN, ROUNDS_CAPTION_TOP], {
    font: font(500, 18),
    color: COLORS.muted,
  });
}

function drawGames(context: CanvasRenderingContext2D, games: ShareGame[]) {
  const shown = games.slice(0, MAX_GAMES);
  shown.forEach((game, index) => {
    const y = GAMES_TOP + index * GAME_STEP;
    drawText(context, game.map, [MARGIN, y], { font: font(500, 21), color: COLORS.ink });
    drawText(context, game.score, [GAME_SCORE_LEFT, y], {
      font: font(700, 21),
      color: game.won ? COLORS.gain : COLORS.drop,
    });
    drawText(context, game.killLine, [GAME_KILLS_LEFT, y], { font: font(500, 21), color: COLORS.soft });
    if (game.rrEarned === null) return;
    drawText(context, `${formatSigned(game.rrEarned)} RR`, [MARGIN + TEXT_WIDTH, y], {
      font: font(500, 21),
      color: COLORS.soft,
      align: "right",
    });
  });
  if (games.length <= shown.length) return;
  drawText(context, `and ${games.length - shown.length} earlier`, [MARGIN + TEXT_WIDTH, HEIGHT - 40], {
    font: font(500, 18),
    color: COLORS.muted,
    align: "right",
  });
}

function drawSignature(context: CanvasRenderingContext2D) {
  const width = drawText(context, "valdesk", [MARGIN, HEIGHT - 40], { font: font(700, 22), color: COLORS.ink });
  drawText(context, ".app", [MARGIN + width, HEIGHT - 40], { font: font(700, 22), color: COLORS.accent });
}

export async function renderShareCard(card: ShareCard): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is not available");
  await Promise.all(FONT_WEIGHTS.map((weight) => document.fonts.load(font(weight, 20))));
  context.fillStyle = COLORS.paper;
  context.fillRect(0, 0, WIDTH, HEIGHT);
  await drawPanel(context, card);
  drawHeader(context, card);
  drawFigures(context, card);
  if (card.games.length > 0) drawGames(context, card.games);
  else drawRounds(context, card.rounds);
  drawSignature(context);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not create the picture"))), "image/png"),
  );
}
