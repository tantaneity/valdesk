import { useState } from "react";
import type { ReactNode } from "react";

import { AsyncContent, Card, CurrencyAmount, IconButton, resetTilt, tierStyle, tiltTowardPointer } from "../components/ui";
import { CURRENCY } from "../constants";
import { formatDuration, formatMatchDate, formatNumber } from "../format";
import { useAsync, useRiotClient } from "../hooks";
import { fetchContentTiers, fetchSkins } from "../riot/content";
import type { ContentTier, Skin } from "../riot/content";
import { readStoredList, writeStoredList } from "../riot/storage";
import type { StoreOffer, Storefront } from "../riot/types";

const WISHLIST_KEY_PREFIX = "valdesk.wishlist.";
const SHOP_HISTORY_KEY_PREFIX = "valdesk.shopHistory.";
const SHOP_HISTORY_LIMIT = 60;
const SEARCH_RESULTS = 8;
const MIN_SEARCH_LENGTH = 2;
const RESET_ROUNDING_MS = 60 * 1000;
const MS_PER_SECOND = 1000;

interface Rotation {
  endsAt: number;
  itemIds: string[];
}

interface Catalog {
  skins: Skin[];
  skinByLevel: Map<string, Skin>;
  tiers: Map<string, ContentTier>;
}

const wishlistKey = (puuid: string) => `${WISHLIST_KEY_PREFIX}${puuid}`;
const historyKey = (puuid: string) => `${SHOP_HISTORY_KEY_PREFIX}${puuid}`;

function recordRotation(puuid: string, storefront: Storefront): Rotation[] {
  const endsAt =
    Math.round((Date.now() + storefront.dailyResetsInSeconds * MS_PER_SECOND) / RESET_ROUNDING_MS) * RESET_ROUNDING_MS;
  const history = readStoredList<Rotation>(historyKey(puuid), "shop history");
  if (history.some((rotation) => rotation.endsAt === endsAt)) return history;
  const next = [{ endsAt, itemIds: storefront.daily.map((offer) => offer.itemId) }, ...history].slice(0, SHOP_HISTORY_LIMIT);
  writeStoredList(historyKey(puuid), next);
  return next;
}

async function loadCatalog(): Promise<Catalog> {
  const [skins, tiers] = await Promise.all([fetchSkins(), fetchContentTiers()]);
  return {
    skins,
    skinByLevel: new Map(skins.flatMap((skin) => skin.levels.map((level) => [level.uuid, skin] as const))),
    tiers: new Map(tiers.map((tier) => [tier.uuid, tier])),
  };
}

interface OfferTileProps {
  offer: StoreOffer;
  catalog: Catalog;
  isWished: boolean;
  onToggleWish: (skinId: string) => void;
}

function previewVideo(skin: Skin | undefined): string | null {
  if (!skin) return null;
  const levelVideo = [...skin.levels].reverse().find((level) => level.streamedVideo)?.streamedVideo;
  return levelVideo ?? null;
}

function OfferTile({ offer, catalog, isWished, onToggleWish }: OfferTileProps) {
  const [isHovered, setIsHovered] = useState(false);
  const skin = catalog.skinByLevel.get(offer.itemId);
  const video = previewVideo(skin);
  const tier = skin?.contentTierUuid ? catalog.tiers.get(skin.contentTierUuid) : undefined;
  const hasDiscount = offer.discountedCost !== null;
  return (
    <article
      className={isWished ? "offer wished" : "offer"}
      style={tierStyle(tier?.highlightColor)}
      onMouseMove={tiltTowardPointer}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={(event) => {
        resetTilt(event);
        setIsHovered(false);
      }}
    >
      <span className="offer-tier">
        {tier && <img src={tier.displayIcon} alt="" />}
        {offer.discountPercent !== null && <span className="discount">-{offer.discountPercent}%</span>}
      </span>
      {skin && (
        <button
          className={isWished ? "favorite-toggle active" : "favorite-toggle"}
          aria-label={isWished ? "Remove from wishlist" : "Add to wishlist"}
          onClick={() => onToggleWish(skin.uuid)}
        >
          {isWished ? "♥" : "♡"}
        </button>
      )}
      <div className="offer-art">
        {skin?.levels[0]?.displayIcon && <img src={skin.levels[0].displayIcon} alt="" />}
        {isHovered && video && <video className="offer-video" src={video} autoPlay muted loop playsInline />}
      </div>
      <div className="offer-info">
        <span>{skin?.displayName ?? " "}</span>
        <span className="offer-price">
          {hasDiscount && <s className="muted">{formatNumber(offer.cost)}</s>}
          <CurrencyAmount
            currencyId={CURRENCY.valorantPoints}
            amount={formatNumber(offer.discountedCost ?? offer.cost)}
          />
        </span>
      </div>
    </article>
  );
}

interface OfferGridProps {
  offers: StoreOffer[];
  catalog: Catalog;
  wishlist: Set<string>;
  onToggleWish: (skinId: string) => void;
}

function OfferGrid({ offers, catalog, wishlist, onToggleWish }: OfferGridProps) {
  return (
    <div className="offer-grid">
      {offers.map((offer) => (
        <OfferTile
          key={offer.itemId}
          offer={offer}
          catalog={catalog}
          isWished={wishlist.has(catalog.skinByLevel.get(offer.itemId)?.uuid ?? "")}
          onToggleWish={onToggleWish}
        />
      ))}
    </div>
  );
}

