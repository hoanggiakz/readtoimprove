/**
 * Base path of the admin console: the folder name of `src/app/secure-console-x7`.
 *
 * Import this only from server code (Server Components, Server Actions, route
 * handlers) and middleware. A client component that imports it would ship the
 * path to every visitor in the JavaScript bundle; pass it down as a prop,
 * rendered for administrators only, instead.
 */
export const ADMIN_BASE_PATH = "/secure-console-x7";

/** True for the admin console root and every path below it. */
export function isAdminPath(pathname: string): boolean {
  return pathname === ADMIN_BASE_PATH || pathname.startsWith(`${ADMIN_BASE_PATH}/`);
}
