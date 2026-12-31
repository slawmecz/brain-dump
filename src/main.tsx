import { render } from "preact";
import { App } from "./app/App";
import { dbName } from "./app/db";
import { keepInstallOffer } from "./app/install";
import { lastAccount, Store } from "./app/store";
import "./styles.css";

keepInstallOffer();

const root = document.getElementById("app")!;
const account = lastAccount();

(account ? Store.open(dbName(account)) : Promise.resolve(null)).then(
  (store) => render(<App store={store} />, root),
  () => {
    root.innerHTML =
      '<p class="loading">Ta przeglądarka nie pozwala zapisywać notatek.<br>This browser does not allow saving notes.</p>';
  },
);

// Lets the app start without internet. Only a build has sw.js filled in (see src/precache.ts).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .catch((error) => console.warn("Service worker not registered:", error));
  });
}
