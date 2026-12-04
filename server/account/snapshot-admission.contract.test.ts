import { expect, spyOn, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { newRecordId, signAccountRecord, signSafetyRecord } from "../../shared/account-records.ts";
import { ACCOUNT_OPENS_ALL_FEATURE } from "../../shared/relay-mux.ts";
import { writePrivateState } from "../private-state.ts";
import { bounded, relayConnection, relayFixture } from "../relay/test-helpers.ts";
import { SafetyLog } from "./safety-log.ts";
import { localRevokeId, RemovalEvidence } from "./removal-evidence.ts";
import { ACCOUNT, createListedPc } from "./listed-pc.test-helpers.ts";

test("a whole snapshot admits a proved eligible key immediately; its removal closes the session", async () => {
  const close: (() => void)[] = [];
  const clock = spyOn(Date, "now").mockReturnValue(Date.now());
  try {
    const { fixture, service, serverId, device } = await createListedPc(cleanup => close.push(cleanup));
    const link = await relayConnection(fixture, { serverId });
    expect(await bounded(Promise.race([link.auth(device, [ACCOUNT_OPENS_ALL_FEATURE]), link.serverError]))).toMatchObject({ device_id: device.id });
    service.removeDevice(ACCOUNT, device.publicKey);
    expect(await fixture.app.context.services.accountMailbox.readSnapshot()).toMatchObject({ committed: true });
    expect(await bounded(link.serverError)).toBe("auth_revoked");
    expect(fixture.app.context.services.devices.has(device.id)).toBe(false);
  } finally { clock.mockRestore(); for (const cleanup of close.reverse()) cleanup(); }
});

test("a signed mailbox remove ends a live relay session before the pull is acknowledged", async () => {
  const close: (() => void)[] = [];
  try {
    const { fixture, service, serverId, device } = await createListedPc(cleanup => close.push(cleanup));
    const link = await relayConnection(fixture, { serverId });
    expect(await bounded(link.auth(device))).toMatchObject({ device_id: device.id });
    const record = await signAccountRecord({ v: 1, kind: "remove", id: newRecordId(), account: ACCOUNT,
      key: device.publicKey, signer: device.publicKey, issued_at: new Date().toISOString() }, device.keys.privateKey);
    const sent = await service.fetch(new Request("https://account.test/v1/records", { method: "POST",
      headers: { authorization: `Bearer ${service.issueToken(ACCOUNT)}` }, body: JSON.stringify({ server_ids: [serverId], record }) }));
    expect(sent.status).toBe(200);
    expect(service.mailbox(serverId, ACCOUNT)).toHaveLength(1);
    await fixture.app.context.services.accountMailbox.pull();
    expect(await bounded(link.serverError)).toBe("auth_revoked");
    expect(fixture.app.context.services.devices.has(device.id)).toBe(false);
    expect(service.mailbox(serverId, ACCOUNT)).toEqual([]);
  } finally { for (const cleanup of close.reverse()) cleanup(); }
});

test("a legacy strict-mode lock, signed block, hold and account tombstone cannot override the next whole read", async () => {
  const close: (() => void)[] = [];
  try {
    const { fixture, service, serverId, device, member } = await createListedPc(cleanup => close.push(cleanup));
    fixture.app.stop();
    const file = join(fixture.stateDir, "account-devices.json");
    const before = JSON.parse(readFileSync(file, "utf8"));
    writePrivateState(file, { ...before, v: 1, devices: before.devices.map((row: object) => ({ ...row, state: "hold", hold_until: null })) });
    const retired = ["account-log.json", "account-order.json", "account-enrolling.json", "account-held.json", "device-journal.json", "account-removed.json"];
    const at = new Date().toISOString();
    const block = await signSafetyRecord({ v: 1, kind: "block", account: ACCOUNT, target: device.publicKey,
      target_no: 2, signer: member.publicKey, signer_no: 1, signed_at: at, nonce: newRecordId() }, member.keys.privateKey);
    const safety = SafetyLog.open(fixture.stateDir);
    try {
      expect(safety.append({ record: block, got: "handed", asof: { signer_no: 1, target_no: 2, after: 2, joined: 2, signer_removed: false } })).toMatchObject({ outcome: "applied" });
      expect(safety.appendLock({ account: ACCOUNT })).toMatchObject({ outcome: "applied" });
      expect(safety.inForce.locked).toBe(true);
      RemovalEvidence.open(fixture.stateDir, safety).ensureFile();
    } finally { safety.close(); }
    writePrivateState(join(fixture.stateDir, "account-held.json"), { keys: [device.publicKey], full: false });
    writePrivateState(join(fixture.stateDir, "account-tombstones.json"), { v: 1, tombstones: [{
      account: ACCOUNT, key: device.publicKey, record_id: newRecordId(), removed_at: at }] });
    writePrivateState(join(fixture.stateDir, "device-journal.json"), { v: 1, next_seq: 1, entries: [], seen: {}, open: [], trimmed: 0 });
    const reopened = relayFixture(false, { stateDir: fixture.stateDir, accountService: { url: "https://account.test", fetch: req => service.fetch(req) } });
    close.push(() => reopened.app.stop());
    expect(await reopened.app.context.services.accountMailbox.readSnapshot()).toMatchObject({ committed: true });
    const link = await relayConnection(reopened, { serverId });
    expect(await bounded(link.auth(device))).toMatchObject({ device_id: device.id });
    for (const name of retired) expect(existsSync(join(fixture.stateDir, name))).toBe(false);
    const cache = JSON.parse(readFileSync(file, "utf8"));
    expect(cache.v).toBe(2);
    expect(cache.devices.find((row: { id: string }) => row.id === device.id)).not.toHaveProperty("state");
  } finally { for (const cleanup of close.reverse()) cleanup(); }
});

test("a local Revoke hidden by an old account tombstone survives refresh and restart until local re-pairing", async () => {
  const close: (() => void)[] = [];
  try {
    const { fixture, service, serverId, device } = await createListedPc(cleanup => close.push(cleanup));
    fixture.app.stop();
    const time = new Date().toISOString();
    writePrivateState(join(fixture.stateDir, "account-tombstones.json"), { v: 1, tombstones: [{ key: device.publicKey,
      account: ACCOUNT, record_id: newRecordId(), removed_at: time }] });
    writePrivateState(join(fixture.stateDir, "account-removed.json"), { v: 1, markers: [], unrevokes: [], revokes: [{
      id: localRevokeId(device.publicKey, ACCOUNT, time), key: device.publicKey, account: ACCOUNT, at: time }] });
    const reopened = relayFixture(false, { stateDir: fixture.stateDir, accountService: { url: "https://account.test", fetch: req => service.fetch(req) } });
    close.push(() => reopened.app.stop());
    const { devices, accountMailbox } = reopened.app.context.services;
    expect(await accountMailbox.readSnapshot()).toMatchObject({ committed: true });
    expect(devices.isTombstoned(device.publicKey)).toBe(true);
    const rejected = await relayConnection(reopened, { serverId });
    expect(await bounded(rejected.auth(device).then(() => "admitted", () => rejected.serverError))).toBe("auth_failed");
    const paired = devices.pairRelay(devices.startPairing().code, "Re-paired here", device.publicKey);
    expect(paired).not.toBeNull();
    expect(devices.isTombstoned(device.publicKey)).toBe(false);
    const again = await relayConnection(reopened, { serverId });
    expect(await bounded(again.auth({ ...device, id: paired!.device.id }))).toMatchObject({ device_id: paired!.device.id });
    devices.revokeAll();
    expect(devices.gated).toBe(true);
  } finally { for (const cleanup of close.reverse()) cleanup(); }
});
