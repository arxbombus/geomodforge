import { once } from "../../shared/dispose.js";
import {
  type hostBridge as bridgeApi,
  channel,
  checkArgs,
  checkNotice,
  checkReply,
  type generationNotice,
  ipcOperation,
  noticeChannel,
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
    [ipcOperation.list]: () => invoke(ipcOperation.list),
    [ipcOperation.view]: (handle) => invoke(ipcOperation.view, handle),
    [ipcOperation.approve]: (handle) => invoke(ipcOperation.approve, handle),
    [ipcOperation.withdraw]: (handle) => invoke(ipcOperation.withdraw, handle),
    [ipcOperation.pair]: (handle) => invoke(ipcOperation.pair, handle),
    [ipcOperation.detach]: (handle) => invoke(ipcOperation.detach, handle),
    [ipcOperation.claim]: (...args) => invoke(ipcOperation.claim, ...args),
    [ipcOperation.retry]: (...args) => invoke(ipcOperation.retry, ...args),
    [ipcOperation.mount]: (...args) => invoke(ipcOperation.mount, ...args),
    async [ipcOperation.subscribe](handle: string, receive: (notice: generationNotice) => void) {
      if (typeof receive !== "function") throw new Error("Invalid runtime listener");
      const subscription = await invoke(ipcOperation.subscribe, handle);
      const name = noticeChannel;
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
        void invoke(ipcOperation.unsubscribe, subscription).catch(() => {});
      });
    },
  };
}
