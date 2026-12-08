import { type rendererRole, rendererRoleRows } from "@geomodforge/contracts";

export const entry: rendererRole = {
  role: rendererRoleRows.script.role,
  path: rendererRoleRows.script.path,
};

// @ts-expect-error A renderer entry cannot use the stylesheet path.
export const mismatched: rendererRole = {
  role: rendererRoleRows.script.role,
  path: rendererRoleRows.style.path,
};
