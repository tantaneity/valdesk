export const ALL_SAVED_MATCHES = 10_000;
export const CONTENT_API = "https://valorant-api.com/v1";

export const CURRENCY = {
  valorantPoints: "85ad13f7-3d1b-5128-9eb2-7cd8ee0b5741",
  radianite: "e59aa87c-4cbf-517a-5983-6e81511be9b7",
  kingdomCredits: "85ca954a-41f2-ce94-9b45-8ca3dd39a00d",
} as const;

export const RANKED_HISTORY_SIZE = 10;
export const COMPETITIVE_QUEUE = "competitive";
export const MATCHMAKING_STATE = "MATCHMAKING";
export const WEEKLY_MISSION_TYPE = "EAresMissionType::Weekly";
export const ITEM_TYPE = {
  skinLevel: "e7c63390-eda7-46e0-bb7a-a6abdacd2433",
  skinChroma: "3ad1b2b2-acdb-4524-852f-954a76ddae0a",
  buddy: "dd3bf334-87f3-40bd-b043-682a57a8dc3a",
  playerCard: "3f296c07-64c3-494c-923b-fe692a4fa1bd",
  playerTitle: "de7caa6b-adf7-4588-bbd1-143831e786c6",
  spray: "d5f120f8-ff8c-4aac-92ea-f2b5acbe9475",
} as const;
export const SPRAY_SLOTS = 4;

export const SUPPORT_URL = "https://ko-fi.com/tantaneity";
export const PLAYER_PREVIEW_MATCHES = 5;
export const PLAYER_FULL_MATCHES = 100;

export const STAT_TIPS: Record<string, string> = {
  "ACS": "Average combat score per round",
  "ADR": "Average damage per round",
  "HS": "Headshot share of your hits",
  "FK / FD": "First kills / first deaths of a round",
  "KAST": "Share of rounds with a kill, assist, survival or traded death",
  "K / D / A": "Kills / deaths / assists",
  "K / D": "Kills per death",
  "RR": "Rank rating won or lost",
};
