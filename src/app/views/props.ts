import type { Lang } from "../../core/dates";
import type { Day } from "../../core/days";
import type { Strings } from "../i18n";
import type { Store } from "../store";

export interface ViewProps<P> {
  page: P;
  store: Store;
  lang: Lang;
  today: Day;
  t: Strings;
}
