import { labelFor } from "../shared/build-label.js";
import { nativeStatus } from "./campaign/native-status.js";

export const label = labelFor("worker");
export const { observe, status } = nativeStatus();
