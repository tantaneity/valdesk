import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { useEquippedPreset } from "../autoLoadout";
import { AsyncContent, Card, PlayerCardArt, resetTilt, tierStyle, tiltTowardPointer } from "../components/ui";
import { formatMatchDate, formatRelative } from "../format";
import { useAsync, useRiotClient } from "../hooks";
import { useLoadoutDrafts } from "../loadoutDrafts";
import { ITEM_TYPE, SPRAY_SLOTS } from "../constants";
import { fetchAgents, fetchBuddies, fetchContentTiers, fetchPlayerCards, fetchPlayerTitles, fetchSprays, fetchWeapons } from "../riot/content";
import type { Agent, Buddy, PlayerCard, PlayerTitle, Skin, Spray, Weapon } from "../riot/content";
import {
  buddyByLevel,
  equipSkin,
  freeBuddyInstance,
  isAutoEquipOn,
  isAutoPreset,
  ownedChromas,
  ownedLevels,
  ownedSkins,
  randomizeGuns,
  readFavorites,
  presetForAgent,
  readPresets,
  replaceGun,
  savePreset,
  setAutoEquip,
  withPreset,
  writeFavorites,
  writePresets,
} from "../riot/loadout";
import type { LoadoutPreset } from "../riot/loadout";
import { rememberLoadout } from "../riot/loadoutHistory";
import type { EquippedLoadout } from "../riot/loadoutHistory";
import type { GunLoadout, Inventory, Loadout } from "../riot/types";
import { describeWardrobe, draftToPreset } from "../riot/wardrobe";

const CATEGORY_ORDER = ["Sidearm", "SMG", "Shotgun", "Rifle", "Sniper", "Heavy", "Melee"];
const CATEGORY_LABELS: Record<string, string> = {
  Sidearm: "Sidearms",
  SMG: "SMGs",
  Shotgun: "Shotguns",
  Rifle: "Rifles",
  Sniper: "Snipers",
  Heavy: "Machine guns",
  Melee: "Melee",
};
const CATEGORY_PREFIX = "EEquippableCategory::";
const ESCAPE_KEY = "Escape";
const SHOWN_PRESET_AGENTS = 3;
const HISTORY_ROWS = 5;
const MAIN_WEAPONS = ["Vandal", "Phantom", "Operator", "Sheriff", "Melee"];

type Drawer = { kind: "gun"; weaponId: string } | { kind: "card" } | { kind: "title" } | { kind: "spray"; slot: number };

interface PresetDraft {
  id: string;
  name: string;
  agentIds: string[];
  isForAllAgents: boolean;
}

interface Draft {
  loadout: Loadout;
  preset: PresetDraft | null;
}

interface Catalog {
  weapons: Map<string, Weapon>;
  buddiesByLevel: Map<string, Buddy>;
  cards: PlayerCard[];
  titles: PlayerTitle[];
  sprays: Map<string, Spray>;
  agents: Agent[];
  inventory: Inventory;
}

const categoryOf = (weapon: Weapon) => weapon.category.replace(CATEGORY_PREFIX, "");
const titleName = (title: PlayerTitle | undefined) => title?.titleText || "No title";

function skinOf(weapon: Weapon, gun: GunLoadout): Skin | undefined {
  return weapon.skins.find((skin) => skin.uuid === gun.skinId);
}

function gunImage(weapon: Weapon, gun: GunLoadout): string {
  const skin = skinOf(weapon, gun);
  const chroma = skin?.chromas.find((candidate) => candidate.uuid === gun.chromaId);
  return chroma?.fullRender ?? chroma?.displayIcon ?? skin?.displayIcon ?? weapon.displayIcon;
}

interface GunTileProps {
  weapon: Weapon;
  gun: GunLoadout;
  catalog: Catalog;
  isSelected: boolean;
  onSelect: () => void;
}

