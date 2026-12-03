"use client";

/**
 * Under the board, once something is pointed at: «Peker på …» and the chips that change the choice. Up is the chain
 * from the smallest thing hit to its line and field; «inni» and «ved siden av» are for a tap that landed on the parent
 * or the neighbour of what was meant (S0: a finger on an exponent often does). Each chip is a 44 px target.
 */
import { Fragment } from "react";
import { chipFace, nodePhrase, spoken, type Phrase } from "@/lib/board/pointing/describe";
import { chainOf, siblingsOf, type PointTree } from "@/lib/board/pointing/tree";
import { BoardTex } from "../BoardTex";

export function PhraseText({ phrase }: { phrase: Phrase }) {
  return phrase.map((piece, i) =>
    "text" in piece ? (
      <Fragment key={i}>{piece.text}</Fragment>
    ) : (
      <span key={i} className="peking-formel" data-r={piece.slot}>
        <BoardTex latex={piece.latex} display={false} />
      </span>
    ),
  );
}

function Chip({ tree, path, pressed, onPick }: { tree: PointTree; path: string; pressed?: boolean; onPick: (path: string) => void }) {
  const face = chipFace(tree, path);
  const where = spoken(nodePhrase(tree, path, { word: true }));
  const seen = spoken(face);
  return (
    <button
      type="button"
      className="peking-brikke"
      data-chip={path}
      aria-pressed={pressed}
      // The name starts with what the chip shows.
      aria-label={where.startsWith(seen) ? where : `${seen}: ${where}`}
      onClick={() => onPick(path)}
    >
      <PhraseText phrase={face} />
    </button>
  );
}

/** At most this many chips for what is inside the chosen thing. */
const MAX_INSIDE = 12;

export type ChipsProps = {
  tree: PointTree;
  selected: string;
  /** The smallest thing the chain starts from. */
  base: string;
  /** Whether `selected` itself is what is pointed at (not a spot beside it or in it). */
  current: boolean;
  /** Targets offered already (under «Her»): each target has one chip in the bar. */
  offered?: readonly string[];
  onPick: (path: string) => void;
};

const NONE: readonly string[] = [];

export function Chips({ tree, selected, base, current, offered = NONE, onPick }: ChipsProps) {
  const chain = chainOf(tree, base);
  const path = chain.includes(selected) ? chain : chainOf(tree, selected);
  const fresh = (p: string) => !offered.includes(p);
  const up = path.filter(fresh);
  const node = tree.nodes.get(selected)!;
  // Beside the maths or in a graph there is only the way up; inside and beside are for a choice that missed a little.
  const inside = current ? node.children.filter((c) => !path.includes(c) && fresh(c)).slice(0, MAX_INSIDE) : [];
  // The fields beside each other aren't a choice anyone makes from here.
  const siblings = current && node.parent ? siblingsOf(tree, selected) : [];
  const i = siblings.indexOf(selected);
  const beside = [siblings[i - 1], siblings[i + 1]].filter((p): p is string => p !== undefined && fresh(p));
  if (!up.length && !inside.length && !beside.length) return null;
  return (
    <div className="peking-brikker">
      {up.length > 0 && (
        <div className="peking-rad" role="group" aria-label="Utvid valget">
          {up.map((path) => (
            <Chip key={path} tree={tree} path={path} pressed={current && path === selected} onPick={onPick} />
          ))}
        </div>
      )}
      {(inside.length > 0 || beside.length > 0) && (
        <div className="peking-rad">
          {inside.length > 0 && (
            <div className="peking-gruppe" role="group" aria-label="Inni det du peker på">
              <span aria-hidden="true">Inni:</span>
              {inside.map((path) => (
                <Chip key={path} tree={tree} path={path} onPick={onPick} />
              ))}
            </div>
          )}
          {beside.length > 0 && (
            <div className="peking-gruppe" role="group" aria-label="Ved siden av">
              <span aria-hidden="true">Ved siden av:</span>
              {beside.map((path) => (
                <Chip key={path} tree={tree} path={path} onPick={onPick} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** What lies where a finger tapped, each a 44 px choice to tick: under «Marker», and where a graph's objects crowd. */
export function HereChips({ tree, paths, chosen, onPick }: { tree: PointTree; paths: readonly string[]; chosen: readonly string[]; onPick: (path: string) => void }) {
  return (
    <div className="peking-brikker">
      <div className="peking-rad" role="group" aria-label="Her du trykket">
        <span aria-hidden="true">Her:</span>
        {paths.map((path) => (
          <Chip key={path} tree={tree} path={path} pressed={chosen.includes(path)} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}
