// PERMISSIONS: who is allowed to do what. Change a role here, and the whole app follows.
const permissions = {
  owner: ["bill:read", "bill:create", "bill:delete", "staff:invite"],
  cashier: ["bill:read", "bill:create"],
};

export const can = (role, permission) => permissions[role]?.includes(permission) ?? false;
