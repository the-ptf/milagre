import { useEffect, useState } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { bridgeFor } from "./computer-bridge";

const local = () => bridgeFor(LOCAL_COMPUTER);
export const readFleetSetting = () => local().fleetSetting();
export const saveFleetSetting = (enabled: boolean) => local().fleetSetting(enabled);

export function useFleetSetting() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let acceptRead = true;
    const off = local().onFleetSetting((value) => {
      acceptRead = false;
      setEnabled(value);
    });
    void readFleetSetting()
      .then((value) => {
        if (acceptRead) setEnabled(value);
      })
      .catch(() => {});
    return () => {
      acceptRead = false;
      off();
    };
  }, []);
  return enabled;
}
