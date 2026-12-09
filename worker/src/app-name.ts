export const DEFAULT_APP_NAME = "Claude sessions";
export const DEFAULT_APP_SHORT_NAME = "Claude";

export interface AppNames {
  /** Manifest `name`, page `<title>` and header `<h1>`. */
  name: string;
  /** Manifest `short_name` and `apple-mobile-web-app-title`. */
  shortName: string;
  /** False when neither var holds text: the static assets already carry the defaults and are served untouched. */
  custom: boolean;
}

/** Names from the optional `APP_NAME` / `APP_SHORT_NAME` vars; blank counts as unset. */
export function appNames(env: { APP_NAME?: string; APP_SHORT_NAME?: string }): AppNames {
  const name = env.APP_NAME?.trim() ?? "";
  const shortName = env.APP_SHORT_NAME?.trim() ?? "";
  return {
    name: name || DEFAULT_APP_NAME,
    shortName: shortName || name || DEFAULT_APP_SHORT_NAME,
    custom: Boolean(name || shortName),
  };
}
