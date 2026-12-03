// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { useContext } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { BoardDockContext } from "./dock";
import { TavlaLayout } from "./TavlaLayout";

afterEach(cleanup);

describe("the board's layout", () => {
  it("gives the board a dock of its own below what scrolls, inside the board's part of the page", () => {
    let seen: HTMLElement | null | undefined;
    function Board() {
      seen = useContext(BoardDockContext);
      return <p>tavle</p>;
    }
    const { container } = render(
      <TavlaLayout empty={false} board={<Board />}>
        <p>samtale</p>
        <p>felt</p>
      </TavlaLayout>,
    );
    const dock = container.querySelector(".tavla2-dokk");
    expect(seen).toBe(dock);
    expect(dock?.previousElementSibling?.className).toBe("tavla2-innhold");
    expect(dock?.parentElement?.className).toBe("tavla2-tavle");
  });
});