function GunTile({ weapon, gun, catalog, isSelected, onSelect }: GunTileProps) {
  const buddy = gun.buddy ? catalog.buddiesByLevel.get(gun.buddy.levelId) : undefined;
  const skin = skinOf(weapon, gun);
  const tiers = useAsync(fetchContentTiers, []);
  const tier = tiers.data?.find((candidate) => candidate.uuid === skin?.contentTierUuid);
  return (
    <button
      className={isSelected ? "gun-tile selected" : "gun-tile"}
      style={tierStyle(tier?.highlightColor)}
      onClick={onSelect}
      onMouseMove={tiltTowardPointer}
      onMouseLeave={resetTilt}
    >
      <span className="label">{weapon.displayName}</span>
      <img className="gun-art" src={gunImage(weapon, gun)} alt="" />
      <span className="gun-skin">{skin?.displayName ?? weapon.displayName}</span>
      {buddy && <img className="gun-buddy" src={buddy.displayIcon} alt={buddy.displayName} data-tip={buddy.displayName} />}
    </button>
  );
}

interface GunEditorProps {
  weapon: Weapon;
  gun: GunLoadout;
  loadout: Loadout;
  catalog: Catalog;
  favorites: Set<string>;
  onToggleFavorite: (skinId: string) => void;
  onChange: (gun: GunLoadout) => void;
}

