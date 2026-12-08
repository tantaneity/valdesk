import type { CSSProperties } from "react";

import { AsyncContent, Card } from "../components/ui";
import { formatClock, formatDecimal, formatNumber, formatPercent, formatSignedPercent } from "../format";
import { useAsync, useNavigator, useRiotClient, useSync } from "../hooks";
import { fetchMapsByUrl } from "../riot/content";
import type { GameMap } from "../riot/content";
import type { BuyAdvice, BuyLevel, CoachAction, CoachReport, CoachSide, Impact, ModelQuality } from "../riot/types";

const ACTION_LABELS: Record<CoachAction, string> = {
  firstKill: "First blood",
  kill: "Other kills",
  defuse: "Defuses",
  plant: "Plants",
  death: "Other deaths",
  firstDeath: "Dying first",
};

const ACTION_ORDER: CoachAction[] = ["firstKill", "kill", "defuse", "plant", "death", "firstDeath"];
const SIDE_LABELS: Record<CoachSide, string> = { attack: "Attack", defense: "Defense" };
const BUY_LABELS: Record<BuyLevel, string> = { eco: "Eco", half: "Half buy", full: "Full buy" };
const ENEMY_BUY_LABELS: Record<BuyLevel, string> = { eco: "They eco", half: "They half buy", full: "They full buy" };

const swingTone = (value: number) => (value >= 0 ? "gain" : "drop");
const sideOf = (impact: Impact, side: CoachSide) => impact.sides.find((slice) => slice.key === side);

function Headline({ report, impact }: { report: CoachReport; impact: Impact }) {
  const attack = sideOf(impact, "attack");
  const defense = sideOf(impact, "defense");
  const figures = [
    { label: "win chance you add per round", value: formatSignedPercent(impact.perRound), hint: `${impact.rounds} rounds` },
    { label: "lobby average", value: formatSignedPercent(impact.lobbyPerRound), hint: "everyone in your matches" },
    { label: "on attack", value: attack ? formatSignedPercent(attack.perRound) : "·", hint: `${attack?.rounds ?? 0} rounds` },
    { label: "on defense", value: defense ? formatSignedPercent(defense.perRound) : "·", hint: `${defense?.rounds ?? 0} rounds` },
    { label: "rounds called right", value: formatPercent(report.quality.modelAccuracy), hint: "on matches the model never saw" },
    { label: "rounds learned from", value: formatNumber(report.quality.rounds), hint: `${report.quality.matches} matches` },
  ];
  return (
    <div className="summary-strip">
      {figures.map((figure) => (
        <div key={figure.label} title={figure.hint}>
          <strong>{figure.value}</strong>
          <span className="label">{figure.label}</span>
        </div>
      ))}
    </div>
  );
}

function ActionsCard({ impact }: { impact: Impact }) {
  const actions = ACTION_ORDER.flatMap((kind) => impact.actions.filter((action) => action.kind === kind));
  return (
    <Card title="What your plays are worth">
      <div className="coach-table">
        {actions.map((action) => (
          <div key={action.kind} className="coach-row">
            <span>{ACTION_LABELS[action.kind]}</span>
            <span className="muted">{action.count} times</span>
            <strong className={swingTone(action.average)}>{formatSignedPercent(action.average)}</strong>
          </div>
        ))}
      </div>
      <p className="muted coach-note">Average change in your team's chance to win the round, right as it happened.</p>
    </Card>
  );
}

function MapsCard({ impact, mapsByUrl }: { impact: Impact; mapsByUrl: Map<string, GameMap> }) {
  return (
    <Card title="Maps">
      <div className="coach-table">
        {impact.maps.map((slice) => (
          <div key={slice.key} className="coach-row">
            <span>{mapsByUrl.get(slice.key)?.displayName ?? "Unknown map"}</span>
            <span className="muted">{slice.rounds} rounds</span>
            <strong className={swingTone(slice.perRound)}>{formatSignedPercent(slice.perRound)}</strong>
          </div>
        ))}
      </div>
      <p className="muted coach-note">Win chance you add per round on each map.</p>
    </Card>
  );
}

function BuyRow({ advice }: { advice: BuyAdvice }) {
  const shouldSave = advice.saveThenBuy > advice.forceNow;
  return (
    <div className="buy-row">
      <span>{ENEMY_BUY_LABELS[advice.enemyBuy]}</span>
      {advice.options.map((option) => (
        <span
          key={option.buy}
          className="heat"
          title={BUY_LABELS[option.buy]}
          style={{ "--heat": formatPercent(option.winProbability) } as CSSProperties}
        >
          {formatPercent(option.winProbability)}
        </span>
      ))}
      <strong>
        <span className={shouldSave ? "verdict verdict-save" : "verdict verdict-force"}>
          {shouldSave ? "Save, then buy" : "Force"}
        </span>
      </strong>
    </div>
  );
}

