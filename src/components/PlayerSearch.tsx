import { useState } from "react";
import type { FormEvent } from "react";

import { useNavigator, useRiotClient } from "../hooks";

const RIOT_ID = /^(.+)#([^#]+)$/;

type SearchState = { kind: "idle" } | { kind: "searching" } | { kind: "failed"; message: string };

export function PlayerSearch() {
  const client = useRiotClient();
  const navigator = useNavigator();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState>({ kind: "idle" });

  const search = async (event: FormEvent) => {
    event.preventDefault();
    const riotId = RIOT_ID.exec(query.trim());
    if (!riotId) {
      setState({ kind: "failed", message: "Type it as Name#TAG" });
      return;
    }
    setState({ kind: "searching" });
    try {
      const puuid = await client.findPlayer(riotId[1].trim(), riotId[2].trim());
      if (!puuid) {
        setState({ kind: "failed", message: "No such player" });
        return;
      }
      setState({ kind: "idle" });
      setQuery("");
      navigator.open({ kind: "player", puuid });
    } catch (reason) {
      setState({ kind: "failed", message: String(reason) });
    }
  };

  return (
    <form className="player-search" onSubmit={search}>
      <input
        type="search"
        placeholder="Find player, Name#TAG"
        value={query}
        disabled={state.kind === "searching"}
        onChange={(event) => {
          setQuery(event.target.value);
          setState({ kind: "idle" });
        }}
      />
      {state.kind === "failed" && <span className="error-text">{state.message}</span>}
    </form>
  );
}
