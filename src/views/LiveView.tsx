import { useState } from "react";

import { AsyncContent, Card, Icon, IconButton, PlayerCardArt, ProgressBar, RankBadge } from "../components/ui";
import { WEEKLY_MISSION_TYPE } from "../constants";
import { formatNumber, formatQueue } from "../format";
import { useAsync, useRiotClient } from "../hooks";
import { fetchMissionsById, fetchPlayerTitle } from "../riot/content";
import type { Party, PartyMember } from "../riot/types";

function MemberRow({ member }: { member: PartyMember }) {
  return (
    <div className="row member-row">
      <PlayerCardArt cardId={member.playerCardId} variant="smallArt" />
      <div className="member-name">
        <span>
          {member.gameName}
          <span className="tag">#{member.tagLine}</span>
        </span>
        <small className={member.isReady ? "ready" : "not-ready"}>{member.isReady ? "Ready" : "Not ready"}</small>
      </div>
      {member.isOwner && <span className="owner-dot" title="Party leader" />}
      <RankBadge tier={member.competitiveTier} size="small" />
    </div>
  );
}

function QueueButton({ party, onToggled }: { party: Party; onToggled: () => void }) {
  const client = useRiotClient();
  const [actionError, setActionError] = useState<string | null>(null);

  const toggleQueue = async () => {
    try {
      await client.setQueueing(party.id, !party.isQueueing);
      setActionError(null);
      onToggled();
    } catch (reason) {
      setActionError(String(reason));
    }
  };

  return (
    <>
      <div className="party-footer">
        <span className="pill">{formatQueue(party.queueId)}</span>
        <button className={party.isQueueing ? "button primary queueing" : "button primary"} onClick={toggleQueue}>
          <Icon name={party.isQueueing ? "stop" : "play"} />
          {party.isQueueing ? "Stop queue" : "Start"}
        </button>
      </div>
      {actionError && <p className="error-text">{actionError}</p>}
    </>
  );
}

function PartyCard() {
  const client = useRiotClient();
  const party = useAsync(() => client.getParty(), [client]);
  return (
    <Card title="Party" action={<IconButton icon="refresh" label="Refresh party" onClick={party.reload} />}>
      <AsyncContent state={party}>
        {(data) => (
          <>
            <div className="row-stack">
              {data.members.map((member) => (
                <MemberRow key={member.puuid} member={member} />
              ))}
            </div>
            <QueueButton party={data} onToggled={party.reload} />
          </>
        )}
      </AsyncContent>
    </Card>
  );
}

function LoadoutCard() {
  const client = useRiotClient();
  const identity = useAsync(() => client.getIdentity(), [client]);
  const title = useAsync(
    async () => (identity.data ? fetchPlayerTitle(identity.data.playerTitleId) : null),
    [identity.data?.playerTitleId],
  );
  return (
    <Card title="Loadout">
      <AsyncContent state={identity} skeletonRows={2}>
        {(data) => (
          <>
            <div className="banner">
              <PlayerCardArt cardId={data.playerCardId} variant="wideArt" />
            </div>
            <div className="row-stack">
              <div className="row">
                <span>Title</span>
                <span className="muted">{title.data?.titleText ?? "None"}</span>
              </div>
              <div className="row">
                <span>Account level</span>
                <span className="muted">{data.accountLevel}</span>
              </div>
            </div>
          </>
        )}
      </AsyncContent>
    </Card>
  );
}

function MissionsCard() {
  const client = useRiotClient();
  const missions = useAsync(async () => {
    const [progress, missionsById] = await Promise.all([client.getMissions(), fetchMissionsById()]);
    return progress
      .map((entry) => ({ ...entry, mission: missionsById.get(entry.missionId) }))
      .filter((entry) => entry.mission?.type === WEEKLY_MISSION_TYPE);
  }, [client]);

  return (
    <Card title="Weekly missions" action={<IconButton icon="refresh" label="Refresh missions" onClick={missions.reload} />}>
      <AsyncContent state={missions}>
        {(entries) => (
          <div className="row-stack">
            {entries.length === 0 && <p className="muted">No weekly missions right now</p>}
            {entries.map(({ missionId, progress, isComplete, mission }) => (
              <div key={missionId} className={`mission ${isComplete ? "complete" : ""}`}>
                <div className="mission-head">
                  <span>{mission?.title}</span>
                  <span className="muted">+{formatNumber(mission?.xpGrant ?? 0)} XP</span>
                </div>
                <ProgressBar value={progress} max={mission?.progressToComplete ?? 0} />
                <small className="muted">
                  {formatNumber(progress)} / {formatNumber(mission?.progressToComplete ?? 0)}
                </small>
              </div>
            ))}
          </div>
        )}
      </AsyncContent>
    </Card>
  );
}

export function LiveView() {
  return (
    <div className="columns">
      <div className="column">
        <PartyCard />
        <LoadoutCard />
      </div>
      <div className="column">
        <MissionsCard />
      </div>
    </div>
  );
}
