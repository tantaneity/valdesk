import { useEffect, useRef, useState } from "react";

import { AsyncContent, Card, PlayerCardArt } from "../components/ui";
import { formatRelative } from "../format";
import { useAsync, useRiotClient } from "../hooks";
import { fetchBuddies, fetchPlayerCards, fetchPlayerTitles, fetchWeapons } from "../riot/content";
import type { Buddy, PlayerCard, PlayerTitle, Skin, Weapon } from "../riot/content";
import {
  buddyByLevel,
  equipSkin,
  freeBuddyInstance,
  ownedChromas,
  ownedLevels,
  ownedSkins,
  readPresets,
  replaceGun,
  writePresets,
} from "../riot/loadout";
import type { LoadoutPreset } from "../riot/loadout";
import type { GunLoadout, Inventory, Loadout } from "../riot/types";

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

type Drawer = { kind: "gun"; weaponId: string } | { kind: "card" } | { kind: "title" };

interface Catalog {
  weapons: Map<string, Weapon>;
  buddiesByLevel: Map<string, Buddy>;
  cards: PlayerCard[];
  titles: PlayerTitle[];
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
  return (
    <button className={isSelected ? "gun-tile selected" : "gun-tile"} onClick={onSelect}>
      <span className="label">{weapon.displayName}</span>
      <img className="gun-art" src={gunImage(weapon, gun)} alt="" />
      <span className="gun-skin">{skinOf(weapon, gun)?.displayName ?? weapon.displayName}</span>
      {buddy && <img className="gun-buddy" src={buddy.displayIcon} alt={buddy.displayName} title={buddy.displayName} />}
    </button>
  );
}

interface GunEditorProps {
  weapon: Weapon;
  gun: GunLoadout;
  loadout: Loadout;
  catalog: Catalog;
  onChange: (gun: GunLoadout) => void;
}

function GunEditor({ weapon, gun, loadout, catalog, onChange }: GunEditorProps) {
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
                title={chroma.displayName}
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
                title={level.displayName}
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
          {skins.map((candidate) => (
            <button
              key={candidate.uuid}
              className={candidate.uuid === gun.skinId ? "pick selected" : "pick"}
              onClick={() => onChange(equipSkin(gun, weapon, candidate, catalog.inventory))}
            >
              <img src={candidate.chromas[0]?.fullRender ?? candidate.displayIcon ?? weapon.displayIcon} alt="" />
              <span>{candidate.displayName}</span>
            </button>
          ))}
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
                  title={isFree ? buddy?.displayName : `${buddy?.displayName}, already on another gun`}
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
            title={card.displayName}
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

interface PresetsCardProps {
  puuid: string;
  loadout: Loadout;
  onApply: (loadout: Loadout) => void;
}

function PresetsCard({ puuid, loadout, onApply }: PresetsCardProps) {
  const [presets, setPresets] = useState<LoadoutPreset[]>(() => readPresets(puuid));
  const [name, setName] = useState("");

  const update = (next: LoadoutPreset[]) => {
    writePresets(puuid, next);
    setPresets(next);
  };

  const save = () => {
    const presetName = name.trim();
    if (!presetName) return;
    const others = presets.filter((preset) => preset.name !== presetName);
    update([{ id: crypto.randomUUID(), name: presetName, savedAt: Date.now(), loadout }, ...others]);
    setName("");
  };

  return (
    <Card title="Presets">
      <form
        className="preset-form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <input placeholder="Name this loadout" value={name} onChange={(event) => setName(event.target.value)} />
        <button className="button primary" disabled={!name.trim()}>
          Save current
        </button>
      </form>
      {presets.length === 0 ? (
        <p className="empty-note">Save the current skins, buddies, card and title to swap back in one click.</p>
      ) : (
        <div className="row-stack">
          {presets.map((preset) => (
            <div key={preset.id} className="preset-row">
              <div>
                <strong>{preset.name}</strong>
                <div className="muted">saved {formatRelative(preset.savedAt)}</div>
              </div>
              <button className="button" onClick={() => onApply(preset.loadout)}>
                Apply
              </button>
              <button className="text-button" onClick={() => update(presets.filter((other) => other.id !== preset.id))}>
                Delete
              </button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function useLoadoutSaver(initial: Loadout) {
  const client = useRiotClient();
  const [loadout, setLoadout] = useState(initial);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);

  const save = async (next: Loadout) => {
    const previous = loadout;
    const requestId = ++latestRequest.current;
    setLoadout(next);
    setIsSaving(true);
    setError(null);
    try {
      const saved = await client.saveLoadout(next);
      if (requestId === latestRequest.current) setLoadout(saved);
    } catch (reason) {
      if (requestId !== latestRequest.current) return;
      setLoadout(previous);
      setError(String(reason));
    } finally {
      if (requestId === latestRequest.current) setIsSaving(false);
    }
  };

  return { loadout, isSaving, error, save };
}

function LoadoutEditor({ initial, catalog }: { initial: Loadout; catalog: Catalog }) {
  const client = useRiotClient();
  const { loadout, isSaving, error, save } = useLoadoutSaver(initial);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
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
  const drawerTitle = drawer?.kind === "card" ? "Player card" : drawer?.kind === "title" ? "Title" : drawerWeapon?.displayName;
  const status = error ? <span className="error-text">Not saved: {error}</span> : isSaving ? "Saving…" : "Saved to your account";

  return (
    <div className="stack">
      <div className="columns columns-wide-left">
        <Card title="Identity" action={<span className="muted">{status}</span>}>
          <div className="identity-loadout">
            <button className="identity-card" onClick={() => setDrawer({ kind: "card" })} title="Change card">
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
        <PresetsCard puuid={client.puuid} loadout={loadout} onApply={save} />
      </div>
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
            <h2>{drawerTitle}</h2>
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
              onChange={(gun) => save(replaceGun(loadout, gun))}
            />
          )}
          {drawer.kind === "card" && <CardPicker loadout={loadout} catalog={catalog} onChange={save} />}
          {drawer.kind === "title" && <TitlePicker loadout={loadout} catalog={catalog} onChange={save} />}
        </aside>
      )}
    </div>
  );
}

export function LoadoutView() {
  const client = useRiotClient();
  const state = useAsync(async () => {
    const [loadout, inventory, weapons, buddies, cards, titles] = await Promise.all([
      client.getLoadout(),
      client.getInventory(),
      fetchWeapons(),
      fetchBuddies(),
      fetchPlayerCards(),
      fetchPlayerTitles(),
    ]);
    const catalog: Catalog = {
      weapons: new Map(weapons.map((weapon) => [weapon.uuid, weapon])),
      buddiesByLevel: buddyByLevel(buddies),
      cards,
      titles,
      inventory,
    };
    return { loadout, catalog };
  }, [client]);

  return (
    <AsyncContent state={state} skeletonRows={6}>
      {({ loadout, catalog }) => <LoadoutEditor initial={loadout} catalog={catalog} />}
    </AsyncContent>
  );
}
