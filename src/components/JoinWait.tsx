import "./JoinWait.css";

import type { HoldState } from "../../shared/account-devices-api.ts";
import { useT } from "../lib/i18n.ts";

export function JoinWait({ pc, hold }: { readonly pc: string; readonly hold: HoldState | undefined }) {
  const t = useT();
  if (hold === undefined) return null;
  return <div className="join-wait" role="status">{t("Waiting for {pc}…", { pc })}</div>;
}

/**
 * "It's me" on an undecided admission (device table T53): one press, held while it goes to the PC; `refusedBy` names
 * the PC that took none of it, which answers a refusal with nothing.
 */
export function ItsMeButton({ sending, onPress, refusedBy = null }: { sending: boolean; onPress: () => void; refusedBy?: string | null }) {
  const t = useT();
  return <>
    <button type="button" className="btn" disabled={sending} onClick={onPress}>{t("It's me")}</button>
    {refusedBy !== null && <p className="settings-hint its-me-refused" role="status">{t("{pc} did not accept It's me from this device.", { pc: refusedBy })}</p>}
  </>;
}
