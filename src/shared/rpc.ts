/**
 * The Discord application that owns Mirage's presence card.
 *
 * Rich Presence needs an application id: it is what Discord looks up to find
 * the name, the icon and the art assets shown in the card. Asking a user to go
 * create one is a five-minute detour through the developer portal before the
 * feature does anything, which is why most players that support RPC ship a
 * default and hide the field.
 *
 * So this ships with a default. Presence turns on when Discord is running and
 * needs no setup at all. A user who wants the card branded with their own app
 * can paste their own id over it in settings; an empty field means "use this".
 *
 * Override at build time with `MIRAGE_RPC_APP_ID` if you are shipping a fork
 * under your own Discord application.
 */
export const DEFAULT_RPC_APP_ID = "383226320970055681";

/** A Discord snowflake: 15-25 digits, no separators. */
export const SNOWFLAKE = /^\d{15,25}$/;

export function resolveAppId(custom: string | undefined | null): string {
  const trimmed = (custom || "").trim();
  return SNOWFLAKE.test(trimmed) ? trimmed : DEFAULT_RPC_APP_ID;
}
