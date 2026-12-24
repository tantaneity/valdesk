import { useState } from "react";

import { AsyncContent, Card, Figures, Legend, ModePicker, TabSections } from "../components/ui";
import { formatDecimal, formatPercent } from "../format";
import { useAsync, useNavigator, useRiotClient, useSync } from "../hooks";
import { ALL_SAVED_MATCHES } from "../constants";
import { fetchAgentsById, fetchMapsByUrl, fetchWeaponsById } from "../riot/content";
import type { Agent, GameMap, Weapon } from "../riot/content";
import { countModes, hasStandardEconomy, inMode } from "../riot/modes";
import type { ItemKills, MapSides, MatchRow, RoundStats, Tally } from "../riot/types";
import { isRoundBased, ModeOverview, perRound, SummaryStrip } from "./MatchesView";

const TREND_MATCHES = 30;
const TREND_WINDOW = 5;
const CHART_WIDTH = 1080;
const CHART_HEIGHT = 220;
const CHART_PADDING = 14;
const AXIS_GUTTER = 40;
const AXIS_LABEL_OFFSET = 4;
const ROUNDS_PER_HUNDRED = 100;
const WEAPON_ROWS = 8;
const STATS_TABS = [
  { id: "overview", label: "Overview" },
  { id: "economy", label: "Economy & clutches" },
  { id: "weapons", label: "Weapons & teammates" },
  { id: "maps", label: "Maps" },
] as const;
const ARCADE_TABS = [
  { id: "overview", label: "Overview" },
  { id: "weapons", label: "Weapons & teammates" },
] as const;
const RATE_LEGEND = [
  { swatch: "gain", label: "Above your usual round win rate" },
  { swatch: "drop", label: "Below it" },
  { swatch: "tick", label: "Tick marks your usual rate" },
] as const;
const TREND_LEGEND = [
  { swatch: "accent", label: `${TREND_WINDOW} game average` },
  { swatch: "dash", label: "Your mean" },
  { swatch: "gain", label: "Win" },
  { swatch: "hollow", label: "Loss" },
] as const;

const TALLY_LABELS: Record<string, string> = {
  attack: "Attack",
  defense: "Defense",
  myKill: "You took first blood",
  teamKill: "A teammate took first blood",
  myDeath: "You died first",
  teamDeath: "A teammate died first",
  pistol: "Pistol",
  eco: "Eco",
  half: "Half buy",
  full: "Full buy",
};

const TALLY_HINTS: Record<string, string> = {
  eco: "team loadout under 2000",
  half: "2000 to 3900",
  full: "3900 and up",
};

const MULTIKILL_LABELS: Record<string, string> = { "2": "2K", "3": "3K", "4": "4K", "5": "Ace" };
const DAMAGE_TYPE_LABELS: Record<string, string> = {
  ability: "Abilities",
  bomb: "Spike",
  fall: "Fall damage",
  melee: "Melee",
};

const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0);
const tallyOf = (tallies: Tally[], key: string) => tallies.find((tally) => tally.key === key);

interface RateRow {
  key: string;
  label: string;
  hint?: string;
  rounds: number;
  won: number;
}

interface RateTableProps {
  rows: RateRow[];
  baseline: number | null;
  unit?: string;
}

function rateTone(winRate: number, baseline: number | null, isEmpty: boolean): string {
  if (isEmpty || baseline === null) return isEmpty ? "muted" : "";
  return winRate >= baseline ? "gain" : "drop";
}

