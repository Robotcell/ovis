import { expect, spyOn, test } from "bun:test";
import { newRecordId, signAccountRecord } from "../../shared/account-records.ts";
import { ACCOUNT_OPENS_ALL_FEATURE } from "../../shared/relay-mux.ts";
import { bounded, relayConnection } from "../relay/test-helpers.ts";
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