function BuyCard({ buys }: { buys: BuyAdvice[] }) {
  return (
    <Card title="Buy calls">
      {(["attack", "defense"] as const).map((side) => (
        <div key={side} className="buy-table">
          <div className="buy-row buy-head">
            <span>{SIDE_LABELS[side]}</span>
            <span>Eco</span>
            <span>Half</span>
            <span>Full</span>
            <span>When you can't full buy</span>
          </div>
          {buys
            .filter((advice) => advice.side === side)
            .map((advice) => (
              <BuyRow key={advice.enemyBuy} advice={advice} />
            ))}
        </div>
      ))}
      <p className="muted coach-note">
        Round win chance for each buy against theirs. The call weighs two rounds: saving now for a full buy next, or
        forcing now and living with the money it leaves.
      </p>
    </Card>
  );
}

function CostlyDeathsCard({ impact, mapsByUrl }: { impact: Impact; mapsByUrl: Map<string, GameMap> }) {
  const client = useRiotClient();
  const navigator = useNavigator();
  return (
    <Card title="Deaths that cost the most">
      <div className="coach-table">
        {impact.costlyMoments.map((moment) => (
          <button
            key={`${moment.matchId}-${moment.round}-${moment.timeMs}`}
            className="coach-row clickable"
            onClick={() => navigator.open({ kind: "match", matchId: moment.matchId, focusPuuid: client.puuid })}
          >
            <span>
              {mapsByUrl.get(moment.mapId)?.displayName ?? "Unknown map"} · round {moment.round + 1} ·{" "}
              {formatClock(moment.timeMs)}
            </span>
            <span className="muted">
              {moment.alliesAlive}v{moment.enemiesAlive} on {SIDE_LABELS[moment.side].toLowerCase()}
              {moment.wasFirst ? ", first death" : ""}
            </span>
            <strong className="drop">{formatSignedPercent(moment.cost)}</strong>
          </button>
        ))}
      </div>
    </Card>
  );
}

function ModelCard({ quality }: { quality: ModelQuality }) {
  const beatsBaseline = quality.modelLogLoss < quality.baselineLogLoss;
  return (
    <Card title="The model">
      <div className="coach-table">
        <div className="coach-row">
          <span>Learned from</span>
          <span className="muted">{formatNumber(quality.trainingSamples)} moments</span>
          <strong>{quality.matches} matches</strong>
        </div>
        <div className="coach-row">
          <span>Checked on</span>
          <span className="muted">every fifth match, held out</span>
          <strong>{formatNumber(quality.testSamples)} moments</strong>
        </div>
        <div className="coach-row">
          <span>Accuracy</span>
          <span className="muted">alive-count table gets {formatPercent(quality.baselineAccuracy)}</span>
          <strong className={swingTone(quality.modelAccuracy - quality.baselineAccuracy)}>
            {formatPercent(quality.modelAccuracy)}
          </strong>
        </div>
        <div className="coach-row">
          <span>Log loss</span>
          <span className="muted">table gets {formatDecimal(quality.baselineLogLoss, 3)}, lower is better</span>
          <strong className={beatsBaseline ? "gain" : "drop"}>{formatDecimal(quality.modelLogLoss, 3)}</strong>
        </div>
      </div>
      <p className="muted coach-note">
        A small neural network reads who's alive, what they bought, the clock and the spike, then guesses who takes the
        round. It retrains on this machine whenever new matches land.
        {beatsBaseline ? "" : " It isn't beating the simple table yet, so treat the numbers loosely until more matches are saved."}
      </p>
    </Card>
  );
}

export function CoachView() {
  const client = useRiotClient();
  const { dataVersion } = useSync();
  const state = useAsync(() => Promise.all([client.getCoachReport(), fetchMapsByUrl()]), [client, dataVersion]);
  return (
    <AsyncContent state={state} skeletonRows={6}>
      {([report, mapsByUrl]) =>
        report === null ? (
          <p className="empty-note">The coach needs about 200 saved rounds to learn from. Sync a few more matches.</p>
        ) : (
          <div className="stack">
            {report.impact && <Headline report={report} impact={report.impact} />}
            <div className="columns">
              {report.impact && <ActionsCard impact={report.impact} />}
              <BuyCard buys={report.buys} />
              {report.impact && <MapsCard impact={report.impact} mapsByUrl={mapsByUrl} />}
              {report.impact && <CostlyDeathsCard impact={report.impact} mapsByUrl={mapsByUrl} />}
              <ModelCard quality={report.quality} />
            </div>
          </div>
        )
      }
    </AsyncContent>
  );
}
