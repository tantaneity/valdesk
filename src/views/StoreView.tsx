import { AsyncContent, Card, CurrencyAmount, IconButton } from "../components/ui";
import { CURRENCY } from "../constants";
import { formatDuration, formatNumber } from "../format";
import { useAsync, useRiotClient } from "../hooks";
import { fetchSkinLevel } from "../riot/content";
import type { StoreOffer } from "../riot/types";

function OfferTile({ offer }: { offer: StoreOffer }) {
  const skin = useAsync(() => fetchSkinLevel(offer.itemId), [offer.itemId]);
  const hasDiscount = offer.discountedCost !== null;
  return (
    <article className="offer">
      {offer.discountPercent !== null && <span className="discount">-{offer.discountPercent}%</span>}
      <div className="offer-art">{skin.data?.displayIcon && <img src={skin.data.displayIcon} alt="" />}</div>
      <div className="offer-info">
        <span>{skin.data?.displayName ?? " "}</span>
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

function OfferGrid({ offers }: { offers: StoreOffer[] }) {
  return (
    <div className="offer-grid">
      {offers.map((offer) => (
        <OfferTile key={offer.itemId} offer={offer} />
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

export function StoreView() {
  const client = useRiotClient();
  const storefront = useAsync(() => client.getStorefront(), [client]);
  return (
    <div className="stack">
      <WalletBar />
      <AsyncContent state={storefront} skeletonRows={4}>
        {(data) => (
          <>
            <Card
              title="Daily offers"
              action={
                <span className="card-actions">
                  <span className="pill">Resets in {formatDuration(data.dailyResetsInSeconds)}</span>
                  <IconButton icon="refresh" label="Refresh store" onClick={storefront.reload} />
                </span>
              }
            >
              <OfferGrid offers={data.daily} />
            </Card>
            {data.nightMarket.length > 0 && (
              <Card title="Night Market" className="night-market">
                <OfferGrid offers={data.nightMarket} />
              </Card>
            )}
          </>
        )}
      </AsyncContent>
    </div>
  );
}