function WalletBar() {
  const client = useRiotClient();
  const wallet = useAsync(() => client.getWallet(), [client]);
  if (!wallet.data) {
    return null;
  }
  return (
    <div className="wallet">
      <CurrencyAmount currencyId={CURRENCY.valorantPoints} amount={formatNumber(wallet.data.valorantPoints)} />
      <CurrencyAmount currencyId={CURRENCY.radianite} amount={formatNumber(wallet.data.radianite)} />
      <CurrencyAmount currencyId={CURRENCY.kingdomCredits} amount={formatNumber(wallet.data.kingdomCredits)} />
    </div>
  );
}

function SkinChip({ skin, action }: { skin: Skin; action: ReactNode }) {
  return (
    <div className="skin-chip">
      {skin.levels[0]?.displayIcon && <img src={skin.levels[0].displayIcon} alt="" />}
      <span>{skin.displayName}</span>
      {action}
    </div>
  );
}

function WishlistCard({ catalog, wishlist, onToggleWish }: { catalog: Catalog; wishlist: Set<string>; onToggleWish: (skinId: string) => void }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const results =
    needle.length < MIN_SEARCH_LENGTH
      ? []
      : catalog.skins
          .filter((skin) => !wishlist.has(skin.uuid) && skin.displayName.toLowerCase().includes(needle))
          .slice(0, SEARCH_RESULTS);
  const wished = catalog.skins.filter((skin) => wishlist.has(skin.uuid));
  return (
    <Card title={`Wishlist · ${wished.length}`}>
      <input
        className="drawer-filter"
        type="search"
        placeholder="Add a skin, e.g. Prime Vandal"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {results.length > 0 && (
        <div className="row-stack">
          {results.map((skin) => (
            <SkinChip
              key={skin.uuid}
              skin={skin}
              action={
                <button className="text-button" onClick={() => onToggleWish(skin.uuid)}>
                  Add
                </button>
              }
            />
          ))}
        </div>
      )}
      {wished.length === 0 ? (
        <p className="empty-note">Wished skins light up when they land in your daily shop.</p>
      ) : (
        <div className="row-stack">
          {wished.map((skin) => (
            <SkinChip
              key={skin.uuid}
              skin={skin}
              action={
                <button className="text-button" onClick={() => onToggleWish(skin.uuid)}>
                  Remove
                </button>
              }
            />
          ))}
        </div>
      )}
    </Card>
  );
}

function ShopHistoryCard({ history, catalog }: { history: Rotation[]; catalog: Catalog }) {
  const past = history.slice(1);
  return (
    <Card title="Shop history">
      {past.length === 0 ? (
        <p className="empty-note">Each daily shop gets saved when you open this tab, so past rotations show up here.</p>
      ) : (
        <div className="row-stack">
          {past.map((rotation) => (
            <div key={rotation.endsAt} className="rotation-row">
              <span className="muted">{formatMatchDate(rotation.endsAt)}</span>
              <div className="rotation-items">
                {rotation.itemIds.map((itemId) => {
                  const skin = catalog.skinByLevel.get(itemId);
                  return (
                    <span key={itemId} data-tip={skin?.displayName}>
                      {skin?.levels[0]?.displayIcon && <img src={skin.levels[0].displayIcon} alt={skin.displayName} />}
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function StoreView() {
  const client = useRiotClient();
  const storefront = useAsync(async () => {
    const [data, catalog] = await Promise.all([client.getStorefront(), loadCatalog()]);
    return { data, catalog, history: recordRotation(client.puuid, data) };
  }, [client]);
  const [wishlist, setWishlist] = useState<Set<string>>(
    () => new Set(readStoredList<string>(wishlistKey(client.puuid), "wishlist")),
  );

  const toggleWish = (skinId: string) => {
    const next = new Set(wishlist);
    if (!next.delete(skinId)) next.add(skinId);
    writeStoredList(wishlistKey(client.puuid), [...next]);
    setWishlist(next);
  };

  return (
    <div className="stack">
      <WalletBar />
      <AsyncContent state={storefront} skeletonRows={4}>
        {({ data, catalog, history }) => {
          const offers = [...data.daily, ...data.nightMarket];
          const wishedToday = offers
            .map((offer) => catalog.skinByLevel.get(offer.itemId))
            .filter((skin): skin is Skin => skin !== undefined && wishlist.has(skin.uuid));
          return (
            <>
              {wishedToday.length > 0 && (
                <div className="advice is-warning">
                  <p className="statement">
                    On your wishlist today: <em>{wishedToday.map((skin) => skin.displayName).join(", ")}</em>
                  </p>
                </div>
              )}
              <Card
                title="Daily offers"
                action={
                  <span className="card-actions">
                    <span className="pill">Resets in {formatDuration(data.dailyResetsInSeconds)}</span>
                    <IconButton icon="refresh" label="Refresh store" onClick={storefront.reload} />
                  </span>
                }
              >
                <OfferGrid offers={data.daily} catalog={catalog} wishlist={wishlist} onToggleWish={toggleWish} />
              </Card>
              {data.nightMarket.length > 0 && (
                <Card title="Night Market" className="night-market">
                  <OfferGrid offers={data.nightMarket} catalog={catalog} wishlist={wishlist} onToggleWish={toggleWish} />
                </Card>
              )}
              <div className="columns">
                <WishlistCard catalog={catalog} wishlist={wishlist} onToggleWish={toggleWish} />
                <ShopHistoryCard history={history} catalog={catalog} />
              </div>
            </>
          );
        }}
      </AsyncContent>
    </div>
  );
}
