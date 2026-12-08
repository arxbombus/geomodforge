import { once } from "../../shared/dispose.js";
import {
  type hostBridge as bridgeApi,
  channel,
  checkArgs,
  checkNotice,
  checkReply,
  type generationNotice,
  type operation,
  type operations,
} from "../../shared/generation-wire.js";

export type ipcPort = {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>;
  on(channel: string, listener: (event: unknown, value: unknown) => void): void;
  removeListener(channel: string, listener: (event: unknown, value: unknown) => void): void;
};

export function hostBridge(ipc: ipcPort): bridgeApi {
  async function invoke<Name extends operation>(name: Name, ...args: operations[Name]["args"]) {
    if (!checkArgs(name, args)) throw new Error("Invalid runtime bridge arguments");
    const reply = await ipc.invoke(`${channel}${name}`, ...args);
    if (!checkReply(name, reply)) throw new Error("Invalid runtime bridge reply");
    return reply;
  }

  return {
    list: () => invoke("list"),
    view: (handle) => invoke("view", handle),
    approve: (handle) => invoke("approve", handle),
    withdraw: (handle) => invoke("withdraw", handle),
    pair: (handle) => invoke("pair", handle),
    detach: (handle) => invoke("detach", handle),
    claim: (...args) => invoke("claim", ...args),
    retry: (...args) => invoke("retry", ...args),
    mount: (...args) => invoke("mount", ...args),
    async subscribe(handle: string, receive: (notice: generationNotice) => void) {
      if (typeof receive !== "function") throw new Error("Invalid runtime listener");
      const subscription = await invoke("subscribe", handle);
      const name = `${channel}notice`;
      const listener = (_event: unknown, value: unknown) => {
        if (
          checkNotice(value) &&
          value.subscription === subscription &&
          value.notice.handle === handle
        ) {
          receive(value.notice);
        }
      };
      const remove = once(() => ipc.removeListener(name, listener));
      ipc.on(name, listener);
      return once(() => {
        remove();
        void invoke("unsubscribe", subscription).catch(() => {});
      });
    },
  };
}