function GunEditor({ weapon, gun, loadout, catalog, favorites, onToggleFavorite, onChange }: GunEditorProps) {
  const [filter, setFilter] = useState("");
  const skins = ownedSkins(weapon, catalog.inventory).filter((skin) =>
    skin.displayName.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const skin = skinOf(weapon, gun);
  const chromas = skin ? ownedChromas(skin, catalog.inventory) : [];
  const levels = skin ? ownedLevels(weapon, skin, catalog.inventory) : [];
  const ownedBuddyLevels = [...new Set(catalog.inventory.buddies.map((instance) => instance.levelId))];

  const equipBuddy = (levelId: string | null) => {
    if (!levelId) return onChange({ ...gun, buddy: null });
    const instance = freeBuddyInstance(levelId, weapon.uuid, loadout, catalog.inventory);
    const buddy = catalog.buddiesByLevel.get(levelId);
    if (!instance || !buddy) return;
    onChange({ ...gun, buddy: { buddyId: buddy.uuid, levelId, instanceId: instance.instanceId } });
  };

  return (
    <>
      <img className="drawer-hero" src={gunImage(weapon, gun)} alt="" />
      {chromas.length > 1 && (
        <section className="drawer-section">
          <h3 className="label">Variant</h3>
          <div className="swatches">
            {chromas.map((chroma) => (
              <button
                key={chroma.uuid}
                className={chroma.uuid === gun.chromaId ? "swatch selected" : "swatch"}
                data-tip={chroma.displayName}
                onClick={() => onChange({ ...gun, chromaId: chroma.uuid })}
              >
                {chroma.swatch ? <img src={chroma.swatch} alt="" /> : <span>1</span>}
              </button>
            ))}
          </div>
        </section>
      )}
      {levels.length > 1 && (
        <section className="drawer-section">
          <h3 className="label">Level</h3>
          <div className="segmented">
            {levels.map((level, index) => (
              <button
                key={level.uuid}
                className={level.uuid === gun.skinLevelId ? "selected" : ""}
                data-tip={level.displayName}
                onClick={() => onChange({ ...gun, skinLevelId: level.uuid })}
              >
                {index + 1}
              </button>
            ))}
          </div>
        </section>
      )}
      <section className="drawer-section">
        <h3 className="label">Skin</h3>
        <input
          className="drawer-filter"
          type="search"
          placeholder={`Filter ${skins.length} skins`}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        <div className="pick-grid">
          {skins.map((candidate) => {
            const isFavorite = favorites.has(candidate.uuid);
            return (
              <div key={candidate.uuid} className="pick-wrap">
                <button
                  className={candidate.uuid === gun.skinId ? "pick selected" : "pick"}
                  onClick={() => onChange(equipSkin(gun, weapon, candidate, catalog.inventory))}
                >
                  <img src={candidate.chromas[0]?.fullRender ?? candidate.displayIcon ?? weapon.displayIcon} alt="" />
                  <span>{candidate.displayName}</span>
                </button>
                <button
                  className={isFavorite ? "favorite-toggle active" : "favorite-toggle"}
                  aria-label={isFavorite ? "Remove from favorites" : "Add to favorites"}
                  data-tip={isFavorite ? "Favorite, Randomize picks from favorites" : "Add to favorites"}
                  onClick={() => onToggleFavorite(candidate.uuid)}
                >
                  {isFavorite ? "★" : "☆"}
                </button>
              </div>
            );
          })}
        </div>
      </section>
      {weapon.category !== `${CATEGORY_PREFIX}Melee` && (
        <section className="drawer-section">
          <h3 className="label">Buddy</h3>
          <div className="buddy-grid">
            <button className={gun.buddy ? "buddy" : "buddy selected"} onClick={() => equipBuddy(null)}>
              None
            </button>
            {ownedBuddyLevels.map((levelId) => {
              const buddy = catalog.buddiesByLevel.get(levelId);
              const isFree = freeBuddyInstance(levelId, weapon.uuid, loadout, catalog.inventory) !== undefined;
              return (
                <button
                  key={levelId}
                  className={gun.buddy?.levelId === levelId ? "buddy selected" : "buddy"}
                  disabled={!isFree}
                  data-tip={isFree ? buddy?.displayName : `${buddy?.displayName}, already on another gun`}
                  onClick={() => equipBuddy(levelId)}
                >
                  {buddy && <img src={buddy.displayIcon} alt={buddy.displayName} />}
                </button>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

function CardPicker({ loadout, catalog, onChange }: { loadout: Loadout; catalog: Catalog; onChange: (loadout: Loadout) => void }) {
  const owned = new Set([...catalog.inventory.cards, loadout.cardId]);
  return (
    <div className="card-grid">
      {catalog.cards
        .filter((card) => owned.has(card.uuid))
        .map((card) => (
          <button
            key={card.uuid}
            className={card.uuid === loadout.cardId ? "pick selected" : "pick"}
            data-tip={card.displayName}
            onClick={() => onChange({ ...loadout, cardId: card.uuid })}
          >
            <img src={card.smallArt} alt="" />
          </button>
        ))}
    </div>
  );
}

function TitlePicker({ loadout, catalog, onChange }: { loadout: Loadout; catalog: Catalog; onChange: (loadout: Loadout) => void }) {
  const owned = new Set([...catalog.inventory.titles, loadout.titleId]);
  return (
    <div className="title-list">
      {catalog.titles
        .filter((title) => owned.has(title.uuid))
        .sort((left, right) => titleName(left).localeCompare(titleName(right)))
        .map((title) => (
          <button
            key={title.uuid}
            className={title.uuid === loadout.titleId ? "selected" : ""}
            onClick={() => onChange({ ...loadout, titleId: title.uuid })}
          >
            {titleName(title)}
          </button>
        ))}
    </div>
  );
}

function SprayPicker({ slot, loadout, catalog, onChange }: { slot: number; loadout: Loadout; catalog: Catalog; onChange: (loadout: Loadout) => void }) {
  const equipped = loadout.expressions[slot]?.assetId;
  const choose = (assetId: string) => {
    const expressions = [...loadout.expressions];
    expressions[Math.min(slot, expressions.length)] = { typeId: ITEM_TYPE.spray, assetId };
    onChange({ ...loadout, expressions });
  };
  return (
    <div className="card-grid">
      {catalog.inventory.sprays
        .map((sprayId) => catalog.sprays.get(sprayId))
        .filter((spray): spray is Spray => spray !== undefined)
        .sort((left, right) => left.displayName.localeCompare(right.displayName))
        .map((spray) => (
          <button
            key={spray.uuid}
            className={spray.uuid === equipped ? "pick selected" : "pick"}
            data-tip={spray.displayName}
            onClick={() => choose(spray.uuid)}
          >
            <img src={spray.fullTransparentIcon ?? spray.displayIcon ?? ""} alt="" />
          </button>
        ))}
    </div>
  );
}

function SpraysCard({ loadout, catalog, onOpen }: { loadout: Loadout; catalog: Catalog; onOpen: (slot: number) => void }) {
  return (
    <Card title="Sprays">
      <div className="spray-slots">
        {Array.from({ length: SPRAY_SLOTS }, (_, slot) => {
          const spray = catalog.sprays.get(loadout.expressions[slot]?.assetId ?? "");
          return (
            <button key={slot} className="spray-slot" data-tip={spray?.displayName ?? "Empty"} onClick={() => onOpen(slot)}>
              {spray ? <img src={spray.fullTransparentIcon ?? spray.displayIcon ?? ""} alt="" /> : <span className="muted">Empty</span>}
            </button>
          );
        })}
      </div>
    </Card>
  );
}

interface AgentsCardProps {
  preset: PresetDraft;
  presets: LoadoutPreset[];
  agents: Agent[];
  onChange: (changes: Partial<PresetDraft>) => void;
}

function AgentsCard({ preset, presets, agents, onChange }: AgentsCardProps) {
  const otherPresets = presets.filter((other) => other.id !== preset.id);
  const otherForAll = otherPresets.find((other) => other.isForAllAgents);

  return (
    <Card title="Agents">
      <div className="agent-picker">
        <p className="muted">Lock one of these in agent select and this preset goes on by itself.</p>
        <label className="check-line">
          <input
            type="checkbox"
            checked={preset.isForAllAgents}
            onChange={(event) => onChange({ isForAllAgents: event.target.checked })}
          />
          <span>
            All agents without their own preset
            {otherForAll && <small>now on “{otherForAll.name}”</small>}
          </span>
        </label>
        <div>
          {agents.map((agent) => {
            const agentId = agent.uuid.toLowerCase();
            const isPicked = preset.agentIds.includes(agentId);
            const owner = presetForAgent(otherPresets, agentId);
            return (
              <button
                key={agentId}
                className={isPicked ? "agent-toggle active" : "agent-toggle"}
                aria-pressed={isPicked}
                aria-label={agent.displayName}
                data-tip={owner ? `${agent.displayName}, now on “${owner.name}”` : agent.displayName}
                onClick={() =>
                  onChange({
                    agentIds: isPicked ? preset.agentIds.filter((id) => id !== agentId) : [...preset.agentIds, agentId],
                  })
                }
              >
                <img src={agent.displayIconSmall} alt="" />
              </button>
            );
          })}
        </div>
      </div>
    </Card>
  );
}

interface PresetBarProps {
  name: string;
  fallbackName: string;
  onRename: (name: string) => void;
  onCancel: () => void;
  onSave: () => void;
}

function PresetBar({ name, fallbackName, onRename, onCancel, onSave }: PresetBarProps) {
  return (
    <form
      className="draft-bar"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <input autoFocus aria-label="Preset name" placeholder={fallbackName} value={name} onChange={(event) => onRename(event.target.value)} />
      <button className="button primary">Save</button>
      <button type="button" className="text-button" onClick={onCancel}>
        Cancel
      </button>
      <span className="muted">Pick skins below. What you wear now stays on.</span>
    </form>
  );
}

function MainGuns({ loadout, weapons }: { loadout: Loadout; weapons: Map<string, Weapon> }) {
  const mainWeapons = MAIN_WEAPONS.flatMap((name) => [...weapons.values()].filter((weapon) => weapon.displayName === name));

  return (
    <div className="main-guns">
      {mainWeapons.map((weapon) => {
        const gun = loadout.guns.find((candidate) => candidate.weaponId === weapon.uuid);
        if (!gun) return null;
        const skinName = skinOf(weapon, gun)?.displayName ?? weapon.displayName;
        return <img key={weapon.uuid} src={gunImage(weapon, gun)} alt={skinName} data-tip={skinName} />;
      })}
    </div>
  );
}

interface DraftRowsProps {
  drafts: LoadoutPreset[];
  agents: Agent[];
  weapons: Map<string, Weapon>;
  onSave: (draft: LoadoutPreset) => void;
  onEdit: (draft: LoadoutPreset) => void;
  onDelete: (id: string) => void;
}

function DraftRows({ drafts, agents, weapons, onSave, onEdit, onDelete }: DraftRowsProps) {
  const agentsById = new Map(agents.map((agent) => [agent.uuid.toLowerCase(), agent]));
  return drafts.map((draft) => (
    <div key={draft.id} className="preset-row">
      <div>
        <strong>{draft.name}</strong>
        <div className="muted">draft from Claude, {formatRelative(draft.savedAt)}</div>
      </div>
      <span className="preset-agents">
        <PresetAgents preset={draft} agentsById={agentsById} />
      </span>
      <button className="button primary" onClick={() => onSave(draft)}>
        Save
      </button>
      <span className="preset-actions">
        <button className="text-button" onClick={() => onEdit(draft)}>
          Edit
        </button>
        <button className="text-button" onClick={() => onDelete(draft.id)}>
          Delete
        </button>
      </span>
      <MainGuns loadout={draft.loadout} weapons={weapons} />
    </div>
  ));
}

interface PresetsCardProps {
  drafts: ReactNode;
  presets: LoadoutPreset[];
  agents: Agent[];
  weapons: Map<string, Weapon>;
  onCreate: () => void;
  onEdit: (preset: LoadoutPreset) => void;
  onEquip: (preset: LoadoutPreset) => void;
  onDelete: (preset: LoadoutPreset) => void;
  onRandomize: () => void;
}

function PresetAgents({ preset, agentsById }: { preset: LoadoutPreset; agentsById: Map<string, Agent> }) {
  const { agentIds = [], isForAllAgents } = preset;
  const hiddenCount = agentIds.length - SHOWN_PRESET_AGENTS;
  const labels = [
    ...(hiddenCount > 0 ? [`+${hiddenCount}`] : []),
    ...(isForAllAgents ? [agentIds.length > 0 ? "+ others" : "All agents"] : []),
  ];
  return (
    <>
      {agentIds.slice(0, SHOWN_PRESET_AGENTS).map((agentId) => (
        <img key={agentId} src={agentsById.get(agentId)?.displayIconSmall} alt="" />
      ))}
      {labels.length > 0 && <span>{labels.join(" ")}</span>}
    </>
  );
}

function PresetsCard({ drafts, presets, agents, weapons, onCreate, onEdit, onEquip, onDelete, onRandomize }: PresetsCardProps) {
  const { puuid } = useRiotClient();
  const [isAutoOn, setIsAutoOn] = useState(() => isAutoEquipOn(puuid));
  const agentsById = new Map(agents.map((agent) => [agent.uuid.toLowerCase(), agent]));
  const toggleAuto = (isOn: boolean) => {
    setAutoEquip(puuid, isOn);
    setIsAutoOn(isOn);
  };

  return (
    <Card
      title="Presets"
      action={
        <span className="preset-actions">
          <button className="text-button" onClick={onRandomize} data-tip="Preview a random owned skin on every gun, favorites first">
            Randomize
          </button>
          <button className="button primary" onClick={onCreate}>
            New preset
          </button>
        </span>
      }
    >
      {drafts}
      {presets.length === 0 && !drafts && (
        <p className="empty-note">Make a preset, pick agents for it, and it goes on by itself when you lock one of them.</p>
      )}
      {presets.some(isAutoPreset) && (
        <label className="check-line">
          <input type="checkbox" checked={isAutoOn} onChange={(event) => toggleAuto(event.target.checked)} />
          <span>
            Change loadout when I lock an agent
            {!isAutoOn && <small>Off. What you wear now stays on for every agent.</small>}
          </span>
        </label>
      )}
      {presets.map((preset) => (
        <div key={preset.id} className="preset-row">
          <div>
            <strong>{preset.name}</strong>
            <div className="muted">saved {formatRelative(preset.savedAt)}</div>
          </div>
          {isAutoPreset(preset) ? (
            <button className={isAutoOn ? "preset-agents" : "preset-agents is-off"} aria-label={`Change agents of ${preset.name}`} data-tip="Change agents" onClick={() => onEdit(preset)}>
              <PresetAgents preset={preset} agentsById={agentsById} />
            </button>
          ) : (
            <button className="button" onClick={() => onEdit(preset)}>
              Set agents
            </button>
          )}
          <button className="button" onClick={() => onEquip(preset)}>
            Equip
          </button>
          <span className="preset-actions">
            <button className="text-button" onClick={() => onEdit(preset)}>
              Edit
            </button>
            <button className="text-button" onClick={() => onDelete(preset)}>
              Delete
            </button>
          </span>
          <MainGuns loadout={preset.loadout} weapons={weapons} />
        </div>
      ))}
    </Card>
  );
}

interface HistoryCardProps {
  history: EquippedLoadout[];
  loadout: Loadout;
  weapons: Map<string, Weapon>;
  onApply: (loadout: Loadout) => void;
}

function HistoryCard({ history, loadout, weapons, onApply }: HistoryCardProps) {
  const [shownRows, setShownRows] = useState(HISTORY_ROWS);
  const earlier = history.slice(1);

  return (
    <Card title="Worn before">
      {earlier.length === 0 && <p className="empty-note">Switch loadouts and the old one waits here.</p>}
      {earlier.slice(0, shownRows).map((entry) => (
        <div key={entry.id} className="history-row">
          <span className="muted">{formatMatchDate(entry.equippedAt)}</span>
          <MainGuns loadout={entry.loadout} weapons={weapons} />
          <button className="button" onClick={() => onApply(withPreset(loadout, entry.loadout))}>
            Equip
          </button>
        </div>
      ))}
      {earlier.length > shownRows && (
        <button className="text-button" onClick={() => setShownRows(earlier.length)}>
          Show all {earlier.length}
        </button>
      )}
    </Card>
  );
}

function useLoadoutSaver(initial: Loadout) {
  const client = useRiotClient();
  const [loadout, setLoadout] = useState(initial);
  const [history, setHistory] = useState(() => rememberLoadout(client.puuid, initial, false));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);

  const save = async (next: Loadout, isEdit = false) => {
    const previous = loadout;
    const requestId = ++latestRequest.current;
    setLoadout(next);
    setIsSaving(true);
    setError(null);
    try {
      const saved = await client.saveLoadout(next);
      if (requestId !== latestRequest.current) return;
      setLoadout(saved);
      setHistory(rememberLoadout(client.puuid, saved, isEdit));
    } catch (reason) {
      if (requestId !== latestRequest.current) return;
      setLoadout(previous);
      setError(String(reason));
    } finally {
      if (requestId === latestRequest.current) setIsSaving(false);
    }
  };

  return { loadout, history, isSaving, error, save };
}

interface LoadoutEditorProps {
  initial: Loadout;
  catalog: Catalog;
  draft: Draft | null;
  onDraftChange: (draft: Draft | null) => void;
}

function LoadoutEditor({ initial, catalog, draft, onDraftChange: setDraft }: LoadoutEditorProps) {
  const client = useRiotClient();
  const { loadout: savedLoadout, history, isSaving, error, save } = useLoadoutSaver(initial);
  const [presets, setPresets] = useState<LoadoutPreset[]>(() => readPresets(client.puuid));
  const { drafts: claudeDrafts, removeDraft } = useLoadoutDrafts();
  const [undoTarget, setUndoTarget] = useState<Loadout | null>(null);
  const loadout = draft?.loadout ?? savedLoadout;
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [favorites, setFavorites] = useState<Set<string>>(() => readFavorites(client.puuid));
  const toggleFavorite = (skinId: string) => {
    const next = new Set(favorites);
    if (!next.delete(skinId)) next.add(skinId);
    writeFavorites(client.puuid, next);
    setFavorites(next);
  };
  const change = (next: Loadout) => {
    if (draft) {
      setDraft({ ...draft, loadout: next });
      return;
    }
    setUndoTarget(null);
    save(next, true);
  };
  const replaceAll = (next: Loadout) => {
    setDraft(null);
    setUndoTarget(savedLoadout);
    save(next);
  };
  const undo = () => {
    if (undoTarget) save(undoTarget);
    setUndoTarget(null);
  };
  const randomize = () =>
    setDraft({ loadout: randomizeGuns(loadout, catalog.weapons, catalog.inventory, favorites), preset: null });
  const updatePresets = (next: LoadoutPreset[]) => {
    writePresets(client.puuid, next);
    setPresets(next);
  };
  const openPreset = (next: Draft | null) => {
    setDrawer(null);
    setDraft(next);
    window.scrollTo(0, 0);
  };
  const createPreset = () => openPreset({ loadout, preset: { id: crypto.randomUUID(), name: "", agentIds: [], isForAllAgents: false } });
  const editPreset = ({ id, name, agentIds = [], isForAllAgents = false, loadout: presetLoadout }: LoadoutPreset) =>
    openPreset({ loadout: withPreset(savedLoadout, presetLoadout), preset: { id, name, agentIds, isForAllAgents } });
  const changePreset = (changes: Partial<PresetDraft>) => {
    if (draft?.preset) setDraft({ ...draft, preset: { ...draft.preset, ...changes } });
  };
  const pickedAgentNames = catalog.agents
    .filter((agent) => draft?.preset?.agentIds.includes(agent.uuid.toLowerCase()))
    .map((agent) => agent.displayName);
  const fallbackPresetName =
    pickedAgentNames.join(", ") || (draft?.preset?.isForAllAgents ? "All agents" : `Preset ${presets.length + 1}`);
  const deleteClaudeDraft = (id: string) =>
    removeDraft(id).catch((reason: unknown) => console.error("loadout draft was not deleted", reason));
  const keepPreset = (preset: LoadoutPreset) => {
    updatePresets(savePreset(presets, preset));
    if (claudeDrafts.some((waiting) => waiting.id === preset.id)) deleteClaudeDraft(preset.id);
  };
  const storePreset = () => {
    if (!draft?.preset) return;
    const name = draft.preset.name.trim() || fallbackPresetName;
    keepPreset({ ...draft.preset, name, savedAt: Date.now(), loadout: draft.loadout });
    openPreset(null);
  };
  const titlesById = new Map(catalog.titles.map((title) => [title.uuid, title]));
  const gunsByWeapon = new Map(loadout.guns.map((gun) => [gun.weaponId, gun]));
  const weapons = [...catalog.weapons.values()].filter((weapon) => gunsByWeapon.has(weapon.uuid));

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === ESCAPE_KEY) setDrawer(null);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);

  const drawerWeapon = drawer?.kind === "gun" ? catalog.weapons.get(drawer.weaponId) : undefined;
  const drawerGun = drawerWeapon ? gunsByWeapon.get(drawerWeapon.uuid) : undefined;
  const drawerTitles: Record<Drawer["kind"], string | undefined> = {
    card: "Player card",
    title: "Title",
    spray: "Spray",
    gun: drawerWeapon?.displayName,
  };
  const draftStatus = draft && (draft.preset ? "Only in this preset" : "Preview, not saved");
  const savedStatus = isSaving ? "Saving…" : "Saved to your account";
  const status = error ? <span className="error-text">Not saved: {error}</span> : draftStatus ?? savedStatus;

  return (
    <div className="stack">
      {draft?.preset && (
        <PresetBar
          name={draft.preset.name}
          fallbackName={fallbackPresetName}
          onRename={(name) => changePreset({ name })}
          onCancel={() => openPreset(null)}
          onSave={storePreset}
        />
      )}
      {draft && !draft.preset && (
        <div className="draft-bar" role="status">
          <span>
            <strong>Random pick.</strong> Your account still has the old loadout.
          </span>
          <button className="text-button" onClick={() => setDraft(null)}>
            Discard
          </button>
          <button className="button" onClick={randomize}>
            Reroll
          </button>
          <button className="button primary" onClick={() => replaceAll(draft.loadout)}>
            Equip
          </button>
        </div>
      )}
      <div className="columns columns-wide-left loadout-columns">
        <div className="column">
          <Card
            title="Identity"
            action={
              <span className="muted">
                {status}
                {undoTarget && !draft && (
                  <button className="text-button undo-button" disabled={isSaving} onClick={undo}>
                    Undo
                  </button>
                )}
              </span>
            }
          >
            <div className="identity-loadout">
              <button className="identity-card" onClick={() => setDrawer({ kind: "card" })} data-tip="Change card">
                <PlayerCardArt cardId={loadout.cardId} variant="wideArt" />
              </button>
              <div>
                <p className="statement">{titleName(titlesById.get(loadout.titleId))}</p>
                <div className="card-actions">
                  <button className="button" onClick={() => setDrawer({ kind: "card" })}>
                    Change card
                  </button>
                  <button className="button" onClick={() => setDrawer({ kind: "title" })}>
                    Change title
                  </button>
                </div>
              </div>
            </div>
          </Card>
          {!draft?.preset && (
            <HistoryCard history={history} loadout={savedLoadout} weapons={catalog.weapons} onApply={replaceAll} />
          )}
        </div>
        {draft?.preset ? (
          <AgentsCard
            preset={draft.preset}
            presets={presets}
            agents={catalog.agents}
            onChange={changePreset}
          />
        ) : (
          <PresetsCard
            drafts={
              claudeDrafts.length > 0 && (
                <DraftRows
                  drafts={claudeDrafts.map((waiting) => draftToPreset(waiting, savedLoadout, catalog.weapons, catalog.inventory))}
                  agents={catalog.agents}
                  weapons={catalog.weapons}
                  onSave={(preset) => keepPreset({ ...preset, savedAt: Date.now() })}
                  onEdit={editPreset}
                  onDelete={deleteClaudeDraft}
                />
              )
            }
            presets={presets}
            agents={catalog.agents}
            weapons={catalog.weapons}
            onCreate={createPreset}
            onEdit={editPreset}
            onEquip={(preset) => replaceAll(withPreset(savedLoadout, preset.loadout))}
            onDelete={(preset) => updatePresets(presets.filter((other) => other.id !== preset.id))}
            onRandomize={randomize}
          />
        )}
      </div>
      <SpraysCard loadout={loadout} catalog={catalog} onOpen={(slot) => setDrawer({ kind: "spray", slot })} />
      {CATEGORY_ORDER.map((category) => {
        const group = weapons.filter((weapon) => categoryOf(weapon) === category);
        if (group.length === 0) return null;
        return (
          <section key={category} className="gun-group">
            <h2 className="label">{CATEGORY_LABELS[category]}</h2>
            <div className="gun-grid">
              {group.map((weapon) => (
                <GunTile
                  key={weapon.uuid}
                  weapon={weapon}
                  gun={gunsByWeapon.get(weapon.uuid) as GunLoadout}
                  catalog={catalog}
                  isSelected={drawer?.kind === "gun" && drawer.weaponId === weapon.uuid}
                  onSelect={() => setDrawer({ kind: "gun", weaponId: weapon.uuid })}
                />
              ))}
            </div>
          </section>
        );
      })}
      {drawer && (
        <aside className="drawer">
          <header className="drawer-header">
            <h2>{drawerTitles[drawer.kind]}</h2>
            <button className="text-button" onClick={() => setDrawer(null)}>
              Close
            </button>
          </header>
          {drawerWeapon && drawerGun && (
            <GunEditor
              key={drawerWeapon.uuid}
              weapon={drawerWeapon}
              gun={drawerGun}
              loadout={loadout}
              catalog={catalog}
              favorites={favorites}
              onToggleFavorite={toggleFavorite}
              onChange={(gun) => change(replaceGun(loadout, gun))}
            />
          )}
          {drawer.kind === "card" && <CardPicker loadout={loadout} catalog={catalog} onChange={change} />}
          {drawer.kind === "title" && <TitlePicker loadout={loadout} catalog={catalog} onChange={change} />}
          {drawer.kind === "spray" && <SprayPicker slot={drawer.slot} loadout={loadout} catalog={catalog} onChange={change} />}
        </aside>
      )}
    </div>
  );
}

export function LoadoutView() {
  const client = useRiotClient();
  const equippedKey = useEquippedPreset()?.key;
  const [draft, setDraft] = useState<Draft | null>(null);
  const state = useAsync(async () => {
    const [loadout, inventory, weapons, buddies, cards, titles, sprays, agents] = await Promise.all([
      client.getLoadout(),
      client.getInventory(),
      fetchWeapons(),
      fetchBuddies(),
      fetchPlayerCards(),
      fetchPlayerTitles(),
      fetchSprays(),
      fetchAgents(),
    ]);
    client
      .shareWardrobe(describeWardrobe(weapons, inventory))
      .catch((reason: unknown) => console.error("owned skins were not saved for Claude", reason));
    const catalog: Catalog = {
      weapons: new Map(weapons.map((weapon) => [weapon.uuid, weapon])),
      buddiesByLevel: buddyByLevel(buddies),
      cards,
      titles,
      sprays: new Map(sprays.map((spray) => [spray.uuid, spray])),
      agents: [...agents].sort((left, right) => left.displayName.localeCompare(right.displayName)),
      inventory,
    };
    return { loadout, catalog, equippedKey };
  }, [client, equippedKey]);

  return (
    <AsyncContent state={state} skeletonRows={6}>
      {(loaded) => (
        <LoadoutEditor
          key={loaded.equippedKey}
          initial={loaded.loadout}
          catalog={loaded.catalog}
          draft={draft}
          onDraftChange={setDraft}
        />
      )}
    </AsyncContent>
  );
}
