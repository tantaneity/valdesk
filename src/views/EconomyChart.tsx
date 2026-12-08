import { Card, Legend } from "../components/ui";
import { formatNumber } from "../format";
import type { RoundFacts, TeamEconomy } from "../riot/types";

const COLUMN_WIDTH = 40;
const COLUMN_GAP = 10;
const HALF_HEIGHT = 110;
const AXIS_GUTTER = 44;
const LABEL_BAND = 22;
const AXIS_LABEL_OFFSET = 4;
const SCALE_STEP = 1000;

const stackOf = (economy: TeamEconomy) => economy.loadout + economy.bank;

function describeEconomy(round: RoundFacts): string {
  const side = (label: string, economy: TeamEconomy) =>
    `${label}: ${formatNumber(economy.loadout)} loadout, ${formatNumber(economy.bank)} bank`;
  return [`Round ${round.number + 1} ${round.won ? "won" : "lost"}`, side("team", round.teamEconomy), side("enemy", round.enemyEconomy)].join(
    " · ",
  );
}

const ECONOMY_LEGEND = [
  { swatch: "gain", label: "Team loadout" },
  { swatch: "gain-faint", label: "Team bank" },
  { swatch: "drop", label: "Enemy loadout" },
  { swatch: "drop-faint", label: "Enemy bank" },
] as const;

export function EconomyChart({ rounds }: { rounds: RoundFacts[] }) {
  const peak = Math.max(...rounds.flatMap((round) => [stackOf(round.teamEconomy), stackOf(round.enemyEconomy)]));
  if (rounds.length === 0 || peak === 0) return null;
  const scaleMax = Math.ceil(peak / SCALE_STEP) * SCALE_STEP;
  const width = AXIS_GUTTER + rounds.length * (COLUMN_WIDTH + COLUMN_GAP);
  const height = HALF_HEIGHT * 2 + LABEL_BAND;
  const middle = HALF_HEIGHT;
  const length = (value: number) => (value / scaleMax) * (HALF_HEIGHT - AXIS_LABEL_OFFSET);

  return (
    <Card title="Economy">
      <figure className="economy">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Average loadout and bank per player each round">
          <text className="trend-axis" x={0} y={AXIS_LABEL_OFFSET * 3}>
            {formatNumber(scaleMax)}
          </text>
          <text className="trend-axis" x={0} y={HALF_HEIGHT * 2}>
            {formatNumber(scaleMax)}
          </text>
          <line className="economy-axis" x1={AXIS_GUTTER} x2={width} y1={middle} y2={middle} />
          {rounds.map((round, index) => {
            const left = AXIS_GUTTER + index * (COLUMN_WIDTH + COLUMN_GAP);
            const teamLoadout = length(round.teamEconomy.loadout);
            const teamBank = length(round.teamEconomy.bank);
            const enemyLoadout = length(round.enemyEconomy.loadout);
            const enemyBank = length(round.enemyEconomy.bank);
            return (
              <g
                key={round.number}
                className={round.won ? "economy-round won" : "economy-round"}
                data-tip={describeEconomy(round)}
              >
                <rect className="team-bank" x={left} y={middle - teamLoadout - teamBank} width={COLUMN_WIDTH} height={teamBank} />
                <rect className="team-loadout" x={left} y={middle - teamLoadout} width={COLUMN_WIDTH} height={teamLoadout} />
                <rect className="enemy-loadout" x={left} y={middle} width={COLUMN_WIDTH} height={enemyLoadout} />
                <rect className="enemy-bank" x={left} y={middle + enemyLoadout} width={COLUMN_WIDTH} height={enemyBank} />
                <text className="trend-axis economy-number" x={left + COLUMN_WIDTH / 2} y={height - AXIS_LABEL_OFFSET}>
                  {round.number + 1}
                </text>
              </g>
            );
          })}
        </svg>
        <Legend items={ECONOMY_LEGEND} />
      </figure>
    </Card>
  );
}