function RateTable({ rows, baseline, unit = "rounds" }: RateTableProps) {
  return (
    <div className="rate-table">
      {rows.map((row) => {
        const winRate = share(row.won, row.rounds);
        const isEmpty = row.rounds === 0;
        return (
          <div key={row.key} className="rate-row">
            <div>
              <span>{row.label}</span>
              {row.hint && <small className="muted">{row.hint}</small>}
            </div>
            <span className="muted">
              {row.won} / {row.rounds} {unit}
            </span>
            <strong className={rateTone(winRate, baseline, isEmpty)}>
              {isEmpty ? "·" : formatPercent(winRate)}
            </strong>
            <div className="rate-bar">
              <span style={{ width: `${winRate * 100}%` }} />
              {baseline !== null && <i style={{ left: `${baseline * 100}%` }} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function toRows(tallies: Tally[], labels: Record<string, string>, hints: Record<string, string> = {}): RateRow[] {
  return tallies.map((tally) => ({ ...tally, label: labels[tally.key] ?? tally.key, hint: hints[tally.key] }));
}

function Headline({ stats }: { stats: RoundStats }) {
  const myKill = tallyOf(stats.openings, "myKill")?.rounds ?? 0;
  const myDeath = tallyOf(stats.openings, "myDeath")?.rounds ?? 0;
  const clutchAttempts = stats.clutches.reduce((total, tally) => total + tally.rounds, 0);
  const clutchesWon = stats.clutches.reduce((total, tally) => total + tally.won, 0);
  const attack = tallyOf(stats.sides, "attack");
  const defense = tallyOf(stats.sides, "defense");
  const hasSides = Boolean(attack?.rounds || defense?.rounds);
  const figures = [
    { label: "KAST", value: formatPercent(share(stats.kastRounds, stats.rounds)), hint: "rounds with a kill, assist, survival or trade" },
    { label: "deaths traded", value: formatPercent(share(stats.tradedDeaths, stats.deaths)), hint: "a teammate killed your killer within 5 s" },
    { label: "opening duels won", value: formatPercent(share(myKill, myKill + myDeath)), hint: `${myKill} won, ${myDeath} lost` },
    ...(hasSides
      ? [
          { label: "attack rounds won", value: formatPercent(share(attack?.won ?? 0, attack?.rounds ?? 0)), hint: `${attack?.rounds ?? 0} rounds` },
          { label: "defense rounds won", value: formatPercent(share(defense?.won ?? 0, defense?.rounds ?? 0)), hint: `${defense?.rounds ?? 0} rounds` },
        ]
      : []),
    { label: "clutches won", value: `${clutchesWon} / ${clutchAttempts}`, hint: "last alive with enemies standing" },
  ];
  return (
    <Figures figures={figures} />
  );
}

function MultikillGrid({ stats }: { stats: RoundStats }) {
  return (
    <div className="multikill-grid">
      {stats.multikills.map((tally) => (
        <div key={tally.key}>
          <strong>{tally.rounds}</strong>
          <span className="label">{MULTIKILL_LABELS[tally.key] ?? tally.key}</span>
          <small className="muted">
            {formatDecimal(share(tally.rounds, stats.rounds) * ROUNDS_PER_HUNDRED)} per 100 rounds
          </small>
        </div>
      ))}
    </div>
  );
}

function itemName(item: ItemKills, weaponsById: Map<string, Weapon>): string {
  return weaponsById.get(item.item)?.displayName ?? DAMAGE_TYPE_LABELS[item.item] ?? "Other";
}

function WeaponList({ weapons, weaponsById }: { weapons: ItemKills[]; weaponsById: Map<string, Weapon> }) {
  const totalKills = weapons.reduce((total, weapon) => total + weapon.kills, 0);
  const top = weapons[0]?.kills ?? 0;
  return (
    <div className="weapon-list">
      {weapons.slice(0, WEAPON_ROWS).map((weapon) => {
        const icon = weaponsById.get(weapon.item)?.displayIcon;
        return (
          <div key={weapon.item} className="weapon-row">
            <span className="weapon-icon">{icon && <img src={icon} alt="" />}</span>
            <span>{itemName(weapon, weaponsById)}</span>
            <div className="share-bar">
              <span style={{ width: `${share(weapon.kills, top) * 100}%` }} />
            </div>
            <strong>{weapon.kills}</strong>
            <span className="muted">{formatPercent(share(weapon.kills, totalKills))}</span>
          </div>
        );
      })}
    </div>
  );
}

function rollingAverage(values: number[], window: number): number[] {
  return values.map((_, index) => {
    const slice = values.slice(Math.max(0, index - window + 1), index + 1);
    return slice.reduce((total, value) => total + value, 0) / slice.length;
  });
}

const resultLabel = (match: MatchRow) => {
  const outcome = match.won ? "won" : "lost";
  return isRoundBased(match) ? `${outcome} ${match.roundsWon}–${match.roundsLost}` : `${outcome}, ${match.kills} kills`;
};

interface TrendMetric {
  label: string;
  digits: number;
  valueOf: (match: MatchRow) => number;
}

const SCORE_METRIC: TrendMetric = { label: "ACS", digits: 0, valueOf: (match) => perRound(match.score, match) };
const DUEL_METRIC: TrendMetric = { label: "K / D", digits: 2, valueOf: (match) => match.kills / Math.max(match.deaths, 1) };

function TrendChart({ matches, metric }: { matches: MatchRow[]; metric: TrendMetric }) {
  const games = matches.slice(0, TREND_MATCHES).reverse();
  if (games.length < TREND_WINDOW) return <p className="empty-note">The form chart needs a few more games in this mode.</p>;
  const scores = games.map(metric.valueOf);
  const average = rollingAverage(scores, TREND_WINDOW);
  const low = Math.min(...scores);
  const high = Math.max(...scores);
  const x = (index: number) =>
    AXIS_GUTTER + (index / (games.length - 1)) * (CHART_WIDTH - AXIS_GUTTER - CHART_PADDING);
  const y = (value: number) =>
    CHART_HEIGHT - CHART_PADDING - share(value - low, high - low) * (CHART_HEIGHT - CHART_PADDING * 2);
  const overall = scores.reduce((total, value) => total + value, 0) / scores.length;
  return (
    <figure className="trend">
      <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`} role="img" aria-label={`${metric.label} per game`}>
        {[high, overall, low].map((value) => (
          <text key={value} className="trend-axis" x={0} y={y(value) + AXIS_LABEL_OFFSET}>
            {formatDecimal(value, metric.digits)}
          </text>
        ))}
        <line className="trend-mean" x1={AXIS_GUTTER} x2={CHART_WIDTH - CHART_PADDING} y1={y(overall)} y2={y(overall)} />
        <polyline className="trend-line" points={average.map((value, index) => `${x(index)},${y(value)}`).join(" ")} />
        {games.map((game, index) => (
          <circle
            key={game.matchId}
            className={game.won ? "trend-dot win" : "trend-dot"}
            cx={x(index)}
            cy={y(scores[index])}
            r={4}
            data-tip={`${formatDecimal(scores[index], metric.digits)} ${metric.label} · ${resultLabel(game)}`}
          />
        ))}
      </svg>
      <Legend items={TREND_LEGEND} />
    </figure>
  );
}

const EVEN_ODDS = 0.5;

interface MapsTableProps {
  maps: MapSides[];
  matches: MatchRow[];
  mapsByUrl: Map<string, GameMap>;
  baseline: number;
}

function SideCell({ tally, baseline }: { tally: Tally | undefined; baseline: number }) {
  if (!tally || tally.rounds === 0) return <td className="muted">·</td>;
  const winRate = share(tally.won, tally.rounds);
  return (
    <td data-tip={`${tally.won} of ${tally.rounds} rounds`}>
      <strong className={winRate >= baseline ? "gain" : "drop"}>{formatPercent(winRate)}</strong>
    </td>
  );
}

function MapsTable({ maps, matches, mapsByUrl, baseline }: MapsTableProps) {
  const rows = maps
    .map((map) => ({ ...map, games: matches.filter((match) => match.mapId === map.mapId) }))
    .filter((row) => row.games.length > 0)
    .sort((left, right) => right.games.length - left.games.length);
  return (
    <table className="match-table breakdown">
      <thead>
        <tr>
          <th>Map</th>
          <th>Games</th>
          <th>Won</th>
          <th>Attack</th>
          <th>Defense</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const map = mapsByUrl.get(row.mapId);
          const wins = row.games.filter((match) => match.won).length;
          return (
            <tr key={row.mapId}>
              <td>
                <span className="agent-cell">
                  {map && <img className="map-thumb" src={map.listViewIcon} alt="" />}
                  {map?.displayName ?? "Unknown map"}
                </span>
              </td>
              <td>{row.games.length}</td>
              <td>{formatPercent(share(wins, row.games.length))}</td>
              <SideCell tally={tallyOf(row.sides, "attack")} baseline={baseline} />
              <SideCell tally={tallyOf(row.sides, "defense")} baseline={baseline} />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function TeammatesCard({ puuid, mode }: { puuid: string; mode: string }) {
  const client = useRiotClient();
  const navigator = useNavigator();
  const { dataVersion } = useSync();
  const state = useAsync(async () => {
    const teammates = await client.getTeammates(puuid, mode);
    const names = teammates.length > 0 ? await client.getNames(teammates.map((mate) => mate.puuid)) : new Map();
    return { teammates, names };
  }, [client, puuid, mode, dataVersion]);
  return (
    <Card title="Played with">
      <AsyncContent state={state}>
        {({ teammates, names }) =>
          teammates.length === 0 ? (
            <p className="empty-note">Nobody shared a team with you in three or more saved games of this mode.</p>
          ) : (
            <div className="rate-table">
              {teammates.map((mate) => {
                const name = names.get(mate.puuid);
                const winRate = share(mate.wins, mate.games);
                return (
                  <button
                    key={mate.puuid}
                    className="teammate-row clickable"
                    onClick={() => navigator.open({ kind: "player", puuid: mate.puuid })}
                  >
                    <span className="player-name">
                      {name?.gameName ?? "Unknown"}
                      {name?.tagLine && <span className="tag">#{name.tagLine}</span>}
                    </span>
                    <span className="muted">
                      {mate.wins} / {mate.games} won
                    </span>
                    <strong className={winRate >= EVEN_ODDS ? "gain" : "drop"}>{formatPercent(winRate)}</strong>
                  </button>
                );
              })}
            </div>
          )
        }
      </AsyncContent>
    </Card>
  );
}

interface ModeStatsProps {
  puuid: string;
  mode: string;
  matches: MatchRow[];
  mapsByUrl: Map<string, GameMap>;
  agentsById: Map<string, Agent>;
}

function ModeStats({ puuid, mode, matches, mapsByUrl, agentsById }: ModeStatsProps) {
  const client = useRiotClient();
  const { dataVersion } = useSync();
  const state = useAsync(
    () => Promise.all([client.getRoundStats(puuid, mode), fetchWeaponsById()]),
    [client, puuid, mode, dataVersion],
  );

  return (
    <AsyncContent state={state} skeletonRows={6}>
      {([stats, weaponsById]) => {
        const weaponsTab = (
          <div className="columns">
            <Card title="Kills by weapon">
              <WeaponList weapons={stats.weapons} weaponsById={weaponsById} />
            </Card>
            <TeammatesCard puuid={puuid} mode={mode} />
          </div>
        );
        if (!matches.every(isRoundBased))
          return (
            <div className="stack">
              <SummaryStrip matches={matches} />
              <TabSections options={ARCADE_TABS}>
                {(tab) =>
                  tab === "weapons" ? (
                    weaponsTab
                  ) : (
                    <>
                      <Card title="Form">
                        <TrendChart matches={matches} metric={DUEL_METRIC} />
                      </Card>
                      <ModeOverview matches={matches} mapsByUrl={mapsByUrl} agentsById={agentsById} />
                    </>
                  )
                }
              </TabSections>
            </div>
          );
        const baseline = share(
          stats.sides.reduce((total, tally) => total + tally.won, 0),
          stats.sides.reduce((total, tally) => total + tally.rounds, 0),
        );
        return (
          <div className="stack">
            <Headline stats={stats} />
            <p className="muted stats-scope">
              {stats.rounds} rounds from {stats.matches} matches · usual round win rate {formatPercent(baseline)}
            </p>
            <TabSections options={STATS_TABS}>
              {(tab) => {
                if (tab === "economy")
                  return (
                    <div className={hasStandardEconomy(mode) ? "columns" : "stack"}>
                      {hasStandardEconomy(mode) && (
                        <Card title="Economy">
                          <RateTable rows={toRows(stats.economy, TALLY_LABELS, TALLY_HINTS)} baseline={baseline} />
                          <Legend items={RATE_LEGEND} />
                        </Card>
                      )}
                      <div className="column">
                        <Card title="Clutches">
                          <RateTable
                            rows={stats.clutches.map((tally) => ({ ...tally, label: `1v${tally.key}` }))}
                            baseline={null}
                            unit="won"
                          />
                        </Card>
                        <Card title="Multikill rounds">
                          <MultikillGrid stats={stats} />
                        </Card>
                      </div>
                    </div>
                  );
                if (tab === "weapons") return weaponsTab;
                if (tab === "maps")
                  return (
                    <Card title="Maps">
                      <MapsTable maps={stats.maps} matches={matches} mapsByUrl={mapsByUrl} baseline={baseline} />
                    </Card>
                  );
                return (
                  <>
                    <Card title="Form">
                      <TrendChart matches={matches} metric={SCORE_METRIC} />
                    </Card>
                    <div className="columns">
                      <Card title="Sides">
                        <RateTable rows={toRows(stats.sides, TALLY_LABELS)} baseline={baseline} />
                        <Legend items={RATE_LEGEND} />
                      </Card>
                      <Card title="Opening duel">
                        <RateTable rows={toRows(stats.openings, TALLY_LABELS)} baseline={baseline} />
                      </Card>
                    </div>
                  </>
                );
              }}
            </TabSections>
          </div>
        );
      }}
    </AsyncContent>
  );
}

export function RoundStatsPanel({ puuid }: { puuid: string }) {
  const client = useRiotClient();
  const { dataVersion } = useSync();
  const [pickedMode, setPickedMode] = useState<string | null>(null);
  const state = useAsync(
    () => Promise.all([client.getMatches(ALL_SAVED_MATCHES, puuid), fetchMapsByUrl(), fetchAgentsById()]),
    [client, puuid, dataVersion],
  );

  return (
    <AsyncContent state={state} skeletonRows={6}>
      {([matches, mapsByUrl, agentsById]) => {
        const modes = countModes(matches);
        if (modes.length === 0) return <p className="empty-note">No matches saved yet, so nothing to break down.</p>;
        const mode = pickedMode ?? modes[0].queueId;
        return (
          <div className="stack">
            {modes.length > 1 && <ModePicker modes={modes} active={mode} onChange={setPickedMode} />}
            <ModeStats
              key={mode}
              puuid={puuid}
              mode={mode}
              matches={inMode(matches, mode)}
              mapsByUrl={mapsByUrl}
              agentsById={agentsById}
            />
          </div>
        );
      }}
    </AsyncContent>
  );
}

export function StatsView() {
  const client = useRiotClient();
  return <RoundStatsPanel puuid={client.puuid} />;
}
