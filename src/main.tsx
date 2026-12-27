import { render } from "preact";
import { App } from "./app/App";
import { Store } from "./app/store";
import "./styles.css";

const root = document.getElementById("app")!;

Store.open().then(
  (store) => render(<App store={store} />, root),
  () => {
    root.innerHTML =
      '<p class="loading">Ta przeglądarka nie pozwala zapisywać notatek.<br>This browser does not allow saving notes.</p>';
  },
);
