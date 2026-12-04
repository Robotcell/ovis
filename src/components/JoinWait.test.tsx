import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { act } from "react";
import { openPage, type Page } from "../lib/page.fixture.ts";

import { SettingsProvider } from "../lib/settings.ts";
import { ItsMeButton, JoinWait } from "./JoinWait.tsx";

describe("the new device's wait", () => {
  let page: Page;

  beforeEach(() => { page = openPage(); });
  afterEach(async () => {
    await page.close();
  });

  const text = () => page.container.textContent ?? "";
  const mount = async (element: React.ReactElement) => {
    await page.render(<SettingsProvider>{element}</SettingsProvider>);
    return text();
  };

  it("T67: a PC that holds nothing shows no wait", async () => {
    expect(await mount(<JoinWait pc="Desk" hold={undefined} />)).toBe("");
  });

  it("T53: It's me is one press, held while it goes to each PC", async () => {
    let presses = 0;
    await mount(<ItsMeButton sending={false} onPress={() => { presses += 1; }} />);
    await act(async () => { page.one("button").click(); });
    expect(presses).toBe(1);
    await page.render(<SettingsProvider><ItsMeButton sending onPress={() => {}} /></SettingsProvider>);
    expect(page.one<HTMLButtonElement>("button").disabled).toBe(true);
  });
});
