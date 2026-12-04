import { afterEach, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { readDeviceRegistry } from "../devices.ts";
import { relayDevice } from "../relay/test-helpers.ts";
import { RemovalEvidence } from "./removal-evidence.ts";
import { createListedPc } from "./listed-pc.test-helpers.ts";

const closes: (() => void)[] = [];
afterEach(() => { for (const close of closes.splice(0)) close(); });

test("promotion origin and member creation follow a local Revoke at the same wall time", async () => {
  const { fixture, member, device } = await createListedPc(close => closes.push(close));
  const { devices } = fixture.app.context.services;
  const clock = spyOn(Date, "now").mockReturnValue(Date.now());
  closes.push(() => clock.mockRestore());
  const other = await relayDevice(fixture);
  expect(devices.revoke(other.id)).toBe(true);
  const [revoke] = RemovalEvidence.open(fixture.stateDir, null).standingRevokes(other.publicKey);
  if (!revoke) throw new Error("Missing durable Revoke");
  expect(devices.pairRelayApproved("Laptop", device.publicKey, { path: "account", addedBy: member.id, id: device.id })?.device.id).toBe(device.id);
  const registry = readDeviceRegistry(join(fixture.stateDir, "devices.json"));
  const promoted = registry.kind === "ok" && registry.devices.find(row => row.id === device.id);
  if (!promoted || !promoted.origin) throw new Error("Missing promoted member");
  expect(Date.parse(promoted.origin.at)).toBeGreaterThan(Date.parse(revoke.at));
  expect(promoted.created_at).toBe(promoted.origin.at);
});
